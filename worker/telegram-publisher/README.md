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
- Secrets: \`TELEGRAM_BOT_TOKEN\`, \`TELEGRAM_WEBHOOK_SECRET\`, \`OPERATOR_PASSWORD_SALT\`, \`OPERATOR_PASSWORD_HASH\`.

Password verifier format: base64-encoded random salt (at least 16 bytes) and base64-encoded PBKDF2-HMAC-SHA-256 output (32 bytes), 600,000 iterations. Generate locally with `node generate-password-hash.mjs`; the prompt is visible while typing. Do not send the password to chat or commit either output value.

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