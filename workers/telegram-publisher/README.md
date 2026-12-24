# B2T Telegram Publisher Worker

Independent Worker for the explicitly approved test channel `@forward2groups`. It does not modify the OCR telemetry Worker.

## Required bindings and secrets

Bindings:
- KV namespace `AUTH_KV` dedicated to session storage/revocation.
- D1 table `auth_rate_limits` (created by `schema.sql`) provides atomic login counters; KV counters are deliberately not used for rate limiting.
- D1 database `PUBLISH_DB` dedicated to idempotency/delivery records. Apply `schema.sql`.

Non-secret variable:
- `ALLOWED_ORIGIN`: exact HTTPS origin of the browser app (scheme + host + optional port; no path).

Worker secrets:
- `TELEGRAM_BOT_TOKEN`: token for `@B2T_OCR_create_post`.
- `ADMIN_PASSWORD_SALT`: base64-encoded random salt (at least 16 bytes).
- `ADMIN_PASSWORD_HASH`: base64 PBKDF2-HMAC-SHA-256 hash of the admin password, 32 bytes, 600,000 iterations.
- `AUTH_VERSION`: rotate this value to revoke all existing sessions.

Generate the password salt/hash locally with `node generate-admin-credentials.mjs` from this directory. The script requires Node.js and a password of at least 16 characters. Password input is hidden while typing. Copy the two generated values directly into Cloudflare Worker Secrets. Never send the plaintext password to ChatGPT or commit the generated values.

## Endpoints

- `GET /health`
- `POST /api/login` JSON `{"password":"..."}`
- `GET /api/session`
- `GET /api/publish-status/:idempotencyKey` (authenticated status lookup; never resends)
- `POST /api/logout`
- `POST /api/publish` multipart fields: `photo`, `caption`, `idempotencyKey`; include `X-CSRF-Token`.

Sessions use Secure/HttpOnly/SameSite=Strict cookies, eight-hour expiry, KV-backed revocation and CSRF proof. Multipart uploads are read through a bounded stream (10 MiB maximum), so the browser does not need to provide a Content-Length header. Login attempts use atomic D1 fixed-window counters: eight attempts per IP per 15 minutes and sixty attempts globally per minute.

## Safety status

This is an implementation scaffold, not deployment approval. Do not deploy or send a Telegram post until configuration, tests, and an explicit separate user approval are complete. Delivery status `unknown` must never be automatically retried. A stale `sending` row older than 90 seconds is surfaced as `unknown` by status lookup; this is a conservative ambiguity marker, not proof of Telegram delivery.
