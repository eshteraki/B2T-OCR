import { createServer } from "node:http";
import { request as httpsRequest } from "node:https";
import tls from "node:tls";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE_PATH = resolve(HERE, "../../publisher-test/index.html");
const WORKER_ORIGIN = "https://b2t-ocr-publisher-preview.persia-m-e.workers.dev";
const WORKER_HOSTNAME = new URL(WORKER_ORIGIN).hostname;

// The system resolver currently returns Cloudflare addresses that time out on
// this network. 104.21.8.162 was verified reachable for this hostname.
// Override locally when needed: B2T_WORKER_CONNECT_IP=<reachable Cloudflare IP>.
const WORKER_CONNECT_IP = process.env.B2T_WORKER_CONNECT_IP || "104.21.8.162";
const WORKER_ALLOWED_ORIGIN = "https://eshteraki.github.io";
const HOST = process.env.B2T_PROXY_HOST || "127.0.0.1";
const PORT = 4173;
const MAX_LOGIN_BODY = 8192;
const MAX_TEST_PREVIEW_BODY = 9_500_000 + 32768;
const UPSTREAM_TIMEOUT_MS = 25000;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}

async function readRequestBody(req, maxBytes = MAX_LOGIN_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("request_body_too_large");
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
  // Keep the page's normal auth-based button enable/disable logic.
  // This local page rewrites the button to a preview-only endpoint below.
  html = html.replace(
    'id="publish" class="primary" type="button">ارسال به تلگرام</button>',
    'id="publish" class="primary" type="button">ارسال پیش‌نمایش آزمایشی به مدیر</button>'
  );

  html = html.replace(
    'ارسال ابتدا فقط پیش‌نمایش خصوصی برای مدیر می‌فرستد. پست در @forward2groups تنها پس از تأیید دکمه تلگرامی مدیر منتشر می‌شود.',
    'در این آزمایش فقط یک تصویر همراه کپشن به گفت‌وگوی خصوصی مدیر فرستاده می‌شود؛ هیچ پست یا دکمه انتشار کانال ایجاد نمی‌شود.'
  );

  const publishRoute = "PUBLISHER_API_BASE + '/api/publish-preview'";
  if (!html.includes(publishRoute)) {
    throw new Error("Could not find the publisher preview route; refusing to enable test send");
  }
  html = html.replace(publishRoute, "PUBLISHER_API_BASE + '/api/test-preview'");

  const successMessage = "setStatus('publishStatus','پیش‌نمایش به مدیر ارسال شد. برای انتشار نهایی، تأیید را در گفت‌وگوی خصوصی ربات تلگرام بزنید. شناسه درخواست: '+data.job_id);";
  if (!html.includes(successMessage)) {
    throw new Error("Could not find the expected preview success message");
  }
  html = html.replace(
    successMessage,
    "setStatus('publishStatus','پیش‌نمایش آزمایشی فقط برای مدیر ارسال شد؛ انتشار در کانال غیرفعال است. شناسه پیام: '+data.message_id);"
  );

  html = html.replace(
    "publisherStatus('ورود موفق بود. حالا می‌توانید پیش‌نویس را برای تأیید مدیر بفرستید.');",
    "publisherStatus('ورود آزمایشی موفق بود؛ ارسال پیش‌نمایش خصوصی برای مدیر فعال است.');"
  );

  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(html);
}

// Connect to the verified reachable IP while retaining the real Worker hostname
// for the HTTP Host header, TLS SNI, and certificate hostname verification.
function requestWorker(method, pathname, headers, body) {
  return new Promise((resolve, reject) => {
    const outgoing = httpsRequest({
      hostname: WORKER_CONNECT_IP,
      port: 443,
      method,
      path: pathname,
      servername: WORKER_HOSTNAME,
      rejectUnauthorized: true,
      checkServerIdentity: (_host, certificate) =>
        tls.checkServerIdentity(WORKER_HOSTNAME, certificate),
      headers: {
        ...headers,
        host: WORKER_HOSTNAME,
        ...(body !== undefined ? { "content-length": String(body.length) } : {})
      },
      timeout: UPSTREAM_TIMEOUT_MS
    }, incoming => {
      const chunks = [];
      incoming.on("data", chunk => chunks.push(Buffer.from(chunk)));
      incoming.on("end", () => resolve({
        statusCode: incoming.statusCode || 502,
        headers: incoming.headers,
        body: Buffer.concat(chunks)
      }));
      incoming.on("error", reject);
    });

    outgoing.on("timeout", () => {
      outgoing.destroy(new Error("worker_upstream_timeout"));
    });
    outgoing.on("error", reject);

    if (body !== undefined && body.length) outgoing.write(body);
    outgoing.end();
  });
}

async function proxyAuthRequest(req, res, pathname) {
  const routeKey = req.method + " " + pathname;
  const allowedRoutes = new Set([
    "GET /health",
    "GET /api/auth/session",
    "POST /api/auth/login",
    "POST /api/auth/logout",
    "POST /api/test-preview"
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
    if (req.method === "POST") {
      const limit = routeKey === "POST /api/test-preview" ? MAX_TEST_PREVIEW_BODY : MAX_LOGIN_BODY;
      body = await readRequestBody(req, limit);
    }
  } catch (error) {
    return sendJson(res, 413, { error: error.message });
  }

  const headers = {
    origin: WORKER_ALLOWED_ORIGIN,
    accept: "application/json"
  };
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];

  try {
    const upstream = await requestWorker(req.method, pathname, headers, body);
    const responseHeaders = {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    };
    if (upstream.headers["content-type"]) {
      responseHeaders["content-type"] = upstream.headers["content-type"];
    }
    if (upstream.headers["set-cookie"]) {
      responseHeaders["set-cookie"] = upstream.headers["set-cookie"];
    }

    res.writeHead(upstream.statusCode, responseHeaders);
    res.end(upstream.body);
  } catch (error) {
    console.error(
      "[local-proxy] Worker request failed:",
      error?.code || error?.name || "unknown_error",
      error?.message || String(error)
    );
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
  console.log("B2T-OCR local browser test server is running.");
  console.log("Bind address: " + HOST + ":" + PORT);
  console.log("Open on this computer: http://localhost:" + PORT);
  if (HOST === "0.0.0.0") {
    console.log("LAN mode is enabled. Open http://<LAPTOP-LAN-IP>:" + PORT + " on the phone.");
    console.log("Do not enter the operator key over plain HTTP; mobile test is OCR and preview only.");
  }
  console.log("Worker upstream: " + WORKER_HOSTNAME);
  console.log("Pinned connection IP: " + WORKER_CONNECT_IP);
  console.log("TLS certificate verification remains enabled.");
  console.log("Only /health, auth/session/login/logout, and the admin-only test-preview route are proxied.");
  console.log("Channel publishing, the publish-preview workflow, and the Telegram webhook remain blocked.");
  console.log("Press Ctrl+C to stop the local test server.");
});
