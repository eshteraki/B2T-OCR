const SESSION_TTL = 8 * 60 * 60;
const MAX_BODY = 10 * 1024 * 1024;
const MAX_PHOTO = 9 * 1024 * 1024;
const MAX_CAPTION = 1024;
const COOKIE = "__Host-b2t_pub_session";
const ADMIN_ID = "7417918029";
const TEST_CHAT_ID = "@forward2groups";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const corsHeaders = origin => origin ? ({ "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "vary": "Origin" }) : {};
const allowedOrigin = request => { const origin = request.headers.get("Origin"); return !origin || origin === new URL(request.url).origin; };
function cookieValue(request) {
  const item = (request.headers.get("Cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!item) return "";
  try { return decodeURIComponent(item.slice(COOKIE.length + 1)); } catch { return ""; }
}
function b64(bytes) {
  let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(s) {
  const raw = atob(s); return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function sha256(value) {
  return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function verifyPassword(password, env) {
  if (!env.ADMIN_PASSWORD_SALT || !env.ADMIN_PASSWORD_HASH) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromB64(env.ADMIN_PASSWORD_SALT), iterations: 600000, hash: "SHA-256" }, key, 256);
  const a = new Uint8Array(bits), b = fromB64(env.ADMIN_PASSWORD_HASH);
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function getSession(request, env) {
  const token = cookieValue(request); if (!token) return null;
  const key = "session:" + await sha256(token);
  const raw = await env.AUTH_KV.get(key); if (!raw) return null;
  const session = JSON.parse(raw);
  if (session.expiresAt <= Date.now() || session.authVersion !== (env.AUTH_VERSION || "1")) {
    await env.AUTH_KV.delete(key); return null;
  }
  return { ...session, key, token };
}
const cookie = (token, maxAge) => `${COOKIE}=${encodeURIComponent(token)}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
async function rateLimit(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipKey = "ip:" + await sha256(ip);
  const ipRow = await env.PUBLISH_DB.prepare(`
    INSERT INTO auth_rate_limits (key, window_started, hit_count) VALUES (?, unixepoch(), 1)
    ON CONFLICT(key) DO UPDATE SET
      hit_count = CASE WHEN window_started <= unixepoch() - 900 THEN 1 ELSE hit_count + 1 END,
      window_started = CASE WHEN window_started <= unixepoch() - 900 THEN unixepoch() ELSE window_started END
    RETURNING hit_count
  `).bind(ipKey).first();
  const globalRow = await env.PUBLISH_DB.prepare(`
    INSERT INTO auth_rate_limits (key, window_started, hit_count) VALUES ('global', unixepoch(), 1)
    ON CONFLICT(key) DO UPDATE SET
      hit_count = CASE WHEN window_started <= unixepoch() - 60 THEN 1 ELSE hit_count + 1 END,
      window_started = CASE WHEN window_started <= unixepoch() - 60 THEN unixepoch() ELSE window_started END
    RETURNING hit_count
  `).first();
  return Number(ipRow?.hit_count || 0) <= 8 && Number(globalRow?.hit_count || 0) <= 60;
}
async function readBodyLimited(stream, limit) {
  if (!stream) throw new Error("missing_body");
  const reader = stream.getReader(), chunks = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > limit) { try { await reader.cancel(); } catch {} const e = new Error("body_too_large"); e.code = "body_too_large"; throw e; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}
function imageMime(buffer) {
  const b = new Uint8Array(buffer);
  if (b.length > 8 && [137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)) return "image/png";
  if (b.length > 3 && b[0]===255 && b[1]===216 && b[2]===255) return "image/jpeg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0,4))==="RIFF" && String.fromCharCode(...b.slice(8,12))==="WEBP") return "image/webp";
  return null;
}
async function telegram(env, method, body, timeout = 25000) {
  let requestBody = body;
  if (body && !(body instanceof FormData) && !(body instanceof URLSearchParams)) {
    requestBody = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      requestBody.set(key, typeof value === "string" ? value : String(value));
    }
  }
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST", body: requestBody, signal: AbortSignal.timeout(timeout)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    const error = new Error("telegram_rejected");
    error.telegramDescription = typeof data.description === "string" ? data.description.slice(0, 180) : "";
    throw error;
  }
  return data.result;
}
async function sendAdminPreview(env, caption, photo, pricePhoto) {
  let messages;
  if (pricePhoto) {
    const form = new FormData();
    form.set("chat_id", ADMIN_ID);
    form.set("media", JSON.stringify([
      { type: "photo", media: "attach://main_photo", caption },
      { type: "photo", media: "attach://price_photo" }
    ]));
    form.set("main_photo", new File([photo.bytes], "main", { type: photo.mime }));
    form.set("price_photo", new File([pricePhoto.bytes], "price", { type: pricePhoto.mime }));
    messages = await telegram(env, "sendMediaGroup", form);
  } else {
    const form = new FormData();
    form.set("chat_id", ADMIN_ID);
    form.set("caption", caption);
    form.set("photo", new File([photo.bytes], "main", { type: photo.mime }));
    messages = [await telegram(env, "sendPhoto", form)];
  }
  const media = messages.map(message => {
    const photos = message.photo || [];
    const best = photos[photos.length - 1];
    if (!best?.file_id) throw new Error("telegram_preview_missing_file_id");
    return best.file_id;
  });
  const firstMessageId = messages[0]?.message_id;
  if (!firstMessageId || media.length < 1) throw new Error("telegram_preview_incomplete");
  return { media, firstMessageId };
}
async function finishAdminPreview(env, id, firstMessageId) {
  const text = "پیش‌نمایش آگهی آماده بررسی است.\nگروه آزمایشی: @forward2groups\n\nفقط در صورت تأیید شما منتشر می‌شود.";
  const replyMarkup = { inline_keyboard: [[
    { text: "تأیید و انتشار در گروه آزمایشی", callback_data: "approve:" + id },
    { text: "رد آگهی", callback_data: "reject:" + id }
  ]] };
  const msg = await telegram(env, "sendMessage", {
    chat_id: ADMIN_ID, text, reply_to_message_id: firstMessageId, reply_markup: JSON.stringify(replyMarkup)
  });
  return msg.message_id;
}
async function answerCallback(env, callbackId, text) {
  try { await telegram(env, "answerCallbackQuery", { callback_query_id: callbackId, text, show_alert: false }, 10000); } catch {}
}
async function removeAdminButtons(env, chatId, messageId) {
  try { await telegram(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: JSON.stringify({ inline_keyboard: [] }) }, 10000); } catch {}
}
async function handleTelegramUpdate(request, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
    return json({ success: false, error: "unauthorized_webhook" }, 403);
  }
  let update; try { update = await request.json(); } catch { return json({ success: false }, 400); }
  const q = update.callback_query;
  if (!q) return json({ success: true });
  const match = /^(approve|reject):([0-9a-f-]{36})$/i.exec(q.data || "");
  const senderId = String(q.from?.id || "");
  const chatId = String(q.message?.chat?.id || "");
  const adminMessageId = q.message?.message_id;
  if (senderId !== ADMIN_ID || chatId !== ADMIN_ID || !match || !Number.isInteger(adminMessageId)) {
    await answerCallback(env, q.id, "این درخواست مجاز نیست.");
    return json({ success: true });
  }
  const [, rawAction, id] = match;
  const action = rawAction.toLowerCase();
  const row = await env.PUBLISH_DB.prepare("SELECT status,media_file_ids,caption,admin_control_message_id FROM publish_jobs WHERE idempotency_key=?").bind(id).first();
  if (!row || row.status !== "pending_approval") {
    await answerCallback(env, q.id, "این پیش‌نویس قبلاً بررسی شده یا منقضی شده است.");
    await removeAdminButtons(env, chatId, adminMessageId);
    return json({ success: true });
  }
  if (Number(row.admin_control_message_id) !== adminMessageId) {
    await answerCallback(env, q.id, "این دکمه تأیید معتبر نیست.");
    return json({ success: true });
  }
  if (action === "reject") {
    const changed = await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='rejected',reviewed_at=unixepoch() WHERE idempotency_key=? AND status='pending_approval'").bind(id).run();
    await answerCallback(env, q.id, changed.meta?.changes ? "آگهی رد شد." : "این آگهی قبلاً بررسی شده است.");
    await removeAdminButtons(env, chatId, adminMessageId);
    return json({ success: true });
  }
  const claim = await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='publishing',reviewed_at=unixepoch() WHERE idempotency_key=? AND status='pending_approval'").bind(id).run();
  if (!claim.meta?.changes) {
    await answerCallback(env, q.id, "این آگهی قبلاً در حال بررسی یا منتشر شده است.");
    await removeAdminButtons(env, chatId, adminMessageId);
    return json({ success: true });
  }
  await answerCallback(env, q.id, "تأیید شد؛ در حال ارسال به گروه آزمایشی…");
  await removeAdminButtons(env, chatId, adminMessageId);
  try {
    const ids = JSON.parse(row.media_file_ids);
    let sent;
    if (ids.length > 1) {
      const media = ids.map((fileId, index) => ({
        type: "photo", media: fileId, ...(index === 0 ? { caption: row.caption } : {})
      }));
      sent = await telegram(env, "sendMediaGroup", { chat_id: TEST_CHAT_ID, media: JSON.stringify(media) });
    } else {
      sent = [await telegram(env, "sendPhoto", { chat_id: TEST_CHAT_ID, photo: ids[0], caption: row.caption })];
    }
    const messageId = sent[0]?.message_id;
    if (!messageId) throw new Error("telegram_publish_missing_message_id");
    await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='sent',message_id=?,sent_at=unixepoch() WHERE idempotency_key=? AND status='publishing'").bind(messageId, id).run();
  } catch (error) {
    const status = error.message === "telegram_rejected" ? "failed" : "unknown";
    await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status=? WHERE idempotency_key=? AND status='publishing'").bind(status, id).run();
  }
  return json({ success: true });
}
async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/telegram/webhook" && request.method === "POST") return handleTelegramUpdate(request, env);
  if (!env.AUTH_KV || !env.PUBLISH_DB) return json({ success:false, error:"service_not_configured" }, 503);
  if (request.method === "OPTIONS") {
    if (!allowedOrigin(request)) return json({success:false},403);
    return new Response(null,{status:204,headers:{...corsHeaders(env.ALLOWED_ORIGIN),"access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type,x-csrf-token","access-control-max-age":"600"}});
  }
  if (url.pathname === "/health" && request.method === "GET") return json({success:true,service:"B2T Telegram Publisher",configured:!!(env.ADMIN_PASSWORD_SALT && env.ADMIN_PASSWORD_HASH && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET && env.ALLOWED_ORIGIN && env.AUTH_KV && env.PUBLISH_DB)});
  if (url.pathname === "/api/login" && request.method === "POST") {
    if (!allowedOrigin(request, env)) return json({success:false,error:"forbidden"},403);
    if (!await rateLimit(request, env)) return json({success:false,error:"try_later"},429);
    let body; try { body=await request.json(); } catch { return json({success:false,error:"invalid_request"},400); }
    if (typeof body.password !== "string" || body.password.length < 1 || body.password.length > 256 || !await verifyPassword(body.password, env)) return json({success:false,error:"invalid_credentials"},401,corsHeaders(env.ALLOWED_ORIGIN));
    const token=b64(crypto.getRandomValues(new Uint8Array(32))).replace(/=+$/g,"");
    const csrf=b64(crypto.getRandomValues(new Uint8Array(32))).replace(/=+$/g,"");
    const key="session:"+await sha256(token);
    await env.AUTH_KV.put(key,JSON.stringify({csrfHash:await sha256(csrf),csrfToken:csrf,expiresAt:Date.now()+SESSION_TTL*1000,authVersion:env.AUTH_VERSION||"1"}),{expirationTtl:SESSION_TTL});
    return json({success:true,csrfToken:csrf,expiresIn:SESSION_TTL},200,{...corsHeaders(env.ALLOWED_ORIGIN),"set-cookie":cookie(token,SESSION_TTL)});
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    if (!allowedOrigin(request,env)) return json({success:false,error:"forbidden"},403);
    const s=await getSession(request,env); if(s) await env.AUTH_KV.delete(s.key);
    return json({success:true},200,{...corsHeaders(env.ALLOWED_ORIGIN),"set-cookie":cookie("",0)});
  }
  if (url.pathname === "/api/session" && request.method === "GET") {
    if (!allowedOrigin(request,env)) return json({success:false,error:"forbidden"},403);
    const s=await getSession(request,env);
    return json({authenticated:!!s,expiresAt:s?.expiresAt||null,csrfToken:s?.csrfToken||null},200,corsHeaders(env.ALLOWED_ORIGIN));
  }
  if (url.pathname.startsWith("/api/publish-status/") && request.method === "GET") {
    if (!allowedOrigin(request,env)) return json({success:false,error:"forbidden"},403,corsHeaders(env.ALLOWED_ORIGIN));
    const s=await getSession(request,env); if(!s) return json({success:false,error:"unauthorized"},401,corsHeaders(env.ALLOWED_ORIGIN));
    const id=url.pathname.slice("/api/publish-status/".length);
    if(!/^[0-9a-f-]{36}$/i.test(id)) return json({success:false,error:"invalid_id"},400,corsHeaders(env.ALLOWED_ORIGIN));
    const row=await env.PUBLISH_DB.prepare("SELECT status,message_id,created_at,reviewed_at,sent_at FROM publish_jobs WHERE idempotency_key=?").bind(id).first();
    if(!row) return json({success:false,status:"not_found"},404,corsHeaders(env.ALLOWED_ORIGIN));
    let status=row.status;
    if(["preview_sending","publishing"].includes(status) && Number(row.reviewed_at||row.created_at)<=Math.floor(Date.now()/1000)-90) {
      const reconciled = await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='unknown' WHERE idempotency_key=? AND status=?").bind(id,status).run();
      if (reconciled.meta?.changes) {
        status="unknown";
      } else {
        const latest = await env.PUBLISH_DB.prepare("SELECT status,message_id,created_at,reviewed_at,sent_at FROM publish_jobs WHERE idempotency_key=?").bind(id).first();
        status=latest?.status || status;
      }
    }
    return json({success:true,status,message_id:row.message_id||null,url:row.message_id?"https://t.me/forward2groups/"+row.message_id:null,created_at:row.created_at,sent_at:row.sent_at||null,manual_reconciliation_required:status==="unknown"},200,corsHeaders(env.ALLOWED_ORIGIN));
  }
  if (url.pathname === "/api/publish" && request.method === "POST") {
    return json({success:false,error:"direct_publish_disabled",message:"Use /api/publish-preview; a manager must approve before publication."},410,corsHeaders(env.ALLOWED_ORIGIN));
  }
  if (url.pathname === "/api/publish-preview" && request.method === "POST") {
    if (!allowedOrigin(request,env)) return json({success:false,error:"forbidden"},403,corsHeaders(env.ALLOWED_ORIGIN));
    const s=await getSession(request,env);
    if(!s) return json({success:false,error:"unauthorized"},401,corsHeaders(env.ALLOWED_ORIGIN));
    const csrf=request.headers.get("X-CSRF-Token")||"";
    if(!csrf || await sha256(csrf)!==s.csrfHash) return json({success:false,error:"csrf_failed"},403,corsHeaders(env.ALLOWED_ORIGIN));
    if(!env.TELEGRAM_BOT_TOKEN || !env.ADMIN_PASSWORD_HASH) return json({success:false,error:"publisher_not_configured"},503,corsHeaders(env.ALLOWED_ORIGIN));
    const rawLength=request.headers.get("Content-Length");
    if(rawLength && !/^\d+$/.test(rawLength)) return json({success:false,error:"invalid_content_length"},400,corsHeaders(env.ALLOWED_ORIGIN));
    if(rawLength && (!Number.isSafeInteger(Number(rawLength)) || Number(rawLength)>MAX_BODY)) return json({success:false,error:"too_large"},413,corsHeaders(env.ALLOWED_ORIGIN));
    let bounded;
    try { bounded=await readBodyLimited(request.body,MAX_BODY); }
    catch(e) { return json({success:false,error:e?.code==="body_too_large"?"too_large":"invalid_body"},e?.code==="body_too_large"?413:400,corsHeaders(env.ALLOWED_ORIGIN)); }
    let form;
    try { form=await new Request(request.url,{method:"POST",headers:request.headers,body:bounded}).formData(); }
    catch { return json({success:false,error:"invalid_multipart"},400,corsHeaders(env.ALLOWED_ORIGIN)); }
    const caption=form.get("caption"), id=form.get("idempotencyKey"), main=form.get("photo"), price=form.get("pricePhoto");
    if(typeof caption!=="string" || !caption.trim() || caption.length>MAX_CAPTION || typeof id!=="string" || !/^[0-9a-f-]{36}$/i.test(id) || !(main instanceof File)) return json({success:false,error:"invalid_payload"},400,corsHeaders(env.ALLOWED_ORIGIN));
    if(main.size>MAX_PHOTO || (price instanceof File && price.size>MAX_PHOTO)) return json({success:false,error:"photo_too_large"},413,corsHeaders(env.ALLOWED_ORIGIN));
    const mainBytes=await main.arrayBuffer(), mainMime=imageMime(mainBytes);
    if(!mainMime) return json({success:false,error:"invalid_image"},415,corsHeaders(env.ALLOWED_ORIGIN));
    let priceData=null;
    if(price instanceof File && price.size) {
      const bytes=await price.arrayBuffer(), mime=imageMime(bytes);
      if(!mime) return json({success:false,error:"invalid_price_image"},415,corsHeaders(env.ALLOWED_ORIGIN));
      priceData={bytes,mime};
    }
    try {
      await env.PUBLISH_DB.prepare("INSERT INTO publish_jobs (idempotency_key,status,created_at,caption) VALUES (?,'preview_sending',unixepoch(),?)").bind(id,caption).run();
    } catch { return json({success:false,error:"duplicate_or_storage_error"},409,corsHeaders(env.ALLOWED_ORIGIN)); }
    try {
      const preview=await sendAdminPreview(env,caption,{bytes:mainBytes,mime:mainMime},priceData);
      const ready = await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='pending_approval',media_file_ids=?,admin_preview_message_id=? WHERE idempotency_key=? AND status='preview_sending'").bind(JSON.stringify(preview.media),preview.firstMessageId,id).run();
      if (!ready.meta?.changes) {
        return json({success:false,status:"unknown",error:"preview_state_changed",idempotencyKey:id,manual_reconciliation_required:true},202,corsHeaders(env.ALLOWED_ORIGIN));
      }
      const controlMessageId=await finishAdminPreview(env,id,preview.firstMessageId);
      const linked = await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET admin_control_message_id=? WHERE idempotency_key=? AND status='pending_approval'").bind(controlMessageId,id).run();
      if (!linked.meta?.changes) {
        await removeAdminButtons(env, ADMIN_ID, controlMessageId);
        return json({success:false,status:"unknown",error:"preview_control_link_failed",idempotencyKey:id,manual_reconciliation_required:true},202,corsHeaders(env.ALLOWED_ORIGIN));
      }
      return json({success:true,status:"pending_approval",idempotencyKey:id,message:"پیش‌نمایش برای مدیر ارسال شد؛ انتشار فقط پس از تأیید مدیر انجام می‌شود."},202,corsHeaders(env.ALLOWED_ORIGIN));
    } catch (error) {
      const status=error.message==="telegram_rejected"?"failed":"unknown";
      await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status=? WHERE idempotency_key=? AND status IN ('preview_sending','pending_approval')").bind(status,id).run();
      return json({success:false,status,error:status==="failed"?"preview_rejected":"preview_delivery_unknown",idempotencyKey:id},status==="failed"?502:202,corsHeaders(env.ALLOWED_ORIGIN));
    }
  }
  if (request.method === "GET" && env.ASSETS) return env.ASSETS.fetch(request);
  return json({success:false,error:"not_found"},404);
}
export default { fetch(request,env) { return handle(request,env).catch(()=>json({success:false,error:"internal_error"},500)); } };
