# B2T-OCR Telegram Publisher (isolated Preview Worker)

This is a separate Cloudflare Worker named `b2t-ocr-publisher-preview`. It does not modify the OCR telemetry Worker or the production OCR service.

## Preview-only controls

- The administrator ID is fixed in Worker code as `7417918029`; browser requests cannot choose a recipient, group, or channel.
- `POST /api/test-preview` sends exactly one image and caption to the administrator's private Telegram chat.
- The test route requires an authenticated session and matching CSRF token, validates image type and size, and applies a 30-second per-session cooldown.
- The test route does not create a publication job, approval keyboard, webhook update, or channel post.
- `POST /api/publish-preview` and `POST /api/telegram/webhook` return `410` in this isolated Preview Worker.
- Direct `POST /api/publish` is disabled.
- Do not configure a Telegram webhook or a webhook secret for this test.
- The Telegram bot token is a Worker secret. Never put it in browser assets, source control, or chat.

## Hosting the mobile test page

The Worker serves `publisher-test/index.html` as a Cloudflare Static Asset using the `[assets]` entry in `wrangler.toml`. Open the page directly at:

`https://b2t-ocr-publisher-preview.persia-m-e.workers.dev/`

The page uses `window.location.origin` as its API base and calls the same Worker over the same HTTPS origin. No Quick Tunnel, USB connection, shared Wi-Fi, or local browser proxy is needed for phone use. OCR remains in the browser and loads the Tesseract.js library and language data from the configured public CDNs.

The UI explicitly labels this action as an admin-only test preview. Sending from this page does not create an approval button and cannot publish to `@forward2groups`.

## Required bindings and secrets

- D1 binding `DB`, with `schema.sql` applied.
- KV binding `SESSIONS`.
- Dashboard variable `ALLOWED_ORIGIN=https://eshteraki.github.io` is retained for the optional local development proxy. The Worker also permits same-origin API requests from its own `workers.dev` origin.
- Secrets: `TELEGRAM_BOT_TOKEN` and `OPERATOR_ACCESS_KEY_HASH`. Existing legacy operator secrets may remain present; do not delete them during this test.

Operator authentication uses a cryptographically random 256-bit access key rather than a human-chosen password. Generate it locally with `node generate-operator-access-key.mjs`. The script prints `OPERATOR_ACCESS_KEY` (43-character base64url) and its SHA-256 digest `OPERATOR_ACCESS_KEY_HASH` (43-character base64url). Store only the digest as the Worker secret `OPERATOR_ACCESS_KEY_HASH`; keep the access key private and enter it in the login form. Never send the key or digest to chat or commit either value.

## API

- `POST /api/auth/login` accepts JSON `{"password":"..."}`; returns a CSRF token and secure HttpOnly session cookie.
- `GET /api/auth/session` returns the current session and CSRF proof.
- `POST /api/auth/logout` revokes the session.
- `POST /api/test-preview` accepts multipart fields `caption` and `image`; requires the session cookie and `X-CSRF-Token`.
- `POST /api/publish-preview` is disabled with HTTP `410`.
- `POST /api/telegram/webhook` is disabled with HTTP `410`.
- `POST /api/publish` is disabled with HTTP `410`.
- `GET /health` is the health check.

The browser submits only the final main image and final caption. OCR reference images and price crops are not sent as Telegram media. Price remains manually entered.

## Local development

The existing `preview-browser-proxy.mjs` helper can still be used for local desktop-only development. It is not required for mobile testing now that the page is hosted directly by the Preview Worker. Do not expose the local proxy over plain HTTP on a LAN, and do not use a public Quick Tunnel for administrator credentials.

The bot must be started by the administrator in its private chat before the first test send. This isolated test does not require the bot to be an administrator in `@forward2groups`, because it never posts to that channel.

Automated route tests cover access-key login, session and CSRF validation, private admin-only photo delivery (mocked; no live Telegram request), rate limiting, and channel/webhook isolation. A real private test message is sent only after the administrator explicitly approves that separate test action.
