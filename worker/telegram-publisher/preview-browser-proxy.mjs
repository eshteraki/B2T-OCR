import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE_PATH = resolve(HERE, "../../publisher-test/index.html");
const WORKER_ORIGIN = "https://b2t-ocr-publisher-preview.persia-m-e.workers.dev";
const WORKER_ALLOWED_ORIGIN = "https://eshteraki.github.io";
const HOST = "127.0.0.1";
const PORT = 4173;
const MAX_LOGIN_BODY = 8192;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}

async function readRequestBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_LOGIN_BODY) throw new Error("request_body_too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function servePage(res) {
  let html = await readFile(PAGE_PATH, "utf8");

  const apiBasePattern = /const PUBLISHER_API_BASE = '';[^\r\n]*/;
  if (!apiBasePattern.test(html)) {
    throw new Error("Could not find the expected empty PUBLISHER_API_BASE in publisher-test/index.html");
  }

  html = html.replace(
    apiBasePattern,
    "const PUBLISHER_API_BASE = window.location.origin; // local browser-only auth proxy"
  );

  const publishEnableCode = "$('publish').disabled = !yes;";
  if (!html.includes(publishEnableCode)) {
    throw new Error("Could not find the publisher enable guard; refusing to serve an unsafe test page");
  }
  html = html.replace(publishEnableCode, "$('publish').disabled = true;");

  html = html.replace(
    'id="publish" class="primary" type="button">ارسال به تلگرام</button>',
    'id="publish" class="primary" type="button" disabled>ارسال تلگرام در این تست غیرفعال است</button>'
  );

  html = html.replace(
    "publisherStatus('ورود موفق بود. حالا می‌توانید پیش‌نویس را برای تأیید مدیر بفرستید.');",
    "publisherStatus('ورود آزمایشی موفق بود؛ ارسال تلگرام در این محیط غیرفعال است.');"
  );

  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(html);
}

async function proxyAuthRequest(req, res, pathname) {
  const routeKey = req.method + " " + pathname;
  const allowedRoutes = new Set([
    "GET /health",
    "GET /api/auth/session",
    "POST /api/auth/login",
    "POST /api/auth/logout"
  ]);

  if (routeKey === "POST /api/publish-preview" ||
      pathname === "/api/telegram/webhook" ||
      pathname === "/api/publish") {
    return sendJson(res, 423, { error: "blocked_by_local_auth_test_proxy" });
  }

  if (!allowedRoutes.has(routeKey)) {
    return sendJson(res, 404, { error: "not_found" });
  }

  let body;
  try {
    if (req.method === "POST") body = await readRequestBody(req);
  } catch (error) {
    return sendJson(res, 413, { error: error.message });
  }

  const headers = new Headers({
    "origin": WORKER_ALLOWED_ORIGIN,
    "accept": "application/json"
  });

  if (req.headers.cookie) headers.set("cookie", req.headers.cookie);
  if (req.headers["content-type"]) headers.set("content-type", req.headers["content-type"]);

  try {
    const upstream = await fetch(WORKER_ORIGIN + pathname, {
      method: req.method,
      headers,
      body: req.method === "POST" ? body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(25000)
    });

    const responseHeaders = {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    };
    const contentType = upstream.headers.get("content-type");
    if (contentType) responseHeaders["content-type"] = contentType;

    const setCookies = typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [upstream.headers.get("set-cookie")].filter(Boolean);

    if (setCookies.length) responseHeaders["set-cookie"] = setCookies;

    const responseBody = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, responseHeaders);
    res.end(responseBody);
  } catch {
    sendJson(res, 502, { error: "preview_worker_unreachable" });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://" + HOST + ":" + PORT);

  if (req.method === "GET" && ["/", "/index.html", "/publisher-test/"].includes(url.pathname)) {
    try {
      await servePage(res);
    } catch (error) {
      sendJson(res, 500, { error: "local_test_page_error", message: error.message });
    }
    return;
  }

  await proxyAuthRequest(req, res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log("B2T-OCR local browser auth test is running.");
  console.log("Open: http://localhost:" + PORT);
  console.log("Only /health and auth/session/login/logout are proxied to the Preview Worker.");
  console.log("Telegram preview publishing and webhook routes are blocked by this local proxy.");
  console.log("Press Ctrl+C to stop the local test server.");
});
