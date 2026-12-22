/**
 * B2T-OCR quota prototype — Cloudflare Durable Object (SQLite).
 * Prototype only: not wired to Groq, D1, or the OCR page.
 */

const LIMITS = Object.freeze({
  rpm: 10,
  rpd: 100,
  imagesPerMinute: 3,
  itpm: 7000,
  otpm: 1000,
  tpm: 8000,
  tpd: 200000,
  maxImagesPerRequest: 3,
  maxPromptTokens: 400,
  maxOutputTokens: 300,
});

const TEHRAN_OFFSET_MINUTES = 210;

function estimateInputTokens(imageCount, promptTokens) {
  return imageCount * 2048 + promptTokens;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function getWindows(nowMs = Date.now()) {
  const minuteStart = Math.floor(nowMs / 60000) * 60;
  const tehran = new Date(nowMs + TEHRAN_OFFSET_MINUTES * 60000);
  const y = tehran.getUTCFullYear();
  const m = tehran.getUTCMonth() + 1;
  const d = tehran.getUTCDate();
  const tehranMidnightUtcMs =
    Date.UTC(y, m - 1, d) - TEHRAN_OFFSET_MINUTES * 60000;

  return {
    minuteStart,
    dayStart: Math.floor(tehranMidnightUtcMs / 1000),
  };
}

function rows(result) {
  return result.toArray();
}

function validRequestId(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}

function isJsonObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class QuotaGate {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS usage_counters (
        window_type TEXT NOT NULL CHECK (window_type IN ('minute','day')),
        window_start INTEGER NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0,
        image_count INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        reserved_input_tokens INTEGER NOT NULL DEFAULT 0,
        reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (window_type, window_start)
      );

      CREATE TABLE IF NOT EXISTS usage_reservations (
        request_id TEXT PRIMARY KEY NOT NULL,
        minute_window_start INTEGER NOT NULL,
        day_window_start INTEGER NOT NULL,
        image_count INTEGER NOT NULL CHECK (image_count BETWEEN 1 AND 3),
        estimated_input_tokens INTEGER NOT NULL,
        reserved_output_tokens INTEGER NOT NULL,
        actual_input_tokens INTEGER,
        actual_output_tokens INTEGER,
        status TEXT NOT NULL CHECK (
          status IN ('reserved','sent','succeeded','failed','unknown','released')
        ),
        error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_reservations_status_expiry
      ON usage_reservations(status, expires_at);

      CREATE TABLE IF NOT EXISTS usage_event_outbox (
        event_id TEXT PRIMARY KEY NOT NULL,
        request_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  fetch(request) {
    return this.handle(request);
  }

  async handle(request) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    const routes = ["/reserve", "/mark-sent", "/complete", "/fail", "/release", "/release-expired", "/outbox", "/ack-outbox"];
    if (!routes.includes(url.pathname)) return json({ error: "not_found" }, 404);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (!isJsonObject(body)) return json({ error: "invalid_body" }, 400);

    try {
      if (url.pathname === "/reserve") return this.reserve(body);
      if (url.pathname === "/mark-sent") return this.markSent(body);
      if (url.pathname === "/complete") return this.complete(body);
      if (url.pathname === "/fail") return this.fail(body);
      if (url.pathname === "/outbox") return this.readOutbox();
      if (url.pathname === "/ack-outbox") return this.ackOutbox(body);
      if (url.pathname === "/release") return this.release(body);
      return this.releaseExpired();
    } catch {
      return json({ error: "request_failed" }, 500);
    }
  }

  reserve(body) {
    const requestId = body.request_id;
    const imageCount = body.image_count;
    const promptTokens = body.prompt_tokens_estimate ?? LIMITS.maxPromptTokens;

    if (!validRequestId(requestId)) {
      return json({ error: "invalid_request_id" }, 400);
    }
    if (!Number.isInteger(imageCount) || imageCount < 1 ||
        imageCount > LIMITS.maxImagesPerRequest) {
      return json({ error: "invalid_image_count" }, 400);
    }
    if (!Number.isInteger(promptTokens) || promptTokens < 0 ||
        promptTokens > LIMITS.maxPromptTokens) {
      return json({ error: "invalid_prompt_tokens" }, 400);
    }

    const now = Math.floor(Date.now() / 1000);
    const { minuteStart, dayStart } = getWindows(now * 1000);
    const estimatedInput = estimateInputTokens(imageCount, promptTokens);
    const reservedOutput = LIMITS.maxOutputTokens;
    const expiresAt = now + 180;

    try {
      this.ctx.storage.transactionSync(() => {
        const duplicate = rows(this.sql.exec(
          "SELECT status FROM usage_reservations WHERE request_id = ?",
          requestId,
        ));
        if (duplicate.length) throw new Error("duplicate_request_id");

        this.bumpWindow("minute", minuteStart, {
          requestCount: 1,
          imageCount,
          inputTokens: 0,
          outputTokens: 0,
          reservedInput: estimatedInput,
          reservedOutput,
          now,
        });
        this.bumpWindow("day", dayStart, {
          requestCount: 1,
          imageCount: 0,
          inputTokens: 0,
          outputTokens: 0,
          reservedInput: estimatedInput,
          reservedOutput,
          now,
        });

        this.sql.exec(`
          INSERT INTO usage_reservations (
            request_id, minute_window_start, day_window_start, image_count,
            estimated_input_tokens, reserved_output_tokens, status,
            created_at, updated_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?)
        `, requestId, minuteStart, dayStart, imageCount,
          estimatedInput, reservedOutput, now, now, expiresAt);
        this.recordEvent("reserved", {
          request_id: requestId, status: "reserved", image_count: imageCount,
          estimated_input_tokens: estimatedInput, reserved_output_tokens: reservedOutput,
          minute_window_start: minuteStart, day_window_start: dayStart,
        }, now);
      });
      return json({
        accepted: true,
        request_id: requestId,
        reserved_input_tokens: estimatedInput,
        reserved_output_tokens: reservedOutput,
        minute_window_start: minuteStart,
        day_window_start: dayStart,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "reservation_failed";
      const status = message === "duplicate_request_id" ? 409
        : message === "minute_quota_exceeded" || message === "daily_quota_exceeded" ? 429
        : 500;
      return json({ accepted: false, error: status === 500 ? "reservation_failed" : message }, status);
    }
  }

  bumpWindow(type, start, delta) {
    const current = rows(this.sql.exec(
      "SELECT * FROM usage_counters WHERE window_type = ? AND window_start = ?",
      type, start,
    ))[0] || {
      request_count: 0, image_count: 0, input_tokens: 0, output_tokens: 0,
      reserved_input_tokens: 0, reserved_output_tokens: 0,
    };

    const next = {
      requests: current.request_count + delta.requestCount,
      images: current.image_count + delta.imageCount,
      input: current.input_tokens + delta.inputTokens,
      output: current.output_tokens + delta.outputTokens,
      reservedInput: current.reserved_input_tokens + delta.reservedInput,
      reservedOutput: current.reserved_output_tokens + delta.reservedOutput,
    };

    const committedAndReservedInput = next.input + next.reservedInput;
    const committedAndReservedOutput = next.output + next.reservedOutput;
    const checks = type === "minute"
      ? [
          [next.requests, LIMITS.rpm],
          [next.images, LIMITS.imagesPerMinute],
          [committedAndReservedInput, LIMITS.itpm],
          [committedAndReservedOutput, LIMITS.otpm],
          [committedAndReservedInput + committedAndReservedOutput, LIMITS.tpm],
        ]
      : [
          [next.requests, LIMITS.rpd],
          [committedAndReservedInput + committedAndReservedOutput, LIMITS.tpd],
        ];

    if (checks.some(([value, limit]) => value > limit)) {
      throw new Error(type === "minute" ? "minute_quota_exceeded" : "daily_quota_exceeded");
    }

    this.sql.exec(`
      INSERT INTO usage_counters (
        window_type, window_start, request_count, image_count,
        input_tokens, output_tokens, reserved_input_tokens,
        reserved_output_tokens, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(window_type, window_start) DO UPDATE SET
        request_count = excluded.request_count,
        image_count = excluded.image_count,
        input_tokens = excluded.input_tokens,
        output_tokens = excluded.output_tokens,
        reserved_input_tokens = excluded.reserved_input_tokens,
        reserved_output_tokens = excluded.reserved_output_tokens,
        updated_at = excluded.updated_at
    `, type, start, next.requests, next.images, next.input, next.output,
      next.reservedInput, next.reservedOutput, delta.now);
  }

  markSent(body) {
    const id = body.request_id;
    const now = Math.floor(Date.now() / 1000);
    if (!validRequestId(id)) return json({ error: "invalid_request_id" }, 400);

    let updated = false;
    this.ctx.storage.transactionSync(() => {
      const changed = rows(this.sql.exec(`
        UPDATE usage_reservations
        SET status = 'sent', updated_at = ?
        WHERE request_id = ? AND status = 'reserved' AND expires_at > ?
        RETURNING request_id
      `, now, id, now));
      if (changed.length) {
        const reservation = rows(this.sql.exec(
          "SELECT * FROM usage_reservations WHERE request_id = ?", id,
        ))[0];
        this.recordEvent("sent", reservation, now);
        updated = true;
      }
    });

    return updated
      ? json({ updated: true, status: "sent" })
      : json({ updated: false, error: "reservation_not_found_or_not_reserved" }, 409);
  }

  complete(body) {
    const id = body.request_id;
    const actualInput = body.actual_input_tokens;
    const actualOutput = body.actual_output_tokens;
    if (!validRequestId(id) ||
        !Number.isSafeInteger(actualInput) || actualInput < 0 ||
        !Number.isSafeInteger(actualOutput) || actualOutput < 0 ||
        actualInput > LIMITS.itpm || actualOutput > LIMITS.maxOutputTokens) {
      return json({ error: "invalid_actual_usage" }, 400);
    }

    const now = Math.floor(Date.now() / 1000);
    try {
      this.ctx.storage.transactionSync(() => {
        const reservation = rows(this.sql.exec(
          "SELECT * FROM usage_reservations WHERE request_id = ? AND status IN ('sent','unknown')",
          id,
        ))[0];
        if (!reservation) throw new Error("sent_reservation_not_found");

        const overLimits = [];
        for (const [type, start] of [
          ["minute", reservation.minute_window_start],
          ["day", reservation.day_window_start],
        ]) {
          const counter = rows(this.sql.exec(
            "SELECT * FROM usage_counters WHERE window_type = ? AND window_start = ?",
            type, start,
          ))[0];
          if (!counter) throw new Error("usage_counter_not_found");

          const nextInput = counter.input_tokens +
            counter.reserved_input_tokens - reservation.estimated_input_tokens + actualInput;
          const nextOutput = counter.output_tokens +
            counter.reserved_output_tokens - reservation.reserved_output_tokens + actualOutput;
          const checks = type === "minute"
            ? [
                ["itpm", nextInput, LIMITS.itpm],
                ["otpm", nextOutput, LIMITS.otpm],
                ["tpm", nextInput + nextOutput, LIMITS.tpm],
              ]
            : [["tpd", nextInput + nextOutput, LIMITS.tpd]];

          for (const [name, value, limit] of checks) {
            if (value > limit) overLimits.push(name);
          }

          // Always record actual provider usage, even if it exceeds a quota.
          // Future reservations will then be blocked by the updated counters.
          this.sql.exec(`
            UPDATE usage_counters
            SET reserved_input_tokens = MAX(0, reserved_input_tokens - ?),
                reserved_output_tokens = MAX(0, reserved_output_tokens - ?),
                input_tokens = input_tokens + ?,
                output_tokens = output_tokens + ?,
                updated_at = ?
            WHERE window_type = ? AND window_start = ?
          `, reservation.estimated_input_tokens, reservation.reserved_output_tokens,
            actualInput, actualOutput, now, type, start);
        }

        this.sql.exec(`
          UPDATE usage_reservations
          SET actual_input_tokens = ?, actual_output_tokens = ?,
              status = 'succeeded', error_code = ?, updated_at = ?
          WHERE request_id = ? AND status IN ('sent','unknown')
        `, actualInput, actualOutput,
          overLimits.length ? "quota_overrun:" + overLimits.join(",") : null,
          now, id);
        this.recordEvent("completed", {
          ...reservation, status: "succeeded", actual_input_tokens: actualInput,
          actual_output_tokens: actualOutput,
          error_code: overLimits.length ? "quota_overrun:" + overLimits.join(",") : null,
        }, now);
      });
      const overrun = rows(this.sql.exec(
        "SELECT error_code FROM usage_reservations WHERE request_id = ?",
        id,
      ))[0]?.error_code;
      const exceeded = typeof overrun === "string" && overrun.startsWith("quota_overrun:");
      return json({ completed: true, quota_overrun: exceeded,
        exceeded_limits: exceeded ? overrun.slice("quota_overrun:".length).split(",") : [],
        actual_input_tokens: actualInput, actual_output_tokens: actualOutput });
    } catch (error) {
      const message = error instanceof Error ? error.message : "completion_failed";
      return json({ completed: false,
        error: message === "sent_reservation_not_found" ? message : "completion_failed" },
        message === "sent_reservation_not_found" ? 409 : 500);
    }
  }

  fail(body) {
    const id = body.request_id;
    const confirmedNotProcessed = body.provider_confirmed_not_processed;
    if (!validRequestId(id) || typeof confirmedNotProcessed !== "boolean") {
      return json({ failed: false, error: "invalid_failure_confirmation" }, 400);
    }

    const now = Math.floor(Date.now() / 1000);
    try {
      this.ctx.storage.transactionSync(() => {
        const reservation = rows(this.sql.exec(
          "SELECT * FROM usage_reservations WHERE request_id = ? AND status IN ('sent','unknown')",
          id,
        ))[0];
        if (!reservation) throw new Error("sent_reservation_not_found");

        if (confirmedNotProcessed) {
          this.releaseReservation(reservation, now, "failed");
        } else {
          this.sql.exec(
            "UPDATE usage_reservations SET status = 'unknown', updated_at = ? WHERE request_id = ?",
            now, id,
          );
          this.recordEvent("unknown", { ...reservation, status: "unknown" }, now);
        }
      });
      return confirmedNotProcessed
        ? json({ failed: true, status: "failed", reservation_released: true })
        : json({ failed: false, status: "unknown", reservation_released: false });
    } catch (error) {
      const message = error instanceof Error ? error.message : "failure_recording_failed";
      return json({ failed: false,
        error: message === "sent_reservation_not_found" ? message : "failure_recording_failed" },
        message === "sent_reservation_not_found" ? 409 : 500);
    }
  }

  recordEvent(eventType, reservation, now) {
    const eventId = crypto.randomUUID();
    const payload = {
      event_id: eventId,
      request_id: reservation.request_id,
      event_type: eventType,
      status: reservation.status,
      image_count: reservation.image_count ?? 0,
      estimated_input_tokens: reservation.estimated_input_tokens ?? 0,
      reserved_output_tokens: reservation.reserved_output_tokens ?? 0,
      actual_input_tokens: reservation.actual_input_tokens ?? null,
      actual_output_tokens: reservation.actual_output_tokens ?? null,
      minute_window_start: reservation.minute_window_start ?? null,
      day_window_start: reservation.day_window_start ?? null,
      error_code: reservation.error_code ?? null,
      occurred_at: now,
    };
    this.sql.exec(
      "INSERT INTO usage_event_outbox (event_id, request_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
      eventId, reservation.request_id, eventType, JSON.stringify(payload), now,
    );
  }

  readOutbox() {
    const events = rows(this.sql.exec(
      "SELECT event_id, payload_json FROM usage_event_outbox ORDER BY rowid LIMIT 100",
    )).map((row) => JSON.parse(row.payload_json));
    return json({ events });
  }

  ackOutbox(body) {
    const ids = body.event_ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
        ids.some((id) => typeof id !== "string" || id.length > 64)) {
      return json({ acknowledged: false, error: "invalid_event_ids" }, 400);
    }
    const uniqueIds = [...new Set(ids)];
    const placeholders = uniqueIds.map(() => "?").join(",");
    const result = this.sql.exec(
      `DELETE FROM usage_event_outbox WHERE event_id IN (${placeholders})`,
      ...uniqueIds,
    );
    return json({ acknowledged: true, deleted: result.rowsWritten });
  }

  release(body) {
    const id = body.request_id;
    if (!validRequestId(id)) return json({ error: "invalid_request_id" }, 400);
    const now = Math.floor(Date.now() / 1000);
    try {
      this.ctx.storage.transactionSync(() => {
        const reservation = rows(this.sql.exec(
          "SELECT * FROM usage_reservations WHERE request_id = ? AND status = 'reserved'",
          id,
        ))[0];
        if (!reservation) throw new Error("only_unsent_reservations_can_be_released");

        this.releaseReservation(reservation, now, "released");
      });
      return json({ released: true });
    } catch (error) {
      return json({ released: false,
        error: error instanceof Error ? error.message : "release_failed" }, 409);
    }
  }

  releaseReservation(reservation, now, status) {
    for (const [type, start] of [
      ["minute", reservation.minute_window_start],
      ["day", reservation.day_window_start],
    ]) {
      this.sql.exec(`
        UPDATE usage_counters
        SET request_count = MAX(0, request_count - 1),
            image_count = MAX(0, image_count - ?),
            reserved_input_tokens = MAX(0, reserved_input_tokens - ?),
            reserved_output_tokens = MAX(0, reserved_output_tokens - ?),
            updated_at = ?
        WHERE window_type = ? AND window_start = ?
      `, type === "minute" ? reservation.image_count : 0,
        reservation.estimated_input_tokens, reservation.reserved_output_tokens,
        now, type, start);
    }
    this.sql.exec(
      "UPDATE usage_reservations SET status = ?, updated_at = ? WHERE request_id = ?",
      status, now, reservation.request_id,
    );
    this.recordEvent(status === "failed" ? "failed" : "released",
      { ...reservation, status }, now);
  }

  releaseExpired() {
    const now = Math.floor(Date.now() / 1000);
    let released = 0;
    let markedUnknown = 0;

    this.ctx.storage.transactionSync(() => {
      const expired = rows(this.sql.exec(
        "SELECT * FROM usage_reservations WHERE status IN ('reserved','sent') AND expires_at <= ?",
        now,
      ));
      for (const reservation of expired) {
        if (reservation.status === "reserved") {
          this.releaseReservation(reservation, now, "released");
          released++;
        } else {
          this.sql.exec(
            "UPDATE usage_reservations SET status = 'unknown', updated_at = ? WHERE request_id = ? AND status = 'sent'",
            now, reservation.request_id,
          );
          this.recordEvent("unknown", { ...reservation, status: "unknown" }, now);
          markedUnknown++;
        }
      }
    });

    return json({ released, marked_unknown: markedUnknown });
  }
}

function constantTimeTokenMatch(provided, expected) {
  const encoder = new TextEncoder();
  const a = encoder.encode(provided);
  const b = encoder.encode(expected);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    difference |= (a[i] || 0) ^ (b[i] || 0);
  }
  return difference === 0;
}

async function syncOutbox(stub, db) {
  const outboxResponse = await stub.fetch(new Request("https://quota-gate.internal/outbox", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }));
  if (!outboxResponse.ok) throw new Error("outbox_read_failed");
  const { events } = await outboxResponse.json();
  if (!Array.isArray(events) || events.length === 0) return { synced_count: 0 };

  const statements = events.map((event) => db.prepare(`
    INSERT OR IGNORE INTO usage_events (
      event_id, request_id, event_type, status, image_count,
      estimated_input_tokens, reserved_output_tokens, actual_input_tokens,
      actual_output_tokens, minute_window_start, day_window_start,
      error_code, occurred_at, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    event.event_id, event.request_id, event.event_type, event.status,
    event.image_count, event.estimated_input_tokens, event.reserved_output_tokens,
    event.actual_input_tokens, event.actual_output_tokens,
    event.minute_window_start, event.day_window_start, event.error_code,
    event.occurred_at, null,
  ));
  await db.batch(statements);

  const ackResponse = await stub.fetch(new Request("https://quota-gate.internal/ack-outbox", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event_ids: events.map((event) => event.event_id) }),
  }));
  if (!ackResponse.ok) throw new Error("outbox_ack_failed");
  return { synced_count: events.length };
}

export default {
  async fetch(request, env) {
    const expected = env.QUOTA_GATE_TOKEN;
    if (typeof expected !== "string" || expected.length < 32) {
      return json({ error: "service_not_configured" }, 503);
    }

    const authorization = request.headers.get("authorization") || "";
    const match = /^Bearer ([^\s]+)$/.exec(authorization);
    if (!match || !constantTimeTokenMatch(match[1], expected)) {
      return json({ error: "unauthorized" }, 401);
    }

    const id = env.QUOTA_GATE.idFromName("b2t-ocr-global-quota");
    const stub = env.QUOTA_GATE.get(id);
    if (new URL(request.url).pathname === "/sync-d1") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      if (!env.USAGE_DB) return json({ error: "d1_not_configured" }, 503);
      try {
        return json(await syncOutbox(stub, env.USAGE_DB));
      } catch {
        return json({ error: "d1_sync_failed" }, 502);
      }
    }
    return stub.fetch(request);
  },

  async scheduled(_controller, env, ctx) {
    if (!env.USAGE_DB) return;
    const id = env.QUOTA_GATE.idFromName("b2t-ocr-global-quota");
    const stub = env.QUOTA_GATE.get(id);
    ctx.waitUntil(syncOutbox(stub, env.USAGE_DB).catch(() => undefined));
  },
};

export { LIMITS, getWindows, estimateInputTokens, constantTimeTokenMatch };

