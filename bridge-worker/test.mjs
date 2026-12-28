import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./src/index.js", import.meta.url), "utf8");
const worker = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const handler = worker.default;
const env = {
  ALLOWED_ORIGIN: "https://eshteraki.github.io",
  MAX_BODY_BYTES: "2000000",
  TBC_SUBMIT_WEBHOOK_URL: "https://example.invalid/tbc",
  BRIDGE_SHARED_SECRET: "test-only-secret-that-is-long-enough-for-hmac"
};

async function call(path, init = {}, overrides = {}) {
  const request = new Request("https://bridge.example" + path, init);
  return handler.fetch(request, { ...env, ...overrides });
}

let response = await call("/api/handoff", { method: "POST", headers: { Origin: "https://evil.example" } });
assert.equal(response.status, 403, "reject untrusted Origin");

response = await call("/api/handoff", {
  method: "OPTIONS",
  headers: {
    Origin: env.ALLOWED_ORIGIN,
    "Access-Control-Request-Headers": "content-type, x-telegram-init-data"
  }
});
assert.equal(response.status, 204, "allow exact CORS preflight");
assert.equal(response.headers.get("access-control-allow-origin"), env.ALLOWED_ORIGIN);

response = await call("/api/handoff", {
  method: "OPTIONS",
  headers: {
    Origin: env.ALLOWED_ORIGIN,
    "Access-Control-Request-Headers": "content-type, authorization"
  }
});
assert.equal(response.status, 403, "reject unapproved preflight headers");

response = await call("/wrong", {
  method: "POST",
  headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json" },
  body: "{}"
});
assert.equal(response.status, 404, "reject unknown route");

response = await call("/api/handoff", {
  method: "POST",
  headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "text/plain" },
  body: "{}"
});
assert.equal(response.status, 415, "reject non-JSON content type");

for (const badLength of ["abc", "1", "2000001"]) {
  response = await call("/api/handoff", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "Content-Type": "application/json",
      "Content-Length": badLength
    },
    body: "{}"
  });
  assert.equal(response.status, 413, "reject invalid or out-of-range Content-Length: " + badLength);
}

response = await call("/api/handoff", {
  method: "POST",
  headers: {
    Origin: env.ALLOWED_ORIGIN,
    "Content-Type": "application/json",
    "Content-Length": "2"
  },
  body: "{}"
});
assert.equal(response.status, 401, "reject missing Telegram initData before upstream relay");

response = await call("/api/handoff", {
  method: "POST",
  headers: { Origin: env.ALLOWED_ORIGIN, "Content-Type": "application/json" },
  body: "{}"
}, { TBC_SUBMIT_WEBHOOK_URL: "" });
assert.equal(response.status, 503, "fail closed when TBC receiver is not configured");

console.log("Bridge Worker tests passed: 10 cases.");
