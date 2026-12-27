# B2T-OCR Telegram Publisher (isolated test implementation)

This is a separate Cloudflare Worker. It does not modify the OCR telemetry Worker and is not deployed by this change.

## Fixed controls
- Destination is hard-coded as \`@forward2groups\`; browser requests cannot select a destination.
- Only Telegram user ID and private chat ID \`7417918029\` may approve/reject.
- Bot token and webhook secret are Worker secrets, never browser assets.
- Direct \`POST /api/publish\` is disabled.
- A preview is delivered privately before an approval callback can publish.
- Atomic D1 status transition prevents a second callback from claiming the same job.
- An ambiguous Telegram send is marked \`unknown\` and is never automatically retried.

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
## Local browser-only authentication test

After pulling this branch, run `node .\\preview-browser-proxy.mjs` from this directory and open `http://localhost:4173`. The helper serves the publisher test page locally and proxies only `GET /health`, `GET /api/auth/session`, `POST /api/auth/login`, and `POST /api/auth/logout` to the isolated Preview Worker. It pins the upstream Origin to the configured GitHub Pages origin so the Worker allowlist remains unchanged.

The local helper deliberately blocks `POST /api/publish-preview`, `POST /api/telegram/webhook`, and `/api/publish`. The publish button is also kept disabled in the locally served page. The helper listens only on `127.0.0.1`; it is not a public deployment and does not change GitHub Pages, Production, Worker configuration, or Telegram settings.
