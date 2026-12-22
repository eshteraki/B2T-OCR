import { beforeEach, describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";
import worker from "../src/index.js";

const TEST_TOKEN = "test-only-quota-gate-token-32chars";

async function post(path, body) {
  const response = await SELF.fetch(`https://quota-gate.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TEST_TOKEN}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const id = (suffix) => `vitest-${suffix}-${crypto.randomUUID()}`;

beforeEach(async () => {
  const { env } = await import("cloudflare:workers");
  const namespace = env.QUOTA_GATE;
  const stub = namespace.get(namespace.idFromName("b2t-ocr-global-quota"));
  const { runInDurableObject } = await import("cloudflare:test");
  await env.USAGE_DB.prepare(`
    CREATE TABLE IF NOT EXISTS usage_events (
      event_id TEXT PRIMARY KEY NOT NULL,
      request_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL,
      image_count INTEGER NOT NULL DEFAULT 0,
      estimated_input_tokens INTEGER NOT NULL DEFAULT 0,
      reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
      actual_input_tokens INTEGER,
      actual_output_tokens INTEGER,
      minute_window_start INTEGER,
      day_window_start INTEGER,
      error_code TEXT,
      occurred_at INTEGER NOT NULL,
      details_json TEXT
    )
  `).run();
  await env.USAGE_DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_usage_events_request_time ON usage_events(request_id, occurred_at)"
  ).run();
  await env.USAGE_DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_usage_events_type_time ON usage_events(event_type, occurred_at)"
  ).run();
  await env.USAGE_DB.prepare("DELETE FROM usage_events").run();
  await runInDurableObject(stub, async (_instance, state) => {
    state.storage.sql.exec("DELETE FROM usage_event_outbox");
    state.storage.sql.exec("DELETE FROM usage_reservations");
    state.storage.sql.exec("DELETE FROM usage_counters");
  });
});

describe("QuotaGate authentication boundary", () => {
  it("fails closed without a secret and rejects an incorrect bearer token", async () => {
    const namespace = {
      idFromName: () => "singleton",
      get: () => ({ fetch: async () => new Response("unexpected", { status: 200 }) }),
    };
    const missing = await worker.fetch(
      new Request("https://quota-gate.test/reserve", { method: "POST" }),
      { QUOTA_GATE: namespace },
    );
    expect(missing.status).toBe(503);

    const incorrect = await worker.fetch(
      new Request("https://quota-gate.test/reserve", {
        method: "POST", headers: { authorization: "Bearer incorrect-token" },
      }),
      { QUOTA_GATE_TOKEN: TEST_TOKEN, QUOTA_GATE: namespace },
    );
    expect(incorrect.status).toBe(401);
  });

  it("forwards a correctly authenticated request to the global Durable Object", async () => {
    let requestedId = null;
    let forwarded = false;
    const namespace = {
      idFromName: (name) => {
        requestedId = name;
        return "singleton";
      },
      get: (id) => ({
        fetch: async () => {
          forwarded = id === "singleton";
          return new Response(JSON.stringify({ forwarded: true }), {
            headers: { "content-type": "application/json" },
          });
        },
      }),
    };
    const response = await worker.fetch(
      new Request("https://quota-gate.test/reserve", {
        method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}` },
      }),
      { QUOTA_GATE_TOKEN: TEST_TOKEN, QUOTA_GATE: namespace },
    );
    expect(response.status).toBe(200);
    expect(requestedId).toBe("b2t-ocr-global-quota");
    expect(forwarded).toBe(true);
    expect(await response.json()).toEqual({ forwarded: true });
  });
});

describe("QuotaGate Durable Object integration", () => {
  it("atomically admits only three concurrent images in one minute", async () => {
    const ids = [id("parallel-a"), id("parallel-b"), id("parallel-c"), id("parallel-d")];
    const results = await Promise.all(ids.map((request_id) =>
      post("/reserve", { request_id, image_count: 1, prompt_tokens_estimate: 100 })
    ));

    expect(results.filter((r) => r.status === 200)).toHaveLength(3);
    expect(results.filter((r) => r.status === 429)).toHaveLength(1);

    for (let i = 0; i < ids.length; i++) {
      if (results[i].status === 200) {
        const released = await post("/release", { request_id: ids[i] });
        expect(released.status).toBe(200);
        expect(released.body.released).toBe(true);
      }
    }
  });

  it("reconciles actual usage after a sent reservation becomes unknown", async () => {
    const request_id = id("unknown-reconcile");
    expect((await post("/reserve", { request_id, image_count: 1, prompt_tokens_estimate: 100 })).status).toBe(200);
    expect((await post("/mark-sent", { request_id })).status).toBe(200);

    // Expire the sent reservation through the DO's own SQLite store.
    const { env } = await import("cloudflare:workers");
    const namespace = env.QUOTA_GATE;
    const stub = namespace.get(namespace.idFromName("b2t-ocr-global-quota"));
    const { runInDurableObject } = await import("cloudflare:test");
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE usage_reservations SET expires_at = ? WHERE request_id = ?",
        Math.floor(Date.now() / 1000) - 1,
        request_id,
      );
    });

    const expired = await post("/release-expired", {});
    expect(expired.status).toBe(200);
    expect(expired.body.marked_unknown).toBeGreaterThanOrEqual(1);

    const completed = await post("/complete", {
      request_id, actual_input_tokens: 2150, actual_output_tokens: 120,
    });
    expect(completed.status).toBe(200);
    expect(completed.body.completed).toBe(true);

    const duplicate = await post("/complete", {
      request_id, actual_input_tokens: 2150, actual_output_tokens: 120,
    });
    expect(duplicate.status).toBe(409);
  });

  it("rejects malformed JSON, non-object bodies, and coerced field types", async () => {
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${TEST_TOKEN}`,
    };

    const malformed = await SELF.fetch("https://quota-gate.test/reserve", {
      method: "POST", headers, body: "{",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_json" });

    const arrayBody = await SELF.fetch("https://quota-gate.test/reserve", {
      method: "POST", headers, body: "[]",
    });
    expect(arrayBody.status).toBe(400);
    expect(await arrayBody.json()).toEqual({ error: "invalid_body" });

    const coerced = await post("/reserve", {
      request_id: { value: "bad" }, image_count: "1", prompt_tokens_estimate: "10",
    });
    expect(coerced.status).toBe(400);
    expect(coerced.body.error).toBe("invalid_request_id");
  });

  it("syncs outbox events to D1 idempotently before acknowledging them", async () => {
    const request_id = id("d1-sync");
    expect((await post("/reserve", {
      request_id, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    expect((await post("/mark-sent", { request_id })).status).toBe(200);
    expect((await post("/complete", {
      request_id, actual_input_tokens: 2150, actual_output_tokens: 120,
    })).status).toBe(200);

    const sync = await SELF.fetch("https://quota-gate.test/sync-d1", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(sync.status).toBe(200);
    expect(await sync.json()).toEqual({ synced_count: 3 });

    const { env } = await import("cloudflare:workers");
    const saved = await env.USAGE_DB.prepare(
      "SELECT event_type, request_id FROM usage_events WHERE request_id = ? ORDER BY rowid",
    ).bind(request_id).all();
    expect(saved.results.map((event) => event.event_type))
      .toEqual(["reserved", "sent", "completed"]);

    expect((await post("/outbox", {})).body.events).toEqual([]);

    const repeatSync = await SELF.fetch("https://quota-gate.test/sync-d1", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(repeatSync.status).toBe(200);
    expect(await repeatSync.json()).toEqual({ synced_count: 0 });
  });

  it("returns not_found for unknown routes without parsing a body", async () => {
    const response = await SELF.fetch("https://quota-gate.test/unknown", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("scheduled retry flushes retained events to D1", async () => {
    const request_id = id("scheduled-d1-sync");
    expect((await post("/reserve", {
      request_id, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);

    const { env } = await import("cloudflare:workers");
    const pending = [];
    await worker.scheduled({}, env, { waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);

    const saved = await env.USAGE_DB.prepare(
      "SELECT event_type FROM usage_events WHERE request_id = ?",
    ).bind(request_id).all();
    expect(saved.results.map((event) => event.event_type)).toEqual(["reserved"]);
    expect((await post("/outbox", {})).body.events).toEqual([]);
  });

  it("persists state transitions in the transactional outbox and acknowledges them idempotently", async () => {
    const request_id = id("outbox");
    expect((await post("/reserve", {
      request_id, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    expect((await post("/mark-sent", { request_id })).status).toBe(200);
    expect((await post("/complete", {
      request_id, actual_input_tokens: 2150, actual_output_tokens: 120,
    })).status).toBe(200);

    const outbox = await post("/outbox", {});
    expect(outbox.status).toBe(200);
    expect(outbox.body.events.map((event) => event.event_type))
      .toEqual(["reserved", "sent", "completed"]);

    const eventIds = outbox.body.events.map((event) => event.event_id);
    const ack = await post("/ack-outbox", { event_ids: eventIds });
    expect(ack.status).toBe(200);
    expect(ack.body.acknowledged).toBe(true);
    expect((await post("/outbox", {})).body.events).toEqual([]);

    const repeatedAck = await post("/ack-outbox", { event_ids: eventIds });
    expect(repeatedAck.status).toBe(200);
    expect(repeatedAck.body.deleted).toBe(0);
  });

  it("releases a sent reservation only after a confirmed provider non-processing failure", async () => {
    const confirmedId = id("confirmed-provider-failure");
    expect((await post("/reserve", {
      request_id: confirmedId, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    expect((await post("/mark-sent", { request_id: confirmedId })).status).toBe(200);

    const uncertain = await post("/fail", {
      request_id: confirmedId, provider_confirmed_not_processed: false,
    });
    expect(uncertain.status).toBe(200);
    expect(uncertain.body.status).toBe("unknown");
    expect(uncertain.body.reservation_released).toBe(false);

    const stillReserved = await post("/complete", {
      request_id: confirmedId, actual_input_tokens: 2150, actual_output_tokens: 120,
    });
    expect(stillReserved.status).toBe(200);

    const failedId = id("confirmed-provider-failure-release");
    expect((await post("/reserve", {
      request_id: failedId, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    expect((await post("/mark-sent", { request_id: failedId })).status).toBe(200);

    const failed = await post("/fail", {
      request_id: failedId, provider_confirmed_not_processed: true,
    });
    expect(failed.status).toBe(200);
    expect(failed.body.status).toBe("failed");
    expect(failed.body.reservation_released).toBe(true);

    const duplicate = await post("/fail", {
      request_id: failedId, provider_confirmed_not_processed: true,
    });
    expect(duplicate.status).toBe(409);
  });

  it("records actual usage and flags an overrun instead of hiding provider consumption", async () => {
    const sentId = id("overrun-sent");

    expect((await post("/reserve", {
      request_id: sentId, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    const pendingId = id("overrun-pending");
    expect((await post("/reserve", {
      request_id: pendingId, image_count: 1, prompt_tokens_estimate: 100,
    })).status).toBe(200);
    expect((await post("/mark-sent", { request_id: sentId })).status).toBe(200);

    const completed = await post("/complete", {
      request_id: sentId, actual_input_tokens: 7000, actual_output_tokens: 300,
    });
    expect(completed.status).toBe(200);
    expect(completed.body.completed).toBe(true);
    expect(completed.body.quota_overrun).toBe(true);
    expect(completed.body.exceeded_limits).toContain("itpm");

    expect((await post("/release", { request_id: pendingId })).status).toBe(200);
    const blockedId = id("overrun-blocked");
    const blocked = await post("/reserve", {
      request_id: blockedId, image_count: 1, prompt_tokens_estimate: 100,
    });
    expect(blocked.status).toBe(429);
  });
});
