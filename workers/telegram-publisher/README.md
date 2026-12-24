# B2T Telegram Publisher Worker

Independent Worker for the explicitly approved test channel `@forward2groups`. It does not modify the OCR telemetry Worker.

## Required bindings and secrets

Bindings:
- KV namespace `AUTH_KV` dedicated to sessions and login rate limits.
- D1 database `PUBLISH_DB` dedicated to idempotency/delivery records. Apply `schema.sql`.

Non-secret variable:
- `ALLOWED_ORIGIN`: exact HTTPS origin of the browser app (scheme + host + optional port; no path).

Worker secrets:
- `TELEGRAM_BOT_TOKEN`: token for `@B2T_OCR_create_post`.
- `ADMIN_PASSWORD_SALT`: base64-encoded random salt (at least 16 bytes).
- `ADMIN_PASSWORD_HASH`: base64 PBKDF2-HMAC-SHA-256 hash of the admin password, 32 bytes, 600,000 iterations.
- `AUTH_VERSION`: rotate this value to revoke all existing sessions.

Generate the password salt/hash locally with `node generate-admin-credentials.mjs` from this directory. The script requires Node.js and a password of at least 16 characters. Input is visible while typing; run it in a private local terminal. Copy the two generated values directly into Cloudflare Worker Secrets. Never send the plaintext password to ChatGPT or commit the generated values.

## Endpoints

- `GET /health`
- `POST /api/login` JSON `{"password":"..."}`
- `GET /api/session`
- `GET /api/publish-status/:idempotencyKey` (authenticated status lookup; never resends)
- `POST /api/logout`
- `POST /api/publish` multipart fields: `photo`, `caption`, `idempotencyKey`; include `X-CSRF-Token`.

Sessions use Secure/HttpOnly/SameSite=Strict cookies, eight-hour expiry, KV-backed revocation and CSRF proof. Login attempts are limited per source IP.

## Safety status

This is an implementation scaffold, not deployment approval. Do not deploy or send a Telegram post until configuration, tests, and an explicit separate user approval are complete. Delivery status `unknown` must never be automatically retried.
