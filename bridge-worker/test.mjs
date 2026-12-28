import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

const ed25519PublicKey = Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex");
const ed25519Signature = Buffer.from(
  "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
  "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  "hex"
);
const ed25519Key = await webcrypto.subtle.importKey(
  "raw", ed25519PublicKey, { name: "Ed25519" }, false, ["verify"]
);
assert.equal(
  await webcrypto.subtle.verify({ name: "Ed25519" }, ed25519Key, ed25519Signature, new Uint8Array()),
  true,
  "WebCrypto must pass the RFC 8032 Ed25519 known-answer test"
);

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

console.log("Bridge Worker tests passed: 11 cases, including RFC 8032 Ed25519 known-answer test.");
