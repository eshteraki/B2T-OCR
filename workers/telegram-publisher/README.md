# B2T Telegram Publisher Worker

Independent Worker for the approved test group `@forward2groups`. It does not modify the OCR telemetry Worker.

## Approval flow

1. The browser sends the final caption, original post image, and optional price-crop image to `POST /api/publish-preview`.
2. The Worker sends the preview media privately to Telegram admin ID `7417918029`, then sends a separate approval message with **Approve and publish** / **Reject** buttons.
3. Only a callback from Telegram user ID `7417918029`, in that same private chat, can approve or reject the pending draft.
4. Approval atomically claims the D1 row before the Worker sends the media to the fixed destination `@forward2groups`.
5. Rejected, sent, failed, and unknown jobs cannot be approved a second time. An ambiguous Telegram timeout is marked `unknown` and is never retried automatically.

The destination and administrator are server-side constants. The browser cannot supply or override either value. The old direct endpoint `POST /api/publish` returns HTTP 410 and never sends anything.

## Required bindings and secrets

Bindings:
- KV namespace `AUTH_KV` dedicated to session storage/revocation.
- D1 binding `PUBLISH_DB` to a **dedicated** publisher database. Apply `schema.sql`; do not reuse the OCR telemetry database.

Non-secret variable:
- `ALLOWED_ORIGIN`: exact HTTPS origin of the browser app (scheme + host + optional port; no path).

Worker secrets:
- `TELEGRAM_BOT_TOKEN`: token for `@B2T_OCR_create_post`.
- `TELEGRAM_WEBHOOK_SECRET`: random secret used to authenticate Telegram webhook requests.
- `ADMIN_PASSWORD_SALT`: base64-encoded random salt (at least 16 bytes).
- `ADMIN_PASSWORD_HASH`: base64 PBKDF2-HMAC-SHA-256 hash of the admin password, 32 bytes, 600,000 iterations.
- `AUTH_VERSION`: rotate this value to revoke all existing sessions.

Generate the password salt/hash locally with `node generate-admin-credentials.mjs`. The script requires Node.js and a password of at least 16 characters. Password input is hidden while typing. Copy generated values directly into Cloudflare Worker Secrets. Never send the plaintext password to ChatGPT or commit generated values.

## Telegram prerequisites

- The bot must be able to send a private message to admin ID `7417918029`. The administrator must open the bot and press **Start** once before the first preview.
- The bot must be allowed to post in `@forward2groups`.
- Configure the Telegram webhook to `https://<publisher-worker-host>/telegram/webhook` with the same `TELEGRAM_WEBHOOK_SECRET` as Telegram's `secret_token`.
- The Worker token is server-side only. Never put it in browser code, HTML, GitHub, or chat.
- The test destination is fixed to `@forward2groups`; production destinations are out of scope.

## Endpoints

- `GET /health`
- `POST /api/login` JSON `{"password":"..."}`
- `GET /api/session`
- `GET /api/publish-status/:idempotencyKey` (authenticated status lookup; never resends)
- `POST /api/logout`
- `POST /api/publish-preview` multipart fields: `photo`, optional `pricePhoto`, `caption`, `idempotencyKey`; include `X-CSRF-Token`.
- `POST /telegram/webhook` Telegram callback updates only; requires `X-Telegram-Bot-Api-Secret-Token`.

Sessions use Secure/HttpOnly/SameSite=Strict cookies, eight-hour expiry, KV-backed revocation and CSRF proof. Multipart uploads are read through a bounded stream (10 MiB maximum); each image is limited to 9 MiB. Login attempts use atomic D1 fixed-window counters.

## Delivery status

- `preview_sending`: preview delivery is in progress.
- `pending_approval`: admin preview and approval controls are available.
- `publishing`: the manager approved and the Worker claimed the job.
- `sent`: Telegram confirmed publication.
- `rejected`: the manager rejected the draft.
- `failed`: Telegram definitively rejected a request.
- `unknown`: network or persistence ambiguity; manual reconciliation required; never resend automatically.

A stale `preview_sending` or `publishing` row older than 90 seconds is surfaced as `unknown`. This is a conservative ambiguity marker, not proof of Telegram delivery.

## Safety and release status

This is a code scaffold only. No Worker deployment, webhook setup, live Telegram preview, or group post has been performed. Do not deploy or send the first preview/post until configuration, tests, and separate explicit user approval are complete.
