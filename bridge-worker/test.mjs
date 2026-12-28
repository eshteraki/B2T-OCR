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


// Official Telegram third-party validation fixture (production).
// This independently checks URL decoding, canonical field ordering, bot-ID prefix,
// base64url signature decoding, and Ed25519 verification against Telegram's published vector.
const telegramFixture =
  "user=%7B%22id%22%3A279058397%2C%22first_name%22%3A%22Vladislav%20%2B%20-%20%3F%20%5C%2F%22%2C%22last_name%22%3A%22Kibenko%22%2C%22username%22%3A%22vdkfrost%22%2C%22language_code%22%3A%22ru%22%2C%22is_premium%22%3Atrue%2C%22allows_write_to_pm%22%3Atrue%2C%22photo_url%22%3A%22https%3A%5C%2F%5C%2Ft.me%5C%2Fi%5C%2Fuserpic%5C%2F320%5C%2F4FPEE4tmP3ATHa57u6MqTDih13LTOiMoKoLDRG4PnSA.svg%22%7D" +
  "&chat_instance=8134722200314281151" +
  "&chat_type=private" +
  "&auth_date=1733584787" +
  "&hash=2174df5b000556d044f3f020384e879c8efcab55ddea2ced4eb752e93e7080d6" +
  "&signature=zL-ucjNyREiHDE8aihFwpfR9aggP2xiAo3NSpfe-p7IbCisNlDKlo7Kb6G4D0Ao2mBrSgEk4maLSdv6MLIlADQ";
const fixtureParams = new URLSearchParams(telegramFixture);
const fixtureSignature = fixtureParams.get("signature");
const fixturePairs = Array.from(fixtureParams.entries())
  .filter(([key]) => key !== "hash" && key !== "signature")
  .sort(([a], [b]) => a < b ? -1 : (a > b ? 1 : 0));
const fixtureCanonicalPairs = Array.from(fixtureParams.entries())
  .filter(([key]) => key !== "hash" && key !== "signature");
const fixtureDataCheckString = "7342037359:WebAppData\n" +
  fixtureCanonicalPairs.map(([key, value]) => key + "=" + value).sort().join("\n");
assert.equal(
  worker.createTelegramDataCheckString(fixtureCanonicalPairs),
  fixtureDataCheckString.slice("7342037359:WebAppData\n".length),
  "Worker must match @tma.js/init-data canonical key=value sorting"
);
const telegramProductionKey = Buffer.from(
  "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d",
  "hex"
);
const telegramFixtureKey = await webcrypto.subtle.importKey(
  "raw", telegramProductionKey, { name: "Ed25519" }, false, ["verify"]
);
assert.equal(
  await webcrypto.subtle.verify(
    { name: "Ed25519" },
    telegramFixtureKey,
    Buffer.from(fixtureSignature, "base64url"),
    new TextEncoder().encode(fixtureDataCheckString)
  ),
  true,
  "Telegram's published third-party Ed25519 fixture must verify"
);

assert.equal(
  await worker.verifyTelegramEd25519(
    fixtureDataCheckString,
    fixtureSignature,
    "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d"
  ),
  true,
  "Worker's production Ed25519 verifier must accept Telegram's published fixture"
);

console.log("Bridge Worker tests passed: 13 checks, including RFC 8032 and the Worker verifier against Telegram's official fixture.");
