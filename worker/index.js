// Client telemetry only: this API does not enforce per-user or global usage limits.
// Turnstile verifies a browser challenge once per OCR batch. The Worker then issues
// a short-lived HMAC session token bound to that batch's request_id.
const ALLOWED_EVENT_TYPES = new Set([
  "reserved", "sent", "completed", "failed", "unknown", "released"
]);
const TURNSTILE_ACTION = "b2t_ocr_usage";
const SESSION_AUDIENCE = "b2t-ocr-usage";
const SESSION_TTL_SECONDS = 30 * 60;
const encoder = new TextEncoder();

function configuredList(value) {
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}

function corsHeaders(origin, allowedOrigins) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (origin && allowedOrigins.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function isIntegerInRange(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function importSessionKey(secret, usages) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages
  );
}

async function createSessionToken(requestId, secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: requestId,
    aud: SESSION_AUDIENCE,
    iat: now,
    exp: now + SESSION_TTL_SECONDS
  };
  const encodedPayload = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importSessionKey(secret, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload)));
  return encodedPayload + "." + bytesToBase64Url(signature);
}

async function verifySessionToken(token, requestId, secret) {
  if (typeof token !== "string" || token.length > 2048) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  try {
    const key = await importSessionKey(secret, ["verify"]);
    const signatureValid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(parts[1]),
      encoder.encode(parts[0])
    );
    if (!signatureValid) return false;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    const now = Math.floor(Date.now() / 1000);
    return payload &&
      payload.sub === requestId &&
      payload.aud === SESSION_AUDIENCE &&
      Number.isInteger(payload.exp) &&
      Number.isInteger(payload.iat) &&
      payload.iat <= now + 60 &&
      payload.exp > now &&
      payload.exp - payload.iat <= SESSION_TTL_SECONDS;
  } catch {
    return false;
  }
}

function isCanonicalUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function readJsonBody(request, maxBytes = 12000) {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    if (!/^\\d+$/.test(contentLength) || Number(contentLength) > maxBytes) {
      return { error: "invalid_body_size", status: 413 };
    }
  }

  if (!request.body) return { error: "invalid_body_size", status: 413 };

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { error: "invalid_body_size", status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: "invalid_body", status: 400 };
  }

  if (totalBytes === 0) return { error: "invalid_body_size", status: 413 };
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let rawBody;
  try {
    rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { error: "invalid_json", status: 400 };
  }
  try {
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: "invalid_payload", status: 400 };
    }
    return { body };
  } catch {
    return { error: "invalid_json", status: 400 };
  }
}

async function verifyTurnstile(token, request, env) {
  if (typeof token !== "string" || !token || token.length > 2048) {
    return { success: false, reason: "invalid_token" };
  }
  const expectedHostnames = configuredList(env.TURNSTILE_ALLOWED_HOSTNAMES);
  if (!env.TURNSTILE_SECRET_KEY || expectedHostnames.length === 0) {
    return { success: false, unavailable: true };
  }

  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token
  });
  const remoteIp = request.headers.get("CF-Connecting-IP");
  if (remoteIp) form.set("remoteip", remoteIp);

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });
    if (!response.ok) return { success: false, unavailable: true };
    const result = await response.json();
    const valid = result.success === true &&
      result.action === TURNSTILE_ACTION &&
      expectedHostnames.includes(result.hostname);
    return { success: valid, reason: valid ? null : "verification_failed" };
  } catch {
    return { success: false, unavailable: true };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowedOrigins = configuredList(env.ALLOWED_ORIGINS);
    const headers = corsHeaders(origin, allowedOrigins);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        success: true,
        service: "B2T-OCR Usage API",
        databaseConfigured: Boolean(env.DB),
        turnstileConfigured: Boolean(
          env.TURNSTILE_SECRET_KEY &&
          env.TELEMETRY_SESSION_SECRET &&
          configuredList(env.TURNSTILE_ALLOWED_HOSTNAMES).length &&
          allowedOrigins.length
        )
      }, 200, headers);
    }

    if (request.method === "OPTIONS") {
      if (!origin || !allowedOrigins.includes(origin)) {
        return json({ success: false, error: "origin_not_allowed" }, 403, headers);
      }
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname !== "/api/session" && url.pathname !== "/api/usage") {
      return json({ success: false, error: "not_found" }, 404, headers);
    }
    if (request.method !== "POST") {
      return json({ success: false, error: "method_not_allowed" }, 405, headers);
    }
    if (!origin || !allowedOrigins.includes(origin)) {
      return json({ success: false, error: "origin_not_allowed" }, 403, headers);
    }

    if (url.pathname === "/api/session") {
      if (!env.TURNSTILE_SECRET_KEY ||
          !env.TELEMETRY_SESSION_SECRET ||
          configuredList(env.TURNSTILE_ALLOWED_HOSTNAMES).length === 0) {
        return json({ success: false, error: "security_not_configured" }, 503, headers);
      }

      const parsed = await readJsonBody(request, 6000);
      if (parsed.error) {
        return json({ success: false, error: parsed.error }, parsed.status, headers);
      }
      const requestId = typeof parsed.body.request_id === "string" ? parsed.body.request_id : "";
      if (!isCanonicalUuid(requestId)) {
        return json({ success: false, error: "invalid_identifier" }, 400, headers);
      }

      const verification = await verifyTurnstile(parsed.body.turnstile_token, request, env);
      if (!verification.success) {
        return json({
          success: false,
          error: verification.unavailable ? "verification_unavailable" : "verification_failed"
        }, verification.unavailable ? 503 : 403, headers);
      }

      try {
        const sessionToken = await createSessionToken(requestId, env.TELEMETRY_SESSION_SECRET);
        return json({
          success: true,
          session_token: sessionToken,
          expires_in: SESSION_TTL_SECONDS
        }, 200, headers);
      } catch (error) {
        console.error("B2T-OCR session creation failed:", error);
        return json({ success: false, error: "session_creation_failed" }, 500, headers);
      }
    }

    if (!env.DB) {
      return json({ success: false, error: "database_binding_missing" }, 503, headers);
    }
    if (!env.TELEMETRY_SESSION_SECRET) {
      return json({ success: false, error: "security_not_configured" }, 503, headers);
    }

    const parsed = await readJsonBody(request);
    if (parsed.error) {
      return json({ success: false, error: parsed.error }, parsed.status, headers);
    }
    const body = parsed.body;
    const eventId = typeof body.event_id === "string" ? body.event_id : "";
    const requestId = typeof body.request_id === "string" ? body.request_id : "";
    const eventType = typeof body.event_type === "string" ? body.event_type : "";
    const status = body.status === undefined ? eventType : body.status;
    const imageCount = body.image_count;
    const estimatedInputTokens = body.estimated_input_tokens ?? 0;
    const reservedOutputTokens = body.reserved_output_tokens ?? 0;
    const actualInputTokens = body.actual_input_tokens ?? null;
    const actualOutputTokens = body.actual_output_tokens ?? null;
    const errorCode = typeof body.error_code === "string" ? body.error_code.slice(0, 100) : null;
    const details = body.details && typeof body.details === "object" && !Array.isArray(body.details)
      ? JSON.stringify(body.details)
      : null;

    if (!await verifySessionToken(body.session_token, requestId, env.TELEMETRY_SESSION_SECRET)) {
      return json({ success: false, error: "invalid_or_expired_session" }, 403, headers);
    }
    if (!isCanonicalUuid(eventId) || !isCanonicalUuid(requestId)) {
      return json({ success: false, error: "invalid_identifier" }, 400, headers);
    }
    if (!ALLOWED_EVENT_TYPES.has(eventType)) {
      return json({ success: false, error: "invalid_event_type" }, 400, headers);
    }
    if (typeof status !== "string" || status !== eventType) {
      return json({ success: false, error: "invalid_status" }, 400, headers);
    }
    if (!isIntegerInRange(imageCount, 0, 1000000) ||
        !isIntegerInRange(estimatedInputTokens, 0, 1000000000000) ||
        !isIntegerInRange(reservedOutputTokens, 0, 1000000000000) ||
        (actualInputTokens !== null && !isIntegerInRange(actualInputTokens, 0, 1000000000000)) ||
        (actualOutputTokens !== null && !isIntegerInRange(actualOutputTokens, 0, 1000000000000))) {
      return json({ success: false, error: "invalid_usage_values" }, 400, headers);
    }
    if (details && encoder.encode(details).byteLength > 4000) {
      return json({ success: false, error: "details_too_large" }, 400, headers);
    }

    try {
      const occurredAt = Math.floor(Date.now() / 1000);
      const insertResult = await env.DB.prepare(
        `INSERT OR IGNORE INTO usage_events (
          event_id, request_id, event_type, status, image_count,
          estimated_input_tokens, reserved_output_tokens, actual_input_tokens,
          actual_output_tokens, minute_window_start, day_window_start,
          error_code, occurred_at, details_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
      ).bind(
        eventId, requestId, eventType, status, imageCount,
        estimatedInputTokens, reservedOutputTokens, actualInputTokens,
        actualOutputTokens, errorCode, occurredAt, details
      ).run();

      const recorded = Number(insertResult?.meta?.changes || 0) > 0;
      return json(
        { success: true, recorded, event_id: eventId },
        recorded ? 201 : 200,
        headers
      );
    } catch (error) {
      console.error("B2T-OCR usage insert failed:", error);
      return json({ success: false, error: "usage_record_failed" }, 500, headers);
    }
  }
};
