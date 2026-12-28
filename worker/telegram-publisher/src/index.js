const ADMIN_ID = "7417918029";
const DESTINATION = "@forward2groups";
const SESSION_TTL = 8 * 60 * 60;
const MAX_IMAGE_BYTES = 9_500_000;
const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "https://eshteraki.github.io",
    "access-control-allow-credentials": "true",
    "vary": "Origin",
    ...headers
  }});
}
function b64(bytes) {
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes); crypto.getRandomValues(a); return b64(a);
}
async function sha256(value) {
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
function safeEqual(a,b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let v = 0; for (let i=0;i<a.length;i++) v |= a.charCodeAt(i) ^ b.charCodeAt(i); return v === 0;
}
function cookieValue(request, name) {
  const raw = request.headers.get("cookie") || "";
  const part = raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return part ? part.slice(name.length+1) : "";
}
function cookieHeader(value, maxAge) {
  return "b2t_pub_session="+value+"; Path=/; Max-Age="+maxAge+"; HttpOnly; Secure; SameSite=None";
}
async function accessKeyMatches(accessKey, env) {
  if (typeof accessKey !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(accessKey)) return false;
  if (typeof env.OPERATOR_ACCESS_KEY_HASH !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(env.OPERATOR_ACCESS_KEY_HASH)) return false;
  return safeEqual(await sha256(accessKey), env.OPERATOR_ACCESS_KEY_HASH);
}
async function createSession(env) {
  const id = randomToken(32), csrf = randomToken(24);
  await env.SESSIONS.put("s:"+id, JSON.stringify({csrf, created:Date.now()}), {expirationTtl:SESSION_TTL});
  return {id,csrf};
}
async function getSession(request, env) {
  const id = cookieValue(request,"b2t_pub_session");
  if (!id || id.length > 128) return null;
  const raw = await env.SESSIONS.get("s:"+id);
  if (!raw) return null;
  try { return {id,...JSON.parse(raw)}; } catch { return null; }
}
async function requireSession(request, env, checkCsrf = false) {
  const session = await getSession(request,env);
  if (!session) return null;
  if (checkCsrf && !safeEqual(request.headers.get("x-csrf-token") || "", session.csrf)) return null;
  return session;
}
async function telegram(env, method, body) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("telegram_not_configured");
  const response = await fetch(new Request("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/"+method, body));
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data || !data.ok) {
    const e = new Error("telegram_api_rejected"); e.telegram = data; throw e;
  }
  return data.result;
}
async function telegramJson(env, method, payload) {
  return telegram(env,method,new Request("https://telegram.invalid",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}));
}
function uuid(value) {
  return typeof value==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
async function login(request, env) {
  if (!env.OPERATOR_ACCESS_KEY_HASH || !env.SESSIONS || !env.DB) return json({error:"publisher_not_configured"},503);
  const body = await request.json().catch(()=>null);
  if (!body || typeof body.password!=="string" || body.password.length<1 || body.password.length>256) return json({error:"invalid_credentials"},400);
  const contentLength=request.headers.get("content-length");
  if(contentLength!==null && (!/^\d+$/.test(contentLength) || Number(contentLength)>4096)) return json({error:"request_too_large"},413);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipHash = await sha256(ip);
  const now = new Date();
  const windowStart = new Date(now.getTime()-15*60*1000).toISOString();
  await env.DB.prepare("INSERT INTO login_attempts (ip_hash,window_started_at,attempts) VALUES (?,?,1) ON CONFLICT(ip_hash) DO UPDATE SET attempts=CASE WHEN window_started_at < ? THEN 1 ELSE attempts+1 END, window_started_at=CASE WHEN window_started_at < ? THEN excluded.window_started_at ELSE window_started_at END")
    .bind(ipHash,now.toISOString(),windowStart,windowStart).run();
  const attempt = await env.DB.prepare("SELECT attempts FROM login_attempts WHERE ip_hash=?").bind(ipHash).first();
  if (Number(attempt?.attempts || 0)>10) return json({error:"rate_limited"},429);
  const ok = await accessKeyMatches(body.password,env);
  if (!ok) return json({error:"invalid_credentials"},401);
  await env.DB.prepare("DELETE FROM login_attempts WHERE ip_hash=?").bind(ipHash).run();
  const session = await createSession(env);
  return json({ok:true,csrf:session.csrf},200,{"set-cookie":cookieHeader(session.id,SESSION_TTL)});
}
async function sendPreview(request, env) {
  const session = await requireSession(request,env,true);
  if (!session) return json({error:"unauthorized_or_csrf"},401);
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_IMAGE_BYTES + 32768)) return json({error:"request_too_large"},413);
  const form = await request.formData().catch(()=>null);
  if (!form) return json({error:"invalid_form"},400);
  const caption = String(form.get("caption") || "").trim();
  const idempotencyKey = String(form.get("idempotency_key") || "");
  const image = form.get("image");
  if (!uuid(idempotencyKey) || !caption || caption.length>1024 || !(image instanceof File)) return json({error:"invalid_payload"},400);
  if (!/^image\/(jpeg|png|webp)$/.test(image.type) || image.size<1 || image.size>MAX_IMAGE_BYTES) return json({error:"invalid_image"},413);
  const exists = await env.DB.prepare("SELECT id,status FROM publish_jobs WHERE idempotency_key=?").bind(idempotencyKey).first();
  if (exists) return json({error:"duplicate_request",status:exists.status},409);
  const id = crypto.randomUUID();
  const approvalToken = randomToken(12);
  const bytes = await image.arrayBuffer();
  const photoForm = new FormData();
  photoForm.set("chat_id",ADMIN_ID);
  photoForm.set("caption",caption);
  photoForm.set("photo",new File([bytes],image.name || "listing.jpg",{type:image.type}));
  let preview;
  try { preview = await telegram(env,"sendPhoto",new Request("https://telegram.invalid",{method:"POST",body:photoForm})); }
  catch { return json({error:"admin_preview_delivery_failed"},502); }
  const fileId = preview.photo?.[preview.photo.length-1]?.file_id;
  if (!fileId) return json({error:"telegram_preview_missing_file_id"},502);
  await env.DB.prepare("INSERT INTO publish_jobs (id,idempotency_key,caption,telegram_file_id,approval_token,status,created_at) VALUES (?,?,?,?,?,'pending_approval',?)")
    .bind(id,idempotencyKey,caption,fileId,approvalToken,new Date().toISOString()).run();
  const keyboard = {inline_keyboard:[[
    {text:"تأیید و انتشار در @forward2groups",callback_data:"a:"+id+":"+approvalToken},
    {text:"رد آگهی",callback_data:"r:"+id+":"+approvalToken}
  ]]};
  try {
    await telegramJson(env,"sendMessage",{chat_id:ADMIN_ID,text:"پیش‌نمایش آگهی آماده است. برای انتشار در @forward2groups تأیید یا رد را انتخاب کنید.",reply_markup:keyboard});
  } catch {
    await env.DB.prepare("UPDATE publish_jobs SET status='failed' WHERE id=? AND status='pending_approval'").bind(id).run();
    return json({error:"approval_controls_delivery_failed"},502);
  }
  return json({ok:true,status:"pending_approval",job_id:id});
}
async function sendTestPreview(request, env) {
  const session = await requireSession(request, env, true);
  if (!session) return json({error:"unauthorized_or_csrf"},401);
  if (!env.TELEGRAM_BOT_TOKEN) return json({error:"telegram_not_configured"},503);

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null &&
      (!/^\d+$/.test(contentLength) ||
       Number(contentLength) > MAX_IMAGE_BYTES + 32768)) {
    return json({error:"request_too_large"},413);
  }

  const form = await request.formData().catch(()=>null);
  if (!form) return json({error:"invalid_form"},400);

  const caption = String(form.get("caption") || "").trim();
  const image = form.get("image");
  if (!caption || caption.length > 1024 || !(image instanceof File)) {
    return json({error:"invalid_payload"},400);
  }
  if (!/^image\/(jpeg|png|webp)$/.test(image.type) ||
      image.size < 1 || image.size > MAX_IMAGE_BYTES) {
    return json({error:"invalid_image"},413);
  }

  // Short per-session cooldown prevents accidental repeated test sends.
  const rateKey = "test-preview-rate:" + session.id;
  if (await env.SESSIONS.get(rateKey)) {
    return json({error:"preview_rate_limited"},429);
  }
  await env.SESSIONS.put(rateKey, "1", {expirationTtl:30});

  const photoForm = new FormData();
  photoForm.set("chat_id", ADMIN_ID);
  photoForm.set("caption", caption);
  photoForm.set("photo", new File([await image.arrayBuffer()], image.name || "listing.jpg", {type:image.type}));

  try {
    const sent = await telegram(env, "sendPhoto", new Request("https://telegram.invalid", {method:"POST", body:photoForm}));
    return json({ok:true,status:"preview_sent",message_id:sent.message_id});
  } catch {
    await env.SESSIONS.delete(rateKey).catch(()=>{});
    return json({error:"admin_preview_delivery_failed"},502);
  }
}
async function handleCallback(update, env) {
  const q = update.callback_query;
  if (!q) return;
  const sender = String(q.from?.id || "");
  const chat = String(q.message?.chat?.id || "");
  const parts = String(q.data || "").split(":");
  if (sender!==ADMIN_ID || chat!==ADMIN_ID || parts.length!==3 || !["a","r"].includes(parts[0])) {
    await telegramJson(env,"answerCallbackQuery",{callback_query_id:q.id,text:"اجازه انجام این عملیات را ندارید.",show_alert:true});
    return;
  }
  const [action,id,token] = parts;
  const job = await env.DB.prepare("SELECT * FROM publish_jobs WHERE id=?").bind(id).first();
  if (!job || !safeEqual(job.approval_token || "",token) || job.status!=="pending_approval") {
    await telegramJson(env,"answerCallbackQuery",{callback_query_id:q.id,text:"این درخواست منقضی شده یا قبلاً بررسی شده است.",show_alert:true});
    return;
  }
  if (action==="r") {
    const result = await env.DB.prepare("UPDATE publish_jobs SET status='rejected',finished_at=? WHERE id=? AND status='pending_approval'")
      .bind(new Date().toISOString(),id).run();
    await telegramJson(env,"answerCallbackQuery",{callback_query_id:q.id,text:result.meta?.changes ? "آگهی رد شد." : "درخواست قبلاً بررسی شده است."});
    return;
  }
  const claimed = await env.DB.prepare("UPDATE publish_jobs SET status='publishing',started_at=? WHERE id=? AND status='pending_approval'")
    .bind(new Date().toISOString(),id).run();
  if (!claimed.meta?.changes) {
    await telegramJson(env,"answerCallbackQuery",{callback_query_id:q.id,text:"درخواست قبلاً بررسی شده است.",show_alert:true}); return;
  }
  await telegramJson(env,"answerCallbackQuery",{callback_query_id:q.id,text:"در حال انتشار…"});
  try {
    const published = await telegramJson(env,"sendPhoto",{chat_id:DESTINATION,photo:job.telegram_file_id,caption:job.caption});
    const messageId = published.message_id;
    const postUrl = "https://t.me/forward2groups/"+messageId;
    await env.DB.prepare("UPDATE publish_jobs SET status='published',published_message_id=?,published_url=?,finished_at=? WHERE id=? AND status='publishing'")
      .bind(messageId,postUrl,new Date().toISOString(),id).run();
    await telegramJson(env,"sendMessage",{chat_id:ADMIN_ID,text:"✅ آگهی با موفقیت در @forward2groups منتشر شد.\\n"+postUrl});
  } catch {
    await env.DB.prepare("UPDATE publish_jobs SET status='unknown',finished_at=? WHERE id=? AND status='publishing'")
      .bind(new Date().toISOString(),id).run();
    await telegramJson(env,"sendMessage",{chat_id:ADMIN_ID,text:"⚠️ نتیجه انتشار نامشخص است. برای جلوگیری از ارسال تکراری، این آگهی خودکار دوباره ارسال نمی‌شود. ابتدا کانال را بررسی کنید."}).catch(()=>{});
  }
}
async function webhook(request, env) {
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!env.TELEGRAM_WEBHOOK_SECRET || !safeEqual(supplied,env.TELEGRAM_WEBHOOK_SECRET)) return json({error:"forbidden"},403);
  const update = await request.json().catch(()=>null);
  if (!update) return json({error:"invalid_update"},400);
  if (update.callback_query) await handleCallback(update,env);
  return json({ok:true});
}
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (request.method==="OPTIONS") return new Response(null,{status:204,headers:{
      "Access-Control-Allow-Origin":env.ALLOWED_ORIGIN || "https://eshteraki.github.io",
      "Access-Control-Allow-Methods":"GET,POST,OPTIONS",
      "Access-Control-Allow-Headers":"Content-Type,X-CSRF-Token",
      "Access-Control-Allow-Credentials":"true","Vary":"Origin"
    }});
    const origin = request.headers.get("origin");
    const configuredOrigin = env.ALLOWED_ORIGIN || "https://eshteraki.github.io";
    if (origin && origin!==configuredOrigin && origin!==url.origin) return json({error:"origin_not_allowed"},403);
    if (request.method==="POST" && url.pathname==="/api/auth/login") return login(request,env);
    if (request.method==="POST" && url.pathname==="/api/auth/logout") {
      const session=await getSession(request,env); if(session) await env.SESSIONS.delete("s:"+session.id);
      return json({ok:true},200,{"set-cookie":cookieHeader("",0)});
    }
    if (request.method==="GET" && url.pathname==="/api/auth/session") {
      const session=await getSession(request,env);
      return session ? json({authenticated:true,csrf:session.csrf}) : json({authenticated:false},401);
    }
    if (request.method==="POST" && url.pathname==="/api/test-preview") return sendTestPreview(request,env);
    if (request.method==="POST" && url.pathname==="/api/publish-preview") return json({error:"preview_only_mode"},410);
    if (request.method==="GET" && url.pathname==="/api/publish-status") {
      const session=await requireSession(request,env,false);
      if (!session) return json({error:"unauthorized"},401);
      const id=url.searchParams.get("id") || "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({error:"invalid_id"},400);
      const job=await env.DB.prepare("SELECT id,status,published_url,created_at,finished_at FROM publish_jobs WHERE id=?").bind(id).first();
      return job ? json({job}) : json({error:"not_found"},404);
    }
    if (request.method==="POST" && url.pathname==="/api/telegram/webhook") return json({error:"webhook_disabled_in_preview"},410);
    if (url.pathname==="/api/publish") return json({error:"direct_publish_disabled"},410);
    if (url.pathname==="/health") return json({ok:true,service:"b2t-telegram-publisher",destination:DESTINATION});
    return json({error:"not_found"},404);
  }
};