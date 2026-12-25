import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("./index.js", import.meta.url), "utf8");
const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));

const ORIGIN = "https://example.test";
let telegramCalls = [];
let telegramFailureMode = null;
globalThis.fetch = async (url, init = {}) => {
  const method = String(url).split("/").pop();
  let params = {};
  if (init.body instanceof URLSearchParams) params = Object.fromEntries(init.body.entries());
  if (init.body instanceof FormData) params = { formData: true, ...Object.fromEntries(init.body.entries()) };
  telegramCalls.push({ method, params });
  if (telegramFailureMode?.method === method && telegramFailureMode.mode === "timeout") {
    throw new Error("network timeout");
  }
  if (telegramFailureMode?.method === method && telegramFailureMode.mode === "reject") {
    return new Response(JSON.stringify({ ok: false, description: "Forbidden" }), {
      status: 400, headers: { "content-type": "application/json" }
    });
  }
  let result = true;
  if (method === "sendPhoto") result = { message_id: 501, photo: [{ file_id: "preview-file-id" }] };
  if (method === "sendMediaGroup") result = [
    { message_id: 500, photo: [{ file_id: "preview-main-file-id" }] },
    { message_id: 501, photo: [{ file_id: "preview-price-file-id" }] }
  ];
  if (method === "sendMessage") result = { message_id: 502 };
  if (telegramFailureMode?.method === method && typeof telegramFailureMode.afterSuccess === "function") {
    telegramFailureMode.afterSuccess();
  }
  return new Response(JSON.stringify({
    ok: true,
    result
  }), { status: 200, headers: { "content-type": "application/json" } });
};

function makeDb(initialRow = null) {
  const state = { row: initialRow ? { ...initialRow } : null, updates: [], loseNextStaleUpdate: false };
  return {
    state,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (sql.includes("SELECT status,media_file_ids,caption")) return state.row ? { ...state.row } : null;
          if (sql.includes("SELECT status,message_id,created_at,reviewed_at,sent_at")) return state.row ? { ...state.row } : null;
          if (sql.includes("auth_rate_limits")) return { hit_count: 1 };
          return null;
        },
        async run() {
          state.updates.push({ sql, values });
          if (sql.includes("INSERT INTO publish_jobs")) {
            if (state.row) throw new Error("duplicate");
            state.row = { idempotency_key: values[0], status: "preview_sending", created_at: Math.floor(Date.now() / 1000), caption: values[1] };
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='pending_approval'")) {
            if (state.row?.status !== "preview_sending") return { meta: { changes: 0 } };
            state.row.status = "pending_approval";
            state.row.media_file_ids = values[0];
            state.row.admin_preview_message_id = values[1];
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET admin_control_message_id")) {
            state.row.admin_control_message_id = values[0];
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='publishing'")) {
            if (state.row?.status !== "pending_approval") return { meta: { changes: 0 } };
            state.row.status = "publishing";
            state.row.reviewed_at = Math.floor(Date.now() / 1000);
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='rejected'")) {
            if (state.row?.status !== "pending_approval") return { meta: { changes: 0 } };
            state.row.status = "rejected";
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='sent'")) {
            state.row.status = "sent";
            state.row.message_id = values[0];
            state.row.sent_at = Math.floor(Date.now() / 1000);
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='unknown'")) {
            if (state.loseNextStaleUpdate) {
              state.loseNextStaleUpdate = false;
              state.row.status = "pending_approval";
              return { meta: { changes: 0 } };
            }
            state.row.status = "unknown";
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status=?")) {
            state.row.status = values[0];
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
}
const assetRequests = [];
const sessionStore = new Map();
const makeEnv = db => ({
  ASSETS: { async fetch(request) {
    const path = new URL(request.url).pathname;
    assetRequests.push(path);
    return new Response("static:" + path, { status: 200, headers: { "content-type": "text/plain" } });
  } },
  ALLOWED_ORIGIN: ORIGIN,
  AUTH_KV: {
    async get(key){ return sessionStore.get(key) || null; },
    async put(key,value){ sessionStore.set(key,value); },
    async delete(key){ sessionStore.delete(key); }
  },
  PUBLISH_DB: db,
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
  ADMIN_PASSWORD_HASH: "configured",
  ADMIN_ID: "7417918029"
});
const req = (path, body, headers = {}) => new Request("https://publisher.test" + path, {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body)
});
const webhookHeaders = { "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret" };

async function passwordHash(password, saltText) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltText), c => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}
async function sha256ForTest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes));
}
async function seedSession(token, csrf, authVersion = "1", expiresAt = Date.now() + 60_000) {
  sessionStore.set("session:" + await sha256ForTest(token), JSON.stringify({
    csrfHash: await sha256ForTest(csrf), csrfToken: csrf, expiresAt, authVersion
  }));
  return {
    Origin: "https://publisher.test",
    Cookie: "__Host-b2t_pub_session=" + encodeURIComponent(token),
    "X-CSRF-Token": csrf
  };
}

{
  const db = makeDb();
  const incomplete = await worker.fetch(new Request("https://publisher.test/health"), makeEnv(db));
  assert.equal((await incomplete.json()).configured, false,
    "health must not report configured when required password salt or release bindings are absent");
  const completeEnv = {
    ...makeEnv(db), ADMIN_PASSWORD_SALT: btoa("publisher-test-salt-32-bytes-long")
  };
  const complete = await worker.fetch(new Request("https://publisher.test/health"), completeEnv);
  assert.equal((await complete.json()).configured, true,
    "health should report configured only when every required runtime secret and binding exists");
}

{
  const db = makeDb();
  const response = await worker.fetch(new Request("https://publisher.test/api/publish", {
    method: "POST", headers: { Origin: ORIGIN }
  }), makeEnv(db));
  assert.equal(response.status, 410, "direct publishing must stay disabled");
  assert.equal(telegramCalls.length, 0, "direct publishing must not call Telegram");
}

{
  const db = makeDb();
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: { id: "cb-invalid-secret", from: { id: 7417918029 }, message: { chat: { id: 7417918029 }, message_id: 1 }, data: "approve:11111111-1111-4111-8111-111111111111" }
  }, { "X-Telegram-Bot-Api-Secret-Token": "incorrect-secret" }), makeEnv(db));
  assert.equal(response.status, 403, "invalid webhook secret must be rejected");
}

{
  const db = makeDb();
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: { id: "cb1", from: { id: 999 }, message: { chat: { id: 999 }, message_id: 1 }, data: "approve:11111111-1111-4111-8111-111111111111" }
  }), makeEnv(db));
  assert.equal(response.status, 403, "webhook without secret must be rejected");
}

{
  const db = makeDb({
    idempotency_key: "11111111-1111-4111-8111-111111111111",
    status: "pending_approval",
    media_file_ids: '["telegram-file-1"]',
    caption: "آگهی آزمایشی"
  });
  const before = telegramCalls.filter(x => x.method === "sendPhoto").length;
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: { id: "cb-unauthorized", from: { id: 999 }, message: { chat: { id: 999 }, message_id: 20 }, data: "approve:11111111-1111-4111-8111-111111111111" }
  }, webhookHeaders), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "pending_approval");
  assert.equal(telegramCalls.filter(x => x.method === "sendPhoto").length, before, "non-admin must never publish");
}

{
  const db = makeDb({
    idempotency_key: "22222222-2222-4222-8222-222222222222",
    status: "pending_approval",
    media_file_ids: '["telegram-file-2"]',
    caption: "متن نهایی آگهی",
    destination: "@attacker_channel",
    admin_control_message_id: 31
  });
  const env = makeEnv(db);
  const update = {
    callback_query: {
      id: "cb-approved",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 31 },
      data: "approve:22222222-2222-4222-8222-222222222222"
    }
  };
  const before = telegramCalls.filter(x => x.method === "sendPhoto").length;
  const response = await worker.fetch(req("/telegram/webhook", update, webhookHeaders), env);
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "sent");
  assert.equal(db.state.row.message_id, 501);
  const sends = telegramCalls.filter(x => x.method === "sendPhoto").slice(before);
  assert.equal(sends.length, 1, "approved item should be sent once");
  assert.equal(sends[0].params.chat_id, "@forward2groups");
  assert.equal(sends[0].params.photo, "telegram-file-2");

  await worker.fetch(req("/telegram/webhook", update, webhookHeaders), env);
  assert.equal(telegramCalls.filter(x => x.method === "sendPhoto").length, before + 1, "duplicate callback must not resend");
}

{
  const db = makeDb({
    idempotency_key: "14141414-1414-4141-8141-141414141414",
    status: "pending_approval",
    media_file_ids: '["telegram-file-concurrent"]',
    caption: "تأیید هم‌زمان",
    admin_control_message_id: 36
  });
  const update = {
    callback_query: {
      id: "cb-concurrent-approval",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 36 },
      data: "approve:14141414-1414-4141-8141-141414141414"
    }
  };
  const before = telegramCalls.filter(x => x.method === "sendPhoto").length;
  await Promise.all([
    worker.fetch(req("/telegram/webhook", update, webhookHeaders), makeEnv(db)),
    worker.fetch(req("/telegram/webhook", update, webhookHeaders), makeEnv(db))
  ]);
  assert.equal(db.state.row.status, "sent");
  assert.equal(telegramCalls.filter(x => x.method === "sendPhoto").length - before, 1,
    "concurrent duplicate callbacks must result in only one media send");
}

{
  const db = makeDb({
    idempotency_key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    status: "pending_approval",
    media_file_ids: '["telegram-file-private-chat-check"]',
    caption: "ارسال از چت گروهی نباید تأیید شود",
    admin_control_message_id: 902
  });
  const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: {
      id: "cb-admin-group-chat",
      from: { id: 7417918029 },
      message: { chat: { id: -1001234567890 }, message_id: 902 },
      data: "approve:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    }
  }, webhookHeaders), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "pending_approval", "admin callbacks in group chats must not approve jobs");
  assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends);
}

{
  const db = makeDb({
    idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    status: "pending_approval",
    media_file_ids: '["telegram-file-forged-control"]',
    caption: "نباید منتشر شود",
    admin_control_message_id: 900
  });
  const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: {
      id: "cb-wrong-control-message",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 901 },
      data: "approve:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    }
  }, webhookHeaders), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "pending_approval", "a callback from a different admin message must not approve the job");
  assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends, "a callback from a different admin message must never publish media");
}

{
  const db = makeDb({
    idempotency_key: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    status: "pending_approval",
    media_file_ids: '["telegram-file-rejected"]',
    caption: "این آگهی رد می‌شود",
    admin_control_message_id: 33
  });
  const before = telegramCalls.length;
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: {
      id: "cb-reject-controls",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 33 },
      data: "reject:ffffffff-ffff-4fff-8fff-ffffffffffff"
    }
  }, webhookHeaders), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "rejected");
  const calls = telegramCalls.slice(before);
  assert.equal(calls.some(x => x.method === "editMessageReplyMarkup" && x.params.message_id === "33"), true,
    "rejecting an item must remove its approval controls");
}

{
  const db = makeDb({
    idempotency_key: "12121212-1212-4121-8121-121212121212",
    status: "pending_approval",
    media_file_ids: '["telegram-file-failed"]',
    caption: "رد از سوی تلگرام",
    admin_control_message_id: 34
  });
  telegramFailureMode = { method: "sendPhoto", mode: "reject" };
  try {
    await worker.fetch(req("/telegram/webhook", {
      callback_query: {
        id: "cb-telegram-reject",
        from: { id: 7417918029 },
        message: { chat: { id: 7417918029 }, message_id: 34 },
        data: "approve:12121212-1212-4121-8121-121212121212"
      }
    }, webhookHeaders), makeEnv(db));
  } finally { telegramFailureMode = null; }
  assert.equal(db.state.row.status, "failed", "Telegram API rejection must be recorded as failed");
}

{
  const db = makeDb({
    idempotency_key: "13131313-1313-4131-8131-131313131313",
    status: "pending_approval",
    media_file_ids: '["telegram-file-timeout"]',
    caption: "نتیجه ارسال نامشخص",
    admin_control_message_id: 35
  });
  const update = {
    callback_query: {
      id: "cb-telegram-timeout",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 35 },
      data: "approve:13131313-1313-4131-8131-131313131313"
    }
  };
  telegramFailureMode = { method: "sendPhoto", mode: "timeout" };
  try {
    await worker.fetch(req("/telegram/webhook", update, webhookHeaders), makeEnv(db));
  } finally { telegramFailureMode = null; }
  assert.equal(db.state.row.status, "unknown", "network timeout must be recorded as unknown");
  const beforeRetry = telegramCalls.filter(x => x.method === "sendPhoto").length;
  await worker.fetch(req("/telegram/webhook", update, webhookHeaders), makeEnv(db));
  assert.equal(db.state.row.status, "unknown");
  assert.equal(telegramCalls.filter(x => x.method === "sendPhoto").length, beforeRetry,
    "unknown publication state must never be automatically retried");
}

{
  const db = makeDb({
    idempotency_key: "33333333-3333-4333-8333-333333333333",
    status: "pending_approval",
    media_file_ids: '["telegram-file-3"]',
    caption: "رد شده",
    admin_control_message_id: 32
  });
  const response = await worker.fetch(req("/telegram/webhook", {
    callback_query: {
      id: "cb-rejected",
      from: { id: 7417918029 },
      message: { chat: { id: 7417918029 }, message_id: 32 },
      data: "reject:33333333-3333-4333-8333-333333333333"
    }
  }, webhookHeaders), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal(db.state.row.status, "rejected");
}


{
  const db = makeDb({
    idempotency_key: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    status: "sent",
    message_id: 777,
    created_at: Math.floor(Date.now() / 1000),
    reviewed_at: Math.floor(Date.now() / 1000),
    sent_at: Math.floor(Date.now() / 1000)
  });
  const token = "status-session-token";
  const csrf = "status-csrf-token";
  const digest = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return btoa(String.fromCharCode(...bytes));
  };
  sessionStore.set("session:" + await digest(token), JSON.stringify({
    csrfHash: await digest(csrf), csrfToken: csrf,
    expiresAt: Date.now() + 60_000, authVersion: "1"
  }));
  const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-status/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", {
    method: "GET",
    headers: { Origin: "https://publisher.test", Cookie: "__Host-b2t_pub_session=" + token }
  }), makeEnv(db));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.status, "sent");
  assert.equal(data.message_id, 777);
  assert.equal(data.url, "https://t.me/forward2groups/777");
  assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends,
    "status lookup must never trigger Telegram publication");
}

{
  for (const [status, suffix] of [["publishing", "a"], ["preview_sending", "b"]]) {
    const id = "20202020-2020-4202-8202-20202020202" + suffix;
    const db = makeDb({
      idempotency_key: id,
      status,
      created_at: Math.floor(Date.now() / 1000) - 180,
      reviewed_at: Math.floor(Date.now() / 1000) - 180
    });
    const token = "stale-status-token-" + suffix;
    const headers = await seedSession(token, "stale-status-csrf-" + suffix);
    const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
    const response = await worker.fetch(new Request("https://publisher.test/api/publish-status/" + id, {
      method: "GET", headers: { Origin: "https://publisher.test", Cookie: headers.Cookie }
    }), makeEnv(db));
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.status, "unknown", "stale in-progress jobs must be marked unknown");
    assert.equal(data.manual_reconciliation_required, true);
    assert.equal(db.state.row.status, "unknown");
    assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends,
      "stale job reconciliation must never resend media");
  }
}

{
  const db = makeDb({
    idempotency_key: "25252525-2525-4525-8525-252525252525",
    status: "preview_sending",
    created_at: Math.floor(Date.now() / 1000) - 180,
    reviewed_at: Math.floor(Date.now() / 1000) - 180
  });
  db.state.loseNextStaleUpdate = true;
  const headers = await seedSession("stale-race-token", "stale-race-csrf");
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-status/25252525-2525-4525-8525-252525252525", {
    method: "GET", headers: { Origin: "https://publisher.test", Cookie: headers.Cookie }
  }), makeEnv(db));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.status, "pending_approval",
    "status lookup must reread the row when its stale-state update loses a race");
  assert.equal(db.state.row.status, "pending_approval");
}

{
  const db = makeDb();
  const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: { Origin: "https://publisher.test", "content-type": "application/json" },
    body: JSON.stringify({ caption: "بدون نشست نباید پذیرفته شود" })
  }), makeEnv(db));
  assert.equal(response.status, 401, "preview without a session must be rejected");
  assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends);
}

{
  const db = makeDb();
  const token = "invalid-csrf-session-token";
  const digest = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return btoa(String.fromCharCode(...bytes));
  };
  sessionStore.set("session:" + await digest(token), JSON.stringify({
    csrfHash: await digest("expected-csrf"), csrfToken: "expected-csrf",
    expiresAt: Date.now() + 60_000, authVersion: "1"
  }));
  const form = new FormData();
  form.set("caption", "نباید ارسال شود");
  form.set("idempotencyKey", "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const beforeSends = telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: { Origin: "https://publisher.test", Cookie: "__Host-b2t_pub_session=" + token, "X-CSRF-Token": "wrong-csrf" },
    body: form
  }), makeEnv(db));
  assert.equal(response.status, 403, "invalid CSRF token must be rejected");
  assert.equal(telegramCalls.filter(x => ["sendPhoto", "sendMediaGroup"].includes(x.method)).length, beforeSends);
}

{
  const db = makeDb();
  const env = makeEnv(db);
  const login = await worker.fetch(req("/api/login", { password: "anything" }, { Origin: "https://evil.test" }), env);
  assert.equal(login.status, 403, "cross-origin login must be rejected");
  const logout = await worker.fetch(new Request("https://publisher.test/api/logout", {
    method: "POST", headers: { Origin: "https://evil.test" }
  }), env);
  assert.equal(logout.status, 403, "cross-origin logout must be rejected");
}

{
  const db = makeDb();
  const token = "expired-session-token";
  const digest = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return btoa(String.fromCharCode(...bytes));
  };
  const key = "session:" + await digest(token);
  sessionStore.set(key, JSON.stringify({
    csrfHash: await digest("expired-csrf"), csrfToken: "expired-csrf",
    expiresAt: Date.now() - 1, authVersion: "1"
  }));
  const response = await worker.fetch(new Request("https://publisher.test/api/session", {
    method: "GET", headers: { Origin: "https://publisher.test", Cookie: "__Host-b2t_pub_session=" + token }
  }), makeEnv(db));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).authenticated, false, "expired sessions must not authenticate");
  assert.equal(sessionStore.has(key), false, "expired sessions must be removed from KV");
}

{
  const db = makeDb();
  const response = await worker.fetch(req("/api/login", { password: "anything" }, { Origin: "https://publisher.test" }), makeEnv(db));
  assert.equal(response.status, 401, "missing password salt must fail closed");
  assert.equal((await response.json()).error, "invalid_credentials");
}

{
  const counters = new Map();
  const db = {
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (!sql.includes("auth_rate_limits")) return null;
          const key = values[0] || "global";
          const count = (counters.get(key) || 0) + 1;
          counters.set(key, count);
          return { hit_count: count };
        }
      };
      return statement;
    }
  };
  const env = { ...makeEnv(db), ADMIN_PASSWORD_SALT: undefined, ADMIN_PASSWORD_HASH: undefined };
  for (let i = 0; i < 8; i++) {
    const response = await worker.fetch(req("/api/login", { password: "x" }, {
      Origin: "https://publisher.test", "CF-Connecting-IP": "198.51.100.77"
    }), env);
    assert.equal(response.status, 401, "first eight attempts should reach credential verification");
  }
  const limited = await worker.fetch(req("/api/login", { password: "x" }, {
    Origin: "https://publisher.test", "CF-Connecting-IP": "198.51.100.77"
  }), env);
  assert.equal(limited.status, 429, "ninth attempt from the same IP must be rate limited");
  assert.equal((await limited.json()).error, "try_later");
}

{
  const counters = new Map();
  const db = {
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (!sql.includes("auth_rate_limits")) return null;
          const key = values[0] || "global";
          const count = (counters.get(key) || 0) + 1;
          counters.set(key, count);
          return { hit_count: count };
        }
      };
      return statement;
    }
  };
  const env = { ...makeEnv(db), ADMIN_PASSWORD_SALT: undefined, ADMIN_PASSWORD_HASH: undefined };
  for (let i = 1; i <= 60; i++) {
    const response = await worker.fetch(req("/api/login", { password: "x" }, {
      Origin: "https://publisher.test", "CF-Connecting-IP": "203.0.113." + i
    }), env);
    assert.equal(response.status, 401, "first sixty global attempts should reach credential verification");
  }
  const limited = await worker.fetch(req("/api/login", { password: "x" }, {
    Origin: "https://publisher.test", "CF-Connecting-IP": "203.0.113.61"
  }), env);
  assert.equal(limited.status, 429, "sixty-first global login attempt must be rate limited");
}

{
  const db = makeDb();
  const salt = btoa("publisher-test-salt-32-bytes-long");
  const env = { ...makeEnv(db), ALLOWED_ORIGIN: "https://publisher.test", ADMIN_PASSWORD_SALT: salt,
    ADMIN_PASSWORD_HASH: await passwordHash("correct-test-password", salt) };
  const wrong = await worker.fetch(req("/api/login", { password: "wrong-test-password" }, { Origin: "https://publisher.test" }), env);
  assert.equal(wrong.status, 401, "wrong passwords must return an authentication failure");
  const wrongData = await wrong.json();
  assert.equal(wrongData.error, "invalid_credentials", "wrong password errors must be generic");
  assert.equal(JSON.stringify(wrongData).includes("wrong-test-password"), false, "authentication errors must not echo password material");

  const correct = await worker.fetch(req("/api/login", { password: "correct-test-password" }, { Origin: "https://publisher.test" }), env);
  assert.equal(correct.status, 200, "correct password should create a session");
  const loginData = await correct.json();
  assert.equal(loginData.success, true);
  assert.equal(typeof loginData.csrfToken, "string");
  assert.equal(loginData.csrfToken.length > 20, true);
  const setCookie = correct.headers.get("set-cookie") || "";
  assert.match(setCookie, /__Host-b2t_pub_session=/);
  assert.match(setCookie, /; Path=\//);
  assert.match(setCookie, /; Secure/);
  assert.match(setCookie, /; HttpOnly/);
  assert.match(setCookie, /; SameSite=Strict/);
  const token = decodeURIComponent(setCookie.match(/__Host-b2t_pub_session=([^;]+)/)[1]);
  const cookieHeader = "__Host-b2t_pub_session=" + encodeURIComponent(token);

  const session = await worker.fetch(new Request("https://publisher.test/api/session", {
    headers: { Origin: "https://publisher.test", Cookie: cookieHeader }
  }), env);
  assert.equal(session.status, 200);
  assert.equal((await session.json()).authenticated, true);

  const logout = await worker.fetch(new Request("https://publisher.test/api/logout", {
    method: "POST", headers: { Origin: "https://publisher.test", Cookie: cookieHeader }
  }), env);
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie") || "", /Max-Age=0/);

  const afterLogout = await worker.fetch(new Request("https://publisher.test/api/session", {
    headers: { Origin: "https://publisher.test", Cookie: cookieHeader }
  }), env);
  assert.equal((await afterLogout.json()).authenticated, false, "logout must revoke the KV session");
}

{
  const db = makeDb();
  const token = "auth-version-rotation-token";
  const key = "session:" + await sha256ForTest(token);
  sessionStore.set(key, JSON.stringify({
    csrfHash: await sha256ForTest("rotation-csrf"), csrfToken: "rotation-csrf",
    expiresAt: Date.now() + 60_000, authVersion: "1"
  }));
  const env = { ...makeEnv(db), AUTH_VERSION: "2" };
  const response = await worker.fetch(new Request("https://publisher.test/api/session", {
    headers: { Origin: "https://publisher.test", Cookie: "__Host-b2t_pub_session=" + token }
  }), env);
  assert.equal((await response.json()).authenticated, false, "rotating AUTH_VERSION must invalidate old sessions");
  assert.equal(sessionStore.has(key), false, "rotated sessions must be deleted from KV");
}

{
  const db = makeDb();
  const headers = await seedSession("missing-idempotency-session", "missing-idempotency-csrf");
  const form = new FormData();
  form.set("caption", "شناسه تکرار وجود ندارد");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 400, "missing idempotency keys must be rejected");
  assert.equal((await response.json()).error, "invalid_payload");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const token = "invalid-image-session";
  const headers = await seedSession(token, "invalid-image-csrf");
  const form = new FormData();
  form.set("caption", "تصویر نامعتبر");
  form.set("idempotencyKey", "15151515-1515-4151-8151-151515151515");
  form.set("photo", new File(["not an image"], "main.png", { type: "image/png" }));
  const before = telegramCalls.length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 415, "image bytes must be validated rather than trusting MIME and filename");
  assert.equal((await response.json()).error, "invalid_image");
  assert.equal(db.state.row, null);
  assert.equal(telegramCalls.length, before);
}

{
  const db = makeDb();
  const headers = await seedSession("invalid-price-image-session", "invalid-price-image-csrf");
  const form = new FormData();
  form.set("caption", "برش قیمت نامعتبر");
  form.set("idempotencyKey", "21212121-2121-4121-8121-212121212121");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  form.set("pricePhoto", new File(["not an image"], "price.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error, "invalid_price_image");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const headers = await seedSession("preview-reject-session", "preview-reject-csrf");
  const form = new FormData();
  form.set("caption", "پیش‌نمایش ردشده توسط تلگرام");
  form.set("idempotencyKey", "22222222-2222-4222-8222-222222222223");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  telegramFailureMode = { method: "sendPhoto", mode: "reject" };
  let response;
  try {
    response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
      method: "POST", headers, body: form
    }), makeEnv(db));
  } finally { telegramFailureMode = null; }
  assert.equal(response.status, 502);
  assert.equal((await response.json()).status, "failed");
  assert.equal(db.state.row.status, "failed", "Telegram rejection while creating preview must be recorded as failed");
}

{
  const db = makeDb();
  const headers = await seedSession("preview-timeout-session", "preview-timeout-csrf");
  const form = new FormData();
  form.set("caption", "نتیجه ارسال پیش‌نمایش نامشخص");
  form.set("idempotencyKey", "23232323-2323-4232-8232-232323232323");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  telegramFailureMode = { method: "sendPhoto", mode: "timeout" };
  let response;
  try {
    response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
      method: "POST", headers, body: form
    }), makeEnv(db));
  } finally { telegramFailureMode = null; }
  assert.equal(response.status, 202);
  assert.equal((await response.json()).status, "unknown");
  assert.equal(db.state.row.status, "unknown", "preview timeout must be recorded as unknown");
}

{
  const db = makeDb();
  const headers = await seedSession("preview-race-session", "preview-race-csrf");
  const form = new FormData();
  form.set("caption", "پیش‌نمایش که هم‌زمان منقضی شده است");
  form.set("idempotencyKey", "24242424-2424-4424-8424-242424242424");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  telegramFailureMode = {
    method: "sendPhoto",
    afterSuccess: () => { db.state.row.status = "unknown"; }
  };
  let response;
  try {
    response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
      method: "POST", headers, body: form
    }), makeEnv(db));
  } finally { telegramFailureMode = null; }
  const data = await response.json();
  assert.equal(response.status, 202);
  assert.equal(data.status, "unknown", "a preview whose state changed during delivery must remain unknown");
  assert.equal(db.state.row.status, "unknown");
  assert.deepEqual(telegramCalls.slice(-1).map(call => call.method), ["sendPhoto"],
    "approval controls must not be sent when the preview cannot enter pending_approval");
}

{
  const db = makeDb();
  const headers = await seedSession("long-caption-session", "long-caption-csrf");
  const form = new FormData();
  form.set("caption", "x".repeat(1025));
  form.set("idempotencyKey", "19191919-1919-4191-8191-191919191919");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 400, "captions above 1024 characters must be rejected");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const headers = await seedSession("invalid-caption-session", "invalid-caption-csrf");
  const form = new FormData();
  form.set("caption", "   ");
  form.set("idempotencyKey", "16161616-1616-4161-8161-161616161616");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 400, "empty captions must be rejected");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const headers = await seedSession("oversize-main-session", "oversize-main-csrf");
  const bytes = new Uint8Array(9 * 1024 * 1024 + 1);
  bytes.set([137,80,78,71,13,10,26,10,0]);
  const form = new FormData();
  form.set("caption", "فایل بیش از حد بزرگ");
  form.set("idempotencyKey", "17171717-1717-4171-8171-171717171717");
  form.set("photo", new File([bytes], "main.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 413, "main images above 9 MiB must be rejected");
  assert.equal((await response.json()).error, "photo_too_large");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const headers = await seedSession("oversize-price-session", "oversize-price-csrf");
  const bytes = new Uint8Array(9 * 1024 * 1024 + 1);
  bytes.set([137,80,78,71,13,10,26,10,0]);
  const form = new FormData();
  form.set("caption", "برش قیمت بیش از حد بزرگ");
  form.set("idempotencyKey", "18181818-1818-4181-8181-181818181818");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  form.set("pricePhoto", new File([bytes], "price.png", { type: "image/png" }));
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST", headers, body: form
  }), makeEnv(db));
  assert.equal(response.status, 413, "price crops above 9 MiB must be rejected");
  assert.equal((await response.json()).error, "photo_too_large");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const headers = await seedSession("stream-limit-session", "stream-limit-csrf");
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(10 * 1024 * 1024 + 1));
    },
    cancel() { cancelled = true; }
  });
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: { ...headers, "Content-Type": "multipart/form-data; boundary=not-parsed" },
    body: stream,
    duplex: "half"
  }), makeEnv(db));
  assert.equal(response.status, 413, "streamed request bodies above 10 MiB must be rejected");
  assert.equal((await response.json()).error, "too_large");
  assert.equal(cancelled, true, "oversized streams must be cancelled before multipart parsing");
  assert.equal(db.state.row, null);
}

{
  const db = makeDb();
  const token = "test-session-token";
  const csrf = "test-csrf-token";
  const digest = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return btoa(String.fromCharCode(...bytes));
  };
  sessionStore.set("session:" + await digest(token), JSON.stringify({
    csrfHash: await digest(csrf),
    csrfToken: csrf,
    expiresAt: Date.now() + 60_000,
    authVersion: "1"
  }));
  const form = new FormData();
  form.set("caption", "کپشن آزمایشی");
  form.set("idempotencyKey", "44444444-4444-4444-8444-444444444444");
  form.set("destination", "@attacker_channel");
  form.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const before = telegramCalls.length;
  const previewRequest = new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: {
      Origin: "https://publisher.test",
      Cookie: "__Host-b2t_pub_session=" + token,
      "X-CSRF-Token": csrf
    },
    body: form
  });
  assert.equal(previewRequest.headers.has("content-length"), false,
    "the successful multipart preview should exercise the missing Content-Length path");
  const response = await worker.fetch(previewRequest, makeEnv(db));
  const data = await response.json();
  assert.equal(response.status, 202, "valid same-origin preview should be accepted");
  assert.equal(data.status, "pending_approval");
  assert.equal(db.state.row.status, "pending_approval");
  assert.equal(db.state.row.media_file_ids, '["preview-file-id"]');
  assert.equal(db.state.row.admin_control_message_id, 502);
  const calls = telegramCalls.slice(before);
  assert.deepEqual(calls.map(x => x.method), ["sendPhoto", "sendMessage"]);
  assert.equal(calls[0].params.formData, true);
  assert.equal(calls[0].params.chat_id, "7417918029", "admin previews must go only to the configured admin");
  assert.equal(db.state.row.destination, undefined, "browser-supplied destination fields must not be persisted");

  const duplicateForm = new FormData();
  duplicateForm.set("caption", "کپشن تکراری");
  duplicateForm.set("idempotencyKey", "44444444-4444-4444-8444-444444444444");
  duplicateForm.set("photo", new File([new Uint8Array([137,80,78,71,13,10,26,10,0])], "main.png", { type: "image/png" }));
  const beforeDuplicate = telegramCalls.length;
  const duplicate = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: {
      Origin: "https://publisher.test",
      Cookie: "__Host-b2t_pub_session=" + token,
      "X-CSRF-Token": csrf
    },
    body: duplicateForm
  }), makeEnv(db));
  assert.equal(duplicate.status, 409, "duplicate idempotency keys must not create another preview");
  assert.equal(telegramCalls.length, beforeDuplicate, "duplicate idempotency keys must not send another admin preview");
}

{
  const db = makeDb();
  const token = "price-crop-session-token";
  const csrf = "price-crop-csrf-token";
  const digest = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return btoa(String.fromCharCode(...bytes));
  };
  sessionStore.set("session:" + await digest(token), JSON.stringify({
    csrfHash: await digest(csrf), csrfToken: csrf,
    expiresAt: Date.now() + 60_000, authVersion: "1"
  }));
  const png = new Uint8Array([137,80,78,71,13,10,26,10,0]);
  const form = new FormData();
  form.set("caption", "پیش‌نمایش همراه تصویر برش قیمت");
  form.set("idempotencyKey", "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
  form.set("photo", new File([png], "main.png", { type: "image/png" }));
  form.set("pricePhoto", new File([png], "price.png", { type: "image/png" }));
  const before = telegramCalls.length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: {
      Origin: "https://publisher.test",
      Cookie: "__Host-b2t_pub_session=" + token,
      "X-CSRF-Token": csrf
    },
    body: form
  }), makeEnv(db));
  assert.equal(response.status, 202);
  assert.equal(db.state.row.media_file_ids, '["preview-main-file-id","preview-price-file-id"]');
  assert.deepEqual(telegramCalls.slice(before).map(x => x.method), ["sendMediaGroup", "sendMessage"],
    "main image and price crop must be delivered together to the admin before approval controls");
}

{
  const db = makeDb();
  const env = makeEnv(db);
  const before = assetRequests.length;
  const root = await worker.fetch(new Request("https://publisher.test/"), env);
  assert.equal(root.status, 200, "root page should be served from static assets");
  assert.equal(await root.text(), "static:/");
  const builder = await worker.fetch(new Request("https://publisher.test/post-builder.html"), env);
  assert.equal(builder.status, 200, "post-builder page should be served from static assets");
  assert.equal(await builder.text(), "static:/post-builder.html");
  assert.deepEqual(assetRequests.slice(before), ["/", "/post-builder.html"]);
}

{
  const db = makeDb();
  const response = await worker.fetch(new Request("https://publisher.test/api/session", {
    method: "GET", headers: { Origin: "https://evil.test" }
  }), makeEnv(db));
  assert.equal(response.status, 403, "cross-origin session reads must be rejected");
}

{
  const db = makeDb();
  const before = telegramCalls.length;
  const response = await worker.fetch(new Request("https://publisher.test/api/publish-preview", {
    method: "POST",
    headers: { Origin: "https://evil.test", "content-type": "application/json" },
    body: JSON.stringify({ caption: "must not pass" })
  }), makeEnv(db));
  assert.equal(response.status, 403, "cross-origin preview submissions must be rejected");
  assert.equal(telegramCalls.length, before, "cross-origin requests must never call Telegram");
}

assert.equal(["console.log(", "console.info(", "console.warn(", "console.error("].some(fragment => source.includes(fragment)), false,
  "the Worker must not log request data, credentials or Telegram secrets");

console.log("Telegram publisher approval-flow and same-origin routing tests passed.");
