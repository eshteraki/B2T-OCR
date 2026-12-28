# B2T-OCR Telegram Publisher (isolated test implementation)

This is a separate Cloudflare Worker. It does not modify the OCR telemetry Worker and is not deployed by this change.

## Fixed controls
- Destination and administrator are hard-coded; browser requests cannot select another chat or channel.
- The current Preview test route sends one photo and caption only to the administrator's private chat `7417918029`.
- The test route requires an authenticated session and matching CSRF token, validates image type/size, and applies a 30-second per-session cooldown.
- The Preview test route does not create a publication job, approval keyboard, webhook update, or channel post.
- `POST /api/publish-preview` and `POST /api/telegram/webhook` return `410` in this isolated Preview Worker.
- Direct `POST /api/publish` is disabled.
- The Telegram bot token is a Worker secret and must never be embedded in browser assets or sent in chat.

## Required bindings
- D1 binding \`DB\`, with \`schema.sql\` applied.
- KV binding \`SESSIONS\`.
- Variables: \`ALLOWED_ORIGIN=https://eshteraki.github.io\`.
- Secrets: \`TELEGRAM_BOT_TOKEN\`, \`TELEGRAM_WEBHOOK_SECRET\`, \`OPERATOR_ACCESS_KEY_HASH\`.

Operator authentication uses a cryptographically random 256-bit access key rather than a human-chosen password. Generate it locally with `node generate-operator-access-key.mjs`. The script prints `OPERATOR_ACCESS_KEY` (43-character base64url) and its SHA-256 digest `OPERATOR_ACCESS_KEY_HASH` (43-character base64url). Store only the digest as the Worker secret `OPERATOR_ACCESS_KEY_HASH`; keep the access key private and enter it in the existing login form. Because the key has 256 bits of random entropy, the Worker verifies its SHA-256 digest directly without PBKDF2. Never send the key or digest to chat or commit either value.

## API
- \`POST /api/auth/login\` JSON \`{"password":"..."}\`; returns CSRF token and secure HttpOnly cookie.
- \`GET /api/auth/session\` returns the current session and CSRF proof.
- \`POST /api/auth/logout\` revokes the session.
- \`POST /api/publish-preview\` multipart fields: \`caption\`, \`idempotency_key\` (UUID), \`image\`; requires cookie and \`X-CSRF-Token\`.
- \`POST /api/telegram/webhook\` Telegram callback endpoint; validates \`X-Telegram-Bot-Api-Secret-Token\`.
- \`GET /health\` health check.

The isolated browser test page is `publisher-test/index.html`. Its `PUBLISHER_API_BASE` constant is intentionally empty until the Worker is provisioned; set it to the final Worker origin in a later, separately approved test-page update.

The browser must submit only the final main image and final caption. OCR reference images and price crops are not sent as the post media.

## Important implementation notes
- Configure Telegram webhook only after separate approval.
- The bot must be started by the admin in private chat and have posting permission in \`@forward2groups\`.
- Telegram Bot API photo captions are limited to 1024 characters after entity parsing; this implementation rejects longer captions.
- Sessions use `Secure; HttpOnly; SameSite=None` because the current GitHub Pages and `workers.dev` origins are cross-site. Some browsers may block third-party cookies; a same-site custom domain is preferred for reliable browser sessions.

This is a first isolated implementation. Automated route tests exist, but a full security review, browser/device verification, Telegram bot permission check, dedicated Cloudflare resources, and configuration are still required before activation.
- No live Telegram publishing is enabled by this repository change.
## Local and mobile preview-only test

After pulling this branch, run `node .\\preview-browser-proxy.mjs` from this directory and open `http://localhost:4173`. The helper serves the publisher test page locally and proxies only `GET /health`, the auth/session routes, and `POST /api/test-preview` to the isolated Preview Worker. It pins the upstream Origin to the configured GitHub Pages origin so the Worker allowlist remains unchanged.

The local page rewrites its send button to a clearly labelled **admin-only test preview** action. It sends one image and caption to the configured administrator's private Telegram chat. The Worker test route requires an authenticated session and CSRF token, validates image type and size, and applies a short per-session cooldown. It does not create a publication job, approval keyboard, or channel post.

The preview Worker explicitly returns `410` for `POST /api/publish-preview` and `POST /api/telegram/webhook`; direct `/api/publish` also remains disabled. No webhook secret should be configured for this test.

For phone testing, stop LAN mode and bind the local helper to `127.0.0.1`. Use a temporary HTTPS Quick Tunnel with email one-time-PIN protection: `cloudflared tunnel --url http://127.0.0.1:4173 --allowed-mail you@example.com` (replace the address locally; do not share it in chat). Email protection requires cloudflared 2026.9.2 or later. Keep the generated URL private and stop the tunnel when finished. Quick Tunnels are temporary test infrastructure, not the final hosting arrangement. The local helper does not modify GitHub Pages or the Production Worker.
