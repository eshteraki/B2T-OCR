const TELEGRAM_BOT_ID = "9101014137";
const TELEGRAM_ADMIN_ID = "102875502";
const TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX =
  "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";

const encoder = new TextEncoder();
const MAX_INIT_DATA_LENGTH = 8192;
const DEFAULT_MAX_BODY_BYTES = 2_000_000;
// Mini App initData can remain unchanged while the WebView is resumed; allow a bounded 24-hour session.
const AUTH_MAX_AGE_SECONDS = 86400;
const AUTH_FUTURE_SKEW_SECONDS = 30;

function json(data, status, origin) {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function hexToBytes(hex) {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("invalid_public_key");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlToBytes(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("invalid_signature_encoding");
  }
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function sha256Hex(value) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(value))
  );
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function signBridgeRequest(secret, userId, timestamp, nonce) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("bridge_secret_not_configured");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const message = userId + "\n" + timestamp + "\n" + nonce;
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(message))
  );
  return Array.from(signature, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function ed25519KnownVectorCheck() {
  // RFC 8032 test vector 1: empty message.
  const publicKey = hexToBytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
  const signature = hexToBytes("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
    "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
  try {
    const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, new Uint8Array());
  } catch {
    return false;
  }
}

export function createTelegramDataCheckString(pairs) {
  // Match @tma.js/init-data: sort the complete "key=value" strings.
  return pairs.map(([key, value]) => key + "=" + value).sort().join("\n");
}

export async function verifyTelegramEd25519(dataCheckString, signature, publicKeyHex) {
  try {
    const signatureBytes = base64UrlToBytes(signature);
    const keyBytes = hexToBytes(publicKeyHex);
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      signatureBytes,
      encoder.encode(dataCheckString)
    );
  } catch {
    return false;
  }
}

async function verifyEd25519Candidate(publicKeyHex, signatureBytes, message) {
  try {
    const keyBytes = hexToBytes(publicKeyHex);
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signatureBytes, encoder.encode(message));
  } catch {
    return false;
  }
}

async function validateTelegramInitData(initData, clientDigest) {
  if (typeof initData !== "string" ||
      initData.length < 1 ||
      initData.length > MAX_INIT_DATA_LENGTH) {
    return { ok: false, error: "missing_or_oversized_init_data" };
  }

  const rawDigestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(initData)));
  const rawDigest = Array.from(rawDigestBytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const params = new URLSearchParams(initData);
  const signature = params.get("signature");
  const authDateText = params.get("auth_date");
  const userText = params.get("user");

  if (!signature || !authDateText || !userText) {
    console.warn("miniapp_auth_diagnostic", JSON.stringify({
      stage: "required_fields",
      hasSignature: Boolean(signature),
      hasAuthDate: Boolean(authDateText),
      hasUser: Boolean(userText),
      parameterNames: Array.from(new Set(Array.from(params.keys()))).sort()
    }));
    return { ok: false, error: "required_init_data_fields_missing" };
  }

  const authDate = Number(authDateText);
  const now = Math.floor(Date.now() / 1000);

  if (!Number.isInteger(authDate) ||
      authDate > now + AUTH_FUTURE_SKEW_SECONDS ||
      now - authDate > AUTH_MAX_AGE_SECONDS) {
    console.warn("miniapp_auth_diagnostic", JSON.stringify({
      stage: "auth_date",
      validInteger: Number.isInteger(authDate),
      ageSeconds: Number.isFinite(authDate) ? now - authDate : null,
      allowedAgeSeconds: AUTH_MAX_AGE_SECONDS
    }));
    return { ok: false, error: "init_data_expired_or_invalid" };
  }

  let user;
  try {
    user = JSON.parse(userText);
  } catch {
    console.warn("miniapp_auth_diagnostic", JSON.stringify({
      stage: "user_json",
      userFieldLength: userText.length
    }));
    return { ok: false, error: "invalid_telegram_user" };
  }

  if (!user || String(user.id) !== TELEGRAM_ADMIN_ID) {
    console.warn("miniapp_auth_diagnostic", JSON.stringify({
      stage: "manager_check",
      userIdMatches: Boolean(user && String(user.id) === TELEGRAM_ADMIN_ID),
      userIdPresent: Boolean(user && user.id !== undefined)
    }));
    return { ok: false, error: "unauthorized_telegram_user" };
  }

  const entries = Array.from(params.entries());
  const keys = entries.map(([key]) => key);
  const duplicateKeys = Array.from(new Set(keys.filter((key, index) => keys.indexOf(key) !== index)));
  const checkPairs = entries.filter(([key]) => key !== "hash" && key !== "signature");
  const dataCheckString =
    TELEGRAM_BOT_ID + ":WebAppData\n" +
    createTelegramDataCheckString(checkPairs);

  let signatureBytes;
  let publicKeyBytes;
  try {
    signatureBytes = base64UrlToBytes(signature);
    publicKeyBytes = hexToBytes(TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX);
    const verified = await verifyTelegramEd25519(
      dataCheckString,
      signature,
      TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX
    );

    if (!verified) {
      const testPublicKeyHex = "40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec";
      const rawPairs = initData.split("&").map(part => {
        const separator = part.indexOf("=");
        const rawKey = separator < 0 ? part : part.slice(0, separator);
        const rawValue = separator < 0 ? "" : part.slice(separator + 1);
        let decodedKey = rawKey;
        try { decodedKey = decodeURIComponent(rawKey.replace(/\+/g, " ")); } catch {}
        return { decodedKey, rawPair: rawKey + "=" + rawValue };
      }).filter(item => item.decodedKey !== "hash" && item.decodedKey !== "signature")
        .sort((a, b) => a.decodedKey < b.decodedKey ? -1 : (a.decodedKey > b.decodedKey ? 1 : 0));
      const rawEncodedDataCheckString = TELEGRAM_BOT_ID + ":WebAppData\n" +
        rawPairs.map(item => item.rawPair).join("\n");
      const dataCheckWithoutBotPrefix = checkPairs.map(([key, value]) => key + "=" + value).join("\n");
      const [testKeyCanonical, productionKeyRawEncoded, productionKeyWithoutBotPrefix] = await Promise.all([
        verifyEd25519Candidate(testPublicKeyHex, signatureBytes, dataCheckString),
        verifyEd25519Candidate(TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX, signatureBytes, rawEncodedDataCheckString),
        verifyEd25519Candidate(TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX, signatureBytes, dataCheckWithoutBotPrefix)
      ]);
      console.warn("miniapp_auth_diagnostic", JSON.stringify({
        stage: "signature_mismatch",
        rawInitDataLength: initData.length,
        clientDigestPresent: typeof clientDigest === "string" && /^[a-f0-9]{64}$/i.test(clientDigest),
        clientDigestMatches: typeof clientDigest === "string" && rawDigest === clientDigest.toLowerCase(),
        ed25519KnownVectorPassed: await ed25519KnownVectorCheck(),
        botIdConfigured: TELEGRAM_BOT_ID,
        parameterNames: Array.from(new Set(keys)).sort(),
        parameterCount: entries.length,
        duplicateKeys,
        signatureCharacterLength: signature.length,
        signatureByteLength: signatureBytes.length,
        publicKeyByteLength: publicKeyBytes.length,
        dataCheckByteLength: encoder.encode(dataCheckString).length,
        authDateAgeSeconds: now - authDate,
        managerIdMatches: true,
        alternateChecks: {
          testKeyCanonical,
          productionKeyRawEncoded,
          productionKeyWithoutBotPrefix
        }
      }));
      return { ok: false, error: "telegram_signature_invalid" };
    }

    return { ok: true, userId: String(user.id) };
  } catch (error) {
    console.warn("miniapp_auth_diagnostic", JSON.stringify({
      stage: "signature_exception",
      errorName: error && error.name ? error.name : "UnknownError",
      errorMessage: error && error.message ? String(error.message).slice(0, 120) : "unavailable",
      signatureCharacterLength: signature.length,
      publicKeyHexLength: TELEGRAM_PRODUCTION_PUBLIC_KEY_HEX.length
    }));
    return { ok: false, error: "telegram_signature_validation_failed" };
  }
}

function corsPreflight(request, allowedOrigin) {
  const origin = request.headers.get("Origin");
  if (!origin || origin !== allowedOrigin) {
    return new Response(null, { status: 403 });
  }

  const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") || "")
    .toLowerCase()
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  const allowedHeaders = new Set(["content-type", "x-telegram-init-data", "x-initdata-sha256"]);
  if (requestedHeaders.some(header => !allowedHeaders.has(header))) {
    return new Response(null, { status: 403 });
  }

  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": allowedOrigin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, X-Telegram-Init-Data, X-InitData-SHA256",
      "access-control-max-age": "600",
      "vary": "Origin"
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const allowedOrigin = env.ALLOWED_ORIGIN;

    if (!allowedOrigin) {
      return json({ ok: false, error: "bridge_not_configured" }, 503);
    }

    const origin = request.headers.get("Origin");
    if (origin !== allowedOrigin) {
      return json({ ok: false, error: "origin_not_allowed" }, 403);
    }

    if (request.method === "OPTIONS") {
      return corsPreflight(request, allowedOrigin);
    }

    if (url.pathname !== "/api/handoff" || request.method !== "POST") {
      return json({ ok: false, error: "not_found" }, 404, allowedOrigin);
    }

    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()
        !== "application/json") {
      return json({ ok: false, error: "application_json_required" }, 415, allowedOrigin);
    }

    const maxBodyBytes = Number(env.MAX_BODY_BYTES || DEFAULT_MAX_BODY_BYTES);
    const contentLengthText = request.headers.get("Content-Length");
    const contentLength = contentLengthText === null ? null : Number(contentLengthText);

    if (!Number.isSafeInteger(maxBodyBytes) ||
        maxBodyBytes < 1024 ||
        maxBodyBytes > 4_000_000) {
      return json({ ok: false, error: "invalid_bridge_size_configuration" }, 500, allowedOrigin);
    }

    if (contentLengthText !== null &&
        (!/^\d+$/.test(contentLengthText) ||
         !Number.isSafeInteger(contentLength) ||
         contentLength < 2 ||
         contentLength > maxBodyBytes)) {
      return json({ ok: false, error: "request_body_too_large_or_invalid" }, 413, allowedOrigin);
    }

    if (!request.body) {
      return json({ ok: false, error: "request_body_required" }, 400, allowedOrigin);
    }

    if (!env.TBC_SUBMIT_WEBHOOK_URL) {
      return json({ ok: false, error: "tbc_receiver_not_configured" }, 503, allowedOrigin);
    }

    let target;
    try {
      target = new URL(env.TBC_SUBMIT_WEBHOOK_URL);
    } catch {
      return json({ ok: false, error: "invalid_tbc_receiver_configuration" }, 500, allowedOrigin);
    }

    if (target.protocol !== "https:") {
      return json({ ok: false, error: "tbc_receiver_must_use_https" }, 500, allowedOrigin);
    }

    const auth = await validateTelegramInitData(
      request.headers.get("X-Telegram-Init-Data"),
      request.headers.get("X-InitData-SHA256")
    );

    if (!auth.ok) {
      return json({ ok: false, error: auth.error }, 401, allowedOrigin);
    }

    try {
      let streamedBytes = 0;
      const boundedBody = request.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          streamedBytes += chunk.byteLength;
          if (streamedBytes > maxBodyBytes) {
            throw new Error("request_body_too_large");
          }
          controller.enqueue(chunk);
        }
      }));

      if (!env.BRIDGE_SHARED_SECRET || env.BRIDGE_SHARED_SECRET.length < 32) {
        return json({ ok: false, error: "bridge_auth_not_configured" }, 503, allowedOrigin);
      }

      const bridgeTimestamp = String(Math.floor(Date.now() / 1000));
      const bridgeNonce = crypto.randomUUID();
      const bridgeMessage = auth.userId + "\\n" + bridgeTimestamp + "\\n" + bridgeNonce;
      const bridgeMessageSha256 = await sha256Hex(bridgeMessage);
      const bridgeSignature = await signBridgeRequest(
        env.BRIDGE_SHARED_SECRET,
        auth.userId,
        bridgeTimestamp,
        bridgeNonce
      );

      const upstream = await fetch(target.toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "accept": "application/json",
          "X-B2T-Bridge-User": auth.userId,
          "X-B2T-Bridge-Timestamp": bridgeTimestamp,
          "X-B2T-Bridge-Nonce": bridgeNonce,
          "X-B2T-Bridge-Signature": bridgeSignature,
          "X-B2T-Bridge-Message-SHA256": bridgeMessageSha256
        },
        body: boundedBody,
        redirect: "manual"
      });

      const responseHeaders = new Headers({
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "access-control-allow-origin": allowedOrigin,
        "vary": "Origin"
      });

      const upstreamType = upstream.headers.get("Content-Type");
      if (upstreamType) responseHeaders.set("content-type", upstreamType);

      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders
      });
    } catch (error) {
      if (error && error.message === "request_body_too_large") {
        return json({ ok: false, error: "request_body_too_large" }, 413, allowedOrigin);
      }
      return json({ ok: false, error: "tbc_upstream_unavailable" }, 502, allowedOrigin);
    }
  }
};
