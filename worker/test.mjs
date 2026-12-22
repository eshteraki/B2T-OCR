import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const source = await readFile(new URL("./index.js", import.meta.url), "utf8");
const moduleUrl = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const { default: worker } = await import(moduleUrl);

let nextChanges = 1;
let lastSql = "";
let lastValues = [];
const DB = {
  prepare(sql) {
    lastSql = sql;
    return {
      bind(...values) {
        lastValues = values;
        return { async run() { return { meta: { changes: nextChanges } }; } };
      }
    };
  }
};

const ORIGIN = "https://eshteraki.github.io";
const env = {
  DB,
  ALLOWED_ORIGINS: ORIGIN,
  TURNSTILE_ALLOWED_HOSTNAMES: "eshteraki.github.io",
  TURNSTILE_SECRET_KEY: "test-turnstile-secret",
  TELEMETRY_SESSION_SECRET: "test-session-secret-with-sufficient-length"
};
const request = (path, body, options = {}) => new Request("https://worker.test" + path, {
  method: options.method || "POST",
  headers: {
    Origin: options.origin === undefined ? ORIGIN : options.origin,
    "Content-Type": "application/json",
    ...(options.headers || {})
  },
  body: body === undefined ? undefined : JSON.stringify(body)
});

const health = await worker.fetch(new Request("https://worker.test/health", {
  headers: { Origin: ORIGIN }
}), env);
assert.equal(health.status, 200);
const healthBody = await health.json();
assert.equal(healthBody.databaseConfigured, true);
assert.equal(healthBody.turnstileConfigured, true);
assert.equal(health.headers.get("Access-Control-Allow-Origin"), ORIGIN);

const options = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "OPTIONS",
  headers: { Origin: ORIGIN }
}), env);
assert.equal(options.status, 204);

const rejectedOptions = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "OPTIONS",
  headers: { Origin: "https://attacker.example" }
}), env);
assert.equal(rejectedOptions.status, 403);

const noOrigin = await worker.fetch(new Request("https://worker.test/api/session", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}"
}), env);
assert.equal(noOrigin.status, 403);

const wrongOrigin = await worker.fetch(request("/api/session", {
  request_id: "22222222-2222-4222-8222-222222222222",
  turnstile_token: "valid-token"
}, { origin: "https://attacker.example" }), env);
assert.equal(wrongOrigin.status, 403);

const unconfigured = await worker.fetch(request("/api/session", {
  request_id: "22222222-2222-4222-8222-222222222222",
  turnstile_token: "valid-token"
}), { ALLOWED_ORIGINS: ORIGIN });
assert.equal(unconfigured.status, 503);
assert.equal((await unconfigured.json()).error, "security_not_configured");

let turnstileMode = "valid";
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(init.method, "POST");
  const form = new URLSearchParams(init.body);
  assert.equal(form.get("secret"), env.TURNSTILE_SECRET_KEY);
  assert.equal(form.get("response"), "valid-token");
  if (turnstileMode === "unavailable") return new Response("upstream error", { status: 502 });
  if (turnstileMode === "invalid") {
    return new Response(JSON.stringify({
      success: false,
      "error-codes": ["timeout-or-duplicate"]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({
    success: true,
    hostname: turnstileMode === "wrong_hostname" ? "attacker.example" : "eshteraki.github.io",
    action: turnstileMode === "wrong_action" ? "unrelated_action" : "b2t_ocr_usage"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
};

const requestId = "22222222-2222-4222-8222-222222222222";
const sessionResponse = await worker.fetch(request("/api/session", {
  request_id: requestId,
  turnstile_token: "valid-token"
}), env);
assert.equal(sessionResponse.status, 200);
const sessionBody = await sessionResponse.json();
assert.equal(sessionBody.success, true);
assert.equal(sessionBody.expires_in, 1800);
assert.equal(typeof sessionBody.session_token, "string");
assert.ok(sessionBody.session_token.length > 30);

turnstileMode = "wrong_hostname";
const wrongHostnameChallenge = await worker.fetch(request("/api/session", {
  request_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  turnstile_token: "valid-token"
}), env);
assert.equal(wrongHostnameChallenge.status, 403);
assert.equal((await wrongHostnameChallenge.json()).error, "verification_failed");

turnstileMode = "wrong_action";
const wrongActionChallenge = await worker.fetch(request("/api/session", {
  request_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  turnstile_token: "valid-token"
}), env);
assert.equal(wrongActionChallenge.status, 403);
assert.equal((await wrongActionChallenge.json()).error, "verification_failed");

turnstileMode = "valid";
turnstileMode = "invalid";
const invalidChallenge = await worker.fetch(request("/api/session", {
  request_id: "33333333-3333-4333-8333-333333333333",
  turnstile_token: "valid-token"
}), env);
assert.equal(invalidChallenge.status, 403);
assert.equal((await invalidChallenge.json()).error, "verification_failed");

turnstileMode = "unavailable";
const unavailableChallenge = await worker.fetch(request("/api/session", {
  request_id: "33333333-3333-4333-8333-333333333333",
  turnstile_token: "valid-token"
}), env);
assert.equal(unavailableChallenge.status, 503);
assert.equal((await unavailableChallenge.json()).error, "verification_unavailable");
turnstileMode = "valid";

const event = {
  event_id: "11111111-1111-4111-8111-111111111111",
  request_id: requestId,
  session_token: sessionBody.session_token,
  event_type: "reserved",
  status: "reserved",
  image_count: 2,
  estimated_input_tokens: 0,
  reserved_output_tokens: 0,
  actual_input_tokens: null,
  actual_output_tokens: null,
  error_code: null,
  details: { phase: "user_started", engine: "PaddleOCR-browser" }
};

const accepted = await worker.fetch(request("/api/usage", event), env);
assert.equal(accepted.status, 201);
assert.deepEqual(await accepted.json(), {
  success: true,
  recorded: true,
  event_id: event.event_id
});
assert.equal((lastSql.match(/\?/g) || []).length, lastValues.length);
assert.equal(lastValues.length, 12);
assert.match(lastSql, /NULL, NULL/);
assert.equal(lastValues[0], event.event_id);
assert.equal(lastValues[1], requestId);
assert.equal(lastValues[5], 0);
assert.equal(lastValues[6], 0);
assert.equal(lastValues[7], null);
assert.equal(lastValues[8], null);

const wrongRequestId = await worker.fetch(request("/api/usage", {
  ...event,
  event_id: "44444444-4444-4444-8444-444444444444",
  request_id: "55555555-5555-4555-8555-555555555555"
}), env);
assert.equal(wrongRequestId.status, 403);
assert.equal((await wrongRequestId.json()).error, "invalid_or_expired_session");

const [tokenPayload, tokenSignature] = sessionBody.session_token.split(".");
const changedSignatureFirstChar = (tokenSignature[0] === "A" ? "B" : "A") + tokenSignature.slice(1);
const tamperedToken = await worker.fetch(request("/api/usage", {
  ...event,
  event_id: "66666666-6666-4666-8666-666666666666",
  session_token: tokenPayload + "." + changedSignatureFirstChar
}), env);
assert.equal(tamperedToken.status, 403);

const missingToken = await worker.fetch(request("/api/usage", {
  ...event,
  event_id: "77777777-7777-4777-8777-777777777777",
  session_token: undefined
}), env);
assert.equal(missingToken.status, 403);

nextChanges = 0;
const duplicate = await worker.fetch(request("/api/usage", event), env);
assert.equal(duplicate.status, 200);
assert.equal((await duplicate.json()).recorded, false);

const validContentLength = await worker.fetch(request("/api/session", {}, {
  headers: { "Content-Length": "2" }
}), env);
assert.equal(validContentLength.status, 400);
assert.equal((await validContentLength.json()).error, "invalid_identifier");

const oversizedByHeader = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { Origin: ORIGIN, "Content-Type": "application/json", "Content-Length": "12001" },
  body: "{}"
}), env);
assert.equal(oversizedByHeader.status, 413);
assert.equal((await oversizedByHeader.json()).error, "invalid_body_size");

let streamCancelled = false;
const oversizedStream = new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { Origin: ORIGIN, "Content-Type": "application/json" },
  body: new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(8000));
      controller.enqueue(new Uint8Array(8000));
    },
    cancel() { streamCancelled = true; }
  }),
  duplex: "half"
});
const oversizedByStream = await worker.fetch(oversizedStream, env);
assert.equal(oversizedByStream.status, 413);
assert.equal((await oversizedByStream.json()).error, "invalid_body_size");

const malformedJson = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { Origin: ORIGIN, "Content-Type": "application/json" },
  body: "{not-json"
}), env);
assert.equal(malformedJson.status, 400);
assert.equal((await malformedJson.json()).error, "invalid_json");

const invalidEvent = await worker.fetch(request("/api/usage", {
  ...event, event_id: "88888888-8888-4888-8888-888888888888", event_type: "quota_exceeded"
}), env);
assert.equal(invalidEvent.status, 400);
assert.equal((await invalidEvent.json()).error, "invalid_event_type");

const malformedUuid = await worker.fetch(request("/api/usage", {
  ...event, event_id: "gggggggg-gggg-4ggg-8ggg-gggggggggggg"
}), env);
assert.equal(malformedUuid.status, 400);
assert.equal((await malformedUuid.json()).error, "invalid_identifier");

const nonCanonicalUuid = await worker.fetch(request("/api/usage", {
  ...event, event_id: "11111111111141118111111111111111"
}), env);
assert.equal(nonCanonicalUuid.status, 400);
assert.equal((await nonCanonicalUuid.json()).error, "invalid_identifier");

const mismatchedStatus = await worker.fetch(request("/api/usage", {
  ...event, event_id: "99999999-9999-4999-8999-999999999999", status: "completed"
}), env);
assert.equal(mismatchedStatus.status, 400);
assert.equal((await mismatchedStatus.json()).error, "invalid_status");

const invalidNumbers = await worker.fetch(request("/api/usage", {
  ...event, event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", image_count: -1
}), env);
assert.equal(invalidNumbers.status, 400);
assert.equal((await invalidNumbers.json()).error, "invalid_usage_values");

nextChanges = 1;
const releasedEvent = await worker.fetch(request("/api/usage", {
  ...event,
  event_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  event_type: "released",
  status: "released"
}), env);
assert.equal(releasedEvent.status, 201);
assert.equal((await releasedEvent.json()).recorded, true);

const tooMuchDetails = await worker.fetch(request("/api/usage", {
  ...event, event_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  details: { note: "x".repeat(5000) }
}), env);
assert.equal(tooMuchDetails.status, 400);
assert.equal((await tooMuchDetails.json()).error, "details_too_large");

const failingDb = {
  prepare() {
    return { bind() { return { async run() { throw new Error("private database detail"); } }; } };
  }
};
const dbFailure = await worker.fetch(request("/api/usage", {
  ...event,
  event_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
}), { ...env, DB: failingDb });
assert.equal(dbFailure.status, 500);
const dbFailureBody = await dbFailure.json();
assert.equal(dbFailureBody.error, "usage_record_failed");
assert.equal("message" in dbFailureBody, false);

globalThis.fetch = originalFetch;
console.log("Worker Turnstile/session/API tests passed.");
