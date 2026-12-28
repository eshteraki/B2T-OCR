import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { File } from "node:buffer";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
if (!globalThis.File) globalThis.File = File;

const source = await readFile(new URL("./src/index.js", import.meta.url), "utf8");
const html = await readFile(new URL("../../publisher-test/index.html", import.meta.url), "utf8");
const scriptOpen = "<script>";
const scriptClose = "</script>";
const scriptStart = html.indexOf(scriptOpen);
const scriptEnd = html.indexOf(scriptClose, scriptStart + scriptOpen.length);

assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, "publisher test page must contain its application script");
const inlineScript = html.slice(scriptStart + scriptOpen.length, scriptEnd);
assert.doesNotThrow(() => new Function(inlineScript), "publisher test page JavaScript must parse");
assert.ok(html.includes("2026.12.28.01"));
assert.ok(html.includes("PUBLISHER_API_BASE = window.location.origin"));
assert.ok(html.includes("PUBLISHER_API_BASE + '/api/test-preview'"));
assert.ok(!html.includes("PUBLISHER_API_BASE + '/api/publish-preview'"));
assert.ok(html.includes("هیچ پستی در کانال منتشر نمی‌شود"));
const wranglerConfig = await readFile(new URL("./wrangler.toml", import.meta.url), "utf8");
assert.match(wranglerConfig, /\[assets\]\s*directory = "\.\.\/\.\.\/publisher-test"/);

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
assert.equal(r.status, 410);
assert.equal((await r.json()).error, "webhook_disabled_in_preview");

r = await worker.fetch(new Request("https://publisher.test/health", {
  headers: { Origin: "https://attacker.example" }
}), baseEnv);
assert.equal(r.status, 403);

// A page served by this Worker must be allowed to call its own same-origin API.
r = await worker.fetch(new Request("https://publisher.test/health", {
  headers: { Origin: "https://publisher.test" }
}), baseEnv);
assert.equal(r.status, 200);

r = await call("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ password: "x" })
}, baseEnv);
assert.equal(r.status, 503);

// Deterministic test-only key. A live key is generated locally and never committed.
const testAccessKey = "A".repeat(43);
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


// The preview environment must never publish to the channel or activate a webhook.
r = await call("/api/publish-preview", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}"
}, authEnv);
assert.equal(r.status, 410);
assert.equal((await r.json()).error, "preview_only_mode");

r = await call("/api/telegram/webhook", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}"
}, authEnv);
assert.equal(r.status, 410);

// The admin-only test route requires an authenticated session and matching CSRF token.
r = await call("/api/test-preview", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: new FormData()
}, authEnv);
assert.equal(r.status, 401);

r = await call("/api/test-preview", {
  method: "POST",
  headers: { cookie, "x-csrf-token": "wrong-csrf" },
  body: new FormData()
}, authEnv);
assert.equal(r.status, 401);

// Missing Telegram token must fail closed without attempting an external send.
const noTelegramEnv = { ...authEnv, TELEGRAM_BOT_TOKEN: undefined };
const missingTokenForm = new FormData();
missingTokenForm.set("caption", "آزمایش خصوصی");
missingTokenForm.set("image", new File([new Uint8Array([0xff, 0xd8, 0xff])], "test.jpg", {type:"image/jpeg"}));
r = await call("/api/test-preview", {
  method: "POST",
  headers: { cookie, "x-csrf-token": loginData.csrf },
  body: missingTokenForm
}, noTelegramEnv);
assert.equal(r.status, 503);
assert.equal((await r.json()).error, "telegram_not_configured");

// Mock Telegram's sendPhoto response. No network request is made by this test.
const originalFetch = globalThis.fetch;
let telegramRequestChecked = false;
globalThis.fetch = async input => {
  const request = input instanceof Request ? input : new Request(input);
  const url = new URL(request.url);
  assert.equal(url.hostname, "api.telegram.org");
  assert.ok(url.pathname.endsWith("/sendPhoto"));
  assert.ok(url.pathname.startsWith("/botunit-test-token/"));
  const outgoingForm = await request.formData();
  assert.equal(outgoingForm.get("chat_id"), "7417918029");
  assert.equal(outgoingForm.get("caption"), "آزمایش خصوصی بدون انتشار کانال");
  const outgoingPhoto = outgoingForm.get("photo");
  assert.ok(outgoingPhoto instanceof File);
  assert.equal(outgoingPhoto.type, "image/jpeg");
  telegramRequestChecked = true;
  return new Response(JSON.stringify({ok:true,result:{message_id:98765}}), {
    status:200,
    headers:{"content-type":"application/json"}
  });
};

try {
  const testForm = new FormData();
  testForm.set("caption", "آزمایش خصوصی بدون انتشار کانال");
  testForm.set("image", new File([new Uint8Array([0xff, 0xd8, 0xff])], "test.jpg", {type:"image/jpeg"}));

  const telegramTestEnv = { ...authEnv, TELEGRAM_BOT_TOKEN: "unit-test-token" };
  r = await call("/api/test-preview", {
    method: "POST",
    headers: { cookie, "x-csrf-token": loginData.csrf },
    body: testForm
  }, telegramTestEnv);
  assert.equal(r.status, 200);
  const testPreviewData = await r.json();
  assert.equal(testPreviewData.ok, true);
  assert.equal(testPreviewData.status, "preview_sent");
  assert.equal(testPreviewData.message_id, 98765);
  assert.equal(telegramRequestChecked, true);

  const repeatedForm = new FormData();
  repeatedForm.set("caption", "ارسال تکراری");
  repeatedForm.set("image", new File([new Uint8Array([0xff, 0xd8, 0xff])], "test.jpg", {type:"image/jpeg"}));
  r = await call("/api/test-preview", {
    method: "POST",
    headers: { cookie, "x-csrf-token": loginData.csrf },
    body: repeatedForm
  }, telegramTestEnv);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error, "preview_rate_limited");
} finally {
  globalThis.fetch = originalFetch;
}

console.log("Telegram publisher route, access-key login, session, admin-only preview, and channel/webhook isolation tests passed.");
