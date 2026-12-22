// Client telemetry only: this API does not enforce per-user or global usage limits.
const ALLOWED_EVENT_TYPES = new Set([
  "reserved",
  "sent",
  "completed",
  "failed",
  "unknown",
  "released"
]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function isIntegerInRange(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        success: true,
        service: "B2T-OCR Usage API",
        databaseConfigured: Boolean(env.DB)
      });
    }

    if (url.pathname !== "/api/usage" || request.method !== "POST") {
      return json({ success: false, error: "not_found" }, 404);
    }

    if (!env.DB) {
      return json({ success: false, error: "database_binding_missing" }, 503);
    }

    let body;
    try {
      const rawBody = await request.text();
      if (!rawBody || new TextEncoder().encode(rawBody).byteLength > 12000) {
        return json({ success: false, error: "invalid_body_size" }, 413);
      }
      body = JSON.parse(rawBody);
    } catch {
      return json({ success: false, error: "invalid_json" }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ success: false, error: "invalid_payload" }, 400);
    }

    try {
      const eventId = typeof body.event_id === "string" ? body.event_id : "";
      const requestId = typeof body.request_id === "string" ? body.request_id : "";
      const eventType = typeof body.event_type === "string" ? body.event_type : "";
      const status = typeof body.status === "string" ? body.status : eventType;
      const imageCount = body.image_count;
      const estimatedInputTokens = body.estimated_input_tokens ?? 0;
      const reservedOutputTokens = body.reserved_output_tokens ?? 0;
      const actualInputTokens = body.actual_input_tokens ?? null;
      const actualOutputTokens = body.actual_output_tokens ?? null;
      const errorCode = typeof body.error_code === "string" ? body.error_code.slice(0, 100) : null;
      const details = body.details && typeof body.details === "object" && !Array.isArray(body.details)
        ? JSON.stringify(body.details)
        : null;

      if (!/^[0-9a-f-]{36}$/i.test(eventId) || !/^[0-9a-f-]{36}$/i.test(requestId)) {
        return json({ success: false, error: "invalid_identifier" }, 400);
      }
      if (!ALLOWED_EVENT_TYPES.has(eventType)) {
        return json({ success: false, error: "invalid_event_type" }, 400);
      }
      if (!status || status.length > 40) {
        return json({ success: false, error: "invalid_status" }, 400);
      }
      if (!isIntegerInRange(imageCount, 0, 1000000) ||
          !isIntegerInRange(estimatedInputTokens, 0, 1000000000000) ||
          !isIntegerInRange(reservedOutputTokens, 0, 1000000000000) ||
          (actualInputTokens !== null && !isIntegerInRange(actualInputTokens, 0, 1000000000000)) ||
          (actualOutputTokens !== null && !isIntegerInRange(actualOutputTokens, 0, 1000000000000))) {
        return json({ success: false, error: "invalid_usage_values" }, 400);
      }
      if (details && new TextEncoder().encode(details).byteLength > 4000) {
        return json({ success: false, error: "details_too_large" }, 400);
      }

      const occurredAt = Math.floor(Date.now() / 1000);
      const insertResult = await env.DB.prepare(
        `INSERT OR IGNORE INTO usage_events (
          event_id,
          request_id,
          event_type,
          status,
          image_count,
          estimated_input_tokens,
          reserved_output_tokens,
          actual_input_tokens,
          actual_output_tokens,
          minute_window_start,
          day_window_start,
          error_code,
          occurred_at,
          details_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
      ).bind(
        eventId,
        requestId,
        eventType,
        status,
        imageCount,
        estimatedInputTokens,
        reservedOutputTokens,
        actualInputTokens,
        actualOutputTokens,
        errorCode,
        occurredAt,
        details
      ).run();

      const recorded = Number(insertResult?.meta?.changes || 0) > 0;
      return json(
        { success: true, recorded, event_id: eventId },
        recorded ? 201 : 200
      );
    } catch (error) {
      // Keep database/internal error details out of the public API response.
      console.error("B2T-OCR usage insert failed:", error);
      return json({ success: false, error: "usage_record_failed" }, 500);
    }
  }
};
