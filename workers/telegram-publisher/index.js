const SESSION_TTL = 8 * 60 * 60;
const MAX_BODY = 10 * 1024 * 1024;
const MAX_CAPTION = 1024;
const COOKIE = "__Host-b2t_pub_session";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

function corsHeaders(origin) {
  return { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "vary": "Origin" };
}
function allowedOrigin(request, env) {
  return request.headers.get("Origin") === env.ALLOWED_ORIGIN;
}
function cookieValue(request) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!item) return "";
  try { return decodeURIComponent(item.slice(COOKIE.length + 1)); }
  catch { return ""; }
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
  const raw = await env.AUTH_KV.get(key);
  if (!raw) return null;
  const session = JSON.parse(raw);
  if (session.expiresAt <= Date.now() || session.authVersion !== (env.AUTH_VERSION || "1")) {
    await env.AUTH_KV.delete(key); return null;
  }
  return { ...session, key, token };
}
function cookie(token, maxAge) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}
async function rateLimit(request, env) {
  // D1 UPSERT/RETURNING provides an atomic counter; KV get/put is race-prone.
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipKey = "ip:" + await sha256(ip);
  const ipRow = await env.PUBLISH_DB.prepare(`
    INSERT INTO auth_rate_limits (key, window_started, hit_count)
    VALUES (?, unixepoch(), 1)
    ON CONFLICT(key) DO UPDATE SET
      hit_count = CASE WHEN window_started <= unixepoch() - 900 THEN 1 ELSE hit_count + 1 END,
      window_started = CASE WHEN window_started <= unixepoch() - 900 THEN unixepoch() ELSE window_started END
    RETURNING hit_count
  `).bind(ipKey).first();
  const globalRow = await env.PUBLISH_DB.prepare(`
    INSERT INTO auth_rate_limits (key, window_started, hit_count)
    VALUES ('global', unixepoch(), 1)
    ON CONFLICT(key) DO UPDATE SET
      hit_count = CASE WHEN window_started <= unixepoch() - 60 THEN 1 ELSE hit_count + 1 END,
      window_started = CASE WHEN window_started <= unixepoch() - 60 THEN unixepoch() ELSE window_started END
    RETURNING hit_count
  `).first();
  return Number(ipRow?.hit_count || 0) <= 8 && Number(globalRow?.hit_count || 0) <= 60;
}
async function readBodyLimited(stream, limit) {
  if (!stream) throw new Error("missing_body");
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        const error = new Error("body_too_large");
        error.code = "body_too_large";
        throw error;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}
function validImage(bytes) {
  const b = new Uint8Array(bytes);
  const png = b.length > 8 && [137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v);
  const jpg = b.length > 3 && b[0]===255 && b[1]===216 && b[2]===255;
  const webp = b.length > 12 && String.fromCharCode(...b.slice(0,4))==="RIFF" && String.fromCharCode(...b.slice(8,12))==="WEBP";
  if (png) return "image/png"; if (jpg) return "image/jpeg"; if (webp) return "image/webp"; return null;
}
async function handle(request, env) {
  const url = new URL(request.url);
  if (!env.ALLOWED_ORIGIN || !env.AUTH_KV || !env.PUBLISH_DB) return json({ success:false, error:"service_not_configured" }, 503);
  if (request.method === "OPTIONS") {
    if (!allowedOrigin(request, env)) return json({success:false},403);
    return new Response(null,{status:204,headers:{...corsHeaders(env.ALLOWED_ORIGIN),"access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type,x-csrf-token","access-control-max-age":"600"}});
  }
  if (url.pathname === "/health" && request.method === "GET") return json({success:true,service:"B2T Telegram Publisher",configured:!!(env.ADMIN_PASSWORD_HASH && env.TELEGRAM_BOT_TOKEN && env.PUBLISH_DB)});
  if (url.pathname === "/api/login" && request.method === "POST") {
    if (!allowedOrigin(request, env)) return json({success:false,error:"forbidden"},403);
    if (!await rateLimit(request, env)) return json({success:false,error:"try_later"},429);
    let body; try { body=await request.json(); } catch { return json({success:false,error:"invalid_request"},400); }
    if (typeof body.password !== "string" || body.password.length < 1 || body.password.length > 256 || !await verifyPassword(body.password, env)) return json({success:false,error:"invalid_credentials"},401);
    const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/=+$/,"");
    const csrf = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/=+$/,"");
    const key = "session:" + await sha256(token);
    await env.AUTH_KV.put(key, JSON.stringify({csrfHash:await sha256(csrf),expiresAt:Date.now()+SESSION_TTL*1000,authVersion:env.AUTH_VERSION||"1"}), {expirationTtl:SESSION_TTL});
    return json({success:true,csrfToken:csrf,expiresIn:SESSION_TTL},200,{...corsHeaders(env.ALLOWED_ORIGIN),"set-cookie":cookie(token,SESSION_TTL)});
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    if (!allowedOrigin(request, env)) return json({success:false,error:"forbidden"},403);
    const s=await getSession(request,env); if(s) await env.AUTH_KV.delete(s.key);
    return json({success:true},200,{...corsHeaders(env.ALLOWED_ORIGIN),"set-cookie":cookie("",0)});
  }
  if (url.pathname === "/api/session" && request.method === "GET") {
    if (!allowedOrigin(request, env)) return json({success:false,error:"forbidden"},403);
    const s=await getSession(request,env);
    return json({authenticated:!!s,expiresAt:s?.expiresAt||null},200,corsHeaders(env.ALLOWED_ORIGIN));
  }
  if (url.pathname.startsWith("/api/publish-status/") && request.method === "GET") {
    if (!allowedOrigin(request, env)) return json({success:false,error:"forbidden"},403);
    const s=await getSession(request,env);
    if (!s) return json({success:false,error:"unauthorized"},401,corsHeaders(env.ALLOWED_ORIGIN));
    const id=url.pathname.slice("/api/publish-status/".length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({success:false,error:"invalid_id"},400,corsHeaders(env.ALLOWED_ORIGIN));
    const row=await env.PUBLISH_DB.prepare("SELECT status,message_id,created_at,sent_at FROM publish_jobs WHERE idempotency_key=?").bind(id).first();
    if (!row) return json({success:false,status:"not_found"},404,corsHeaders(env.ALLOWED_ORIGIN));
    let status = row.status;
    // A worker crash or failed DB finalization can strand a job in "sending".
    // Surface it as unknown after 90 seconds; never retry it automatically.
    if (status === "sending" && Number(row.created_at) <= Math.floor(Date.now()/1000)-90) {
      await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='unknown' WHERE idempotency_key=? AND status='sending'").bind(id).run();
      status = "unknown";
    }
    return json({success:true,status,message_id:row.message_id||null,url:row.message_id ? "https://t.me/forward2groups/"+row.message_id : null,created_at:row.created_at,sent_at:row.sent_at||null,manual_reconc    const rawLength=request.headers.get("Content-Length");
    if(rawLength && !/^\d+$/.test(rawLength)) return json({success:false,error:"invalid_content_length"},400,corsHeaders(env.ALLOWED_ORIGIN));
    if(rawLength && (!Number.isSafeInteger(Number(rawLength)) || Number(rawLength)>MAX_BODY)) return json({success:false,error:"too_large"},413,corsHeaders(env.ALLOWED_ORIGIN));
    let boundedBody;
    try { boundedBody=await readBodyLimited(request.body,MAX_BODY); }
    catch (error) {
      return json({success:false,error:error?.code==="body_too_large"?"too_large":"invalid_body"},error?.code==="body_too_large"?413:400,corsHeaders(env.ALLOWED_ORIGIN));
    }
    const boundedRequest=new Request(request.url,{method:"POST",headers:request.headers,body:boundedBody});
    let form;
    try { form=await boundedRequest.formData(); }
    catch { return json({success:false,error:"invalid_multipart"},400,corsHeaders(env.ALLOWED_ORIGIN)); }
ken")||"";
    if(!csrf || await sha256(csrf)!==s.csrfHash) return json({success:false,error:"csrf_failed"},403,corsHeaders(env.ALLOWED_ORIGIN));
    if(!env.PUBLISH_DB || !env.TELEGRAM_BOT_TOKEN) return json({success:false,error:"publisher_not_configured"},503,corsHeaders(env.ALLOWED_ORIGIN));
    const rawLength=request.headers.get("Content-Length");
    if(!rawLength || !/^\d+$/.test(rawLength)) return json({success:false,error:"content_length_required"},411,corsHeaders(env.ALLOWED_ORIGIN));
    const length=Number(rawLength);
    if(!Number.isSafeInteger(length) || length>MAX_BODY) return json({success:false,error:"too_large"},413,corsHeaders(env.ALLOWED_ORIGIN));
    const form=await request.formData();
    const caption=form.get("caption"), id=form.get("idempotencyKey"), file=form.get("photo");
    if(typeof caption!=="string" || !caption.trim() || caption.length>MAX_CAPTION || typeof id!=="string" || !/^[0-9a-f-]{36}$/i.test(id) || !(file instanceof File)) return json({success:false,error:"invalid_payload"},400,corsHeaders(env.ALLOWED_ORIGIN));
    if(file.size>9*1024*1024) return json({success:false,error:"photo_too_large"},413,corsHeaders(env.ALLOWED_ORIGIN));
    const bytes=await file.arrayBuffer(), mime=validImage(bytes); if(!mime) return json({success:false,error:"invalid_image"},415,corsHeaders(env.ALLOWED_ORIGIN));
    let inserted;
    try {
      inserted=await env.PUBLISH_DB.prepare("INSERT INTO publish_jobs (idempotency_key,status,created_at) VALUES (?, 'sending', unixepoch())").bind(id).run();
    } catch { return json({success:false,error:"duplicate_or_storage_error"},409,corsHeaders(env.ALLOWED_ORIGIN)); }
    const tg=new FormData(); tg.set("chat_id","@forward2groups"); tg.set("caption",caption); tg.set("photo",new File([bytes], "upload", {type:mime}));
    let response,data;
    try {
      response=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendPhoto",{method:"POST",body:tg,signal:AbortSignal.timeout(25000)});
      data=await response.json();
    } catch {
      await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='unknown' WHERE idempotency_key=?").bind(id).run();
      return json({success:false,status:"unknown",error:"delivery_unknown",idempotencyKey:id},202,corsHeaders(env.ALLOWED_ORIGIN));
    }
    if(!response.ok || !data.ok) {
      await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='failed' WHERE idempotency_key=?").bind(id).run();
      return json({success:false,status:"failed",error:"telegram_rejected"},502,corsHeaders(env.ALLOWED_ORIGIN));
    }
    const messageId=data.result.message_id;
    try {
      await env.PUBLISH_DB.prepare("UPDATE publish_jobs SET status='sent',message_id=?,sent_at=unixepoch() WHERE idempotency_key=?").bind(messageId,id).run();
    } catch {
      // Telegram accepted the post; never permit a retry just because D1 finalization failed.
      return json({success:false,status:"unknown",error:"delivery_recording_unknown",idempotencyKey:id},202,corsHeaders(env.ALLOWED_ORIGIN));
    }
    return json({success:true,status:"sent",message_id:messageId,url:"https://t.me/forward2groups/"+messageId},200,corsHeaders(env.ALLOWED_ORIGIN));
  }
  return json({success:false,error:"not_found"},404);
}
export default { fetch(request,env) { return handle(request,env).catch(()=>json({success:false,error:"internal_error"},500)); } };
