import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const source = await readFile(new URL("./src/index.js", import.meta.url), "utf8");
const html = await readFile(new URL("../../publisher-test/index.html", import.meta.url), "utf8");
const scriptOpen = "<script>";
const scriptClose = "</script>";
const scriptStart = html.indexOf(scriptOpen);
const scriptEnd = html.indexOf(scriptClose, scriptStart + scriptOpen.length);

assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, "publisher test page must contain its application script");
const inlineScript = html.slice(scriptStart + scriptOpen.length, scriptEnd);
assert.doesNotThrow(() => new Function(inlineScript), "publisher test page JavaScript must parse");
assert.ok(html.includes("2026.12.26.10"));
assert.ok(html.includes("PUBLISHER_API_BASE"));

const { default: worker } = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);

const ORIGIN = "https://eshteraki.github.io";
const baseEnv = { ALLOWED_ORIGIN: ORIGIN };

const call = (path, init = {}, runtimeEnv = baseEnv) =>
  worker.fetch(new Request("https://publisher.test" + path, {
    ...init,
    headers: { Origin: ORIGIN, ...(init.headers || {}) }
  }), runtimeEnv);

let r = await call("/health", { method: "GET" });
assert.equal(r.status, 200);
assert.equal((await r.json()).destination, "@forward2groups");
assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);

r = await call("/api/publish", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}"
});
assert.equal(r.status, 410);
assert.equal((await r.json()).error, "direct_publish_disabled");

r = await call("/api/telegram/webhook", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}"
});
assert.equal(r.status, 403);

r = await worker.fetch(new Request("https://publisher.test/health", {
  headers: { Origin: "https://attacker.example" }
}), baseEnv);
assert.equal(r.status, 403);

r = await call("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ password: "x" })
}, baseEnv);
assert.equal(r.status, 503);

// Deterministic test-only key. A live key is generated locally and never committed.
const testAccessKey = "test-only-access-key-not-for-real-use";
const digest = new Uint8Array(await webcrypto.subtle.digest(
  "SHA-256",
  new TextEncoder().encode(testAccessKey)
));
const accessKeyHash = Buffer.from(digest).toString("base64url");
const sessionStore = new Map();

const authEnv = {
  ALLOWED_ORIGIN: ORIGIN,
  OPERATOR_ACCESS_KEY_HASH: accessKeyHash,
  DB: {
    prepare(sql) {
      return {
        bind(..._values) {
          return {
            run: async () => ({ meta: { changes: 1 } }),
            first: async () => sql.includes("SELECT attempts") ? { attempts: 1 } : null
          };
        }
      };
    }
  },
  SESSIONS: {
    put: async (key, value) => sessionStore.set(key, value),
    get: async key => sessionStore.get(key) ?? null,
    delete: async key => sessionStore.delete(key)
  }
};

r = await call("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ password: "wrong-key" })
}, authEnv);
assert.equal(r.status, 401);
assert.equal((await r.json()).error, "invalid_credentials");

r = await call("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ password: testAccessKey })
}, authEnv);
assert.equal(r.status, 200);
const loginData = await r.json();
assert.equal(loginData.ok, true);
assert.ok(loginData.csrf);

const setCookie = r.headers.get("set-cookie");
assert.ok(setCookie);
const cookie = setCookie.split(";")[0];

r = await call("/api/auth/session", {
  method: "GET",
  headers: { cookie }
}, authEnv);
assert.equal(r.status, 200);
const sessionData = await r.json();
assert.equal(sessionData.authenticated, true);
assert.equal(sessionData.csrf, loginData.csrf);

console.log("Telegram publisher route, access-key login, and session tests passed.");
