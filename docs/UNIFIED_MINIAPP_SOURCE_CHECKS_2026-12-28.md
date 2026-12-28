# Unified Mini App / Bridge Source Checks

Date: 2026-12-28
Branch: `feature/unified-mobile-miniapp`

## Mini App `unified-miniapp/index.html`

- Inline JavaScript syntax parse: PASS.
- Duplicate HTML IDs: none.
- IDs referenced through the page's `$('...')` helper but missing from HTML: none.
- App version: `2026.12.28.02`.
- Bridge base URL: intentionally empty; live controls remain disabled.
- Image transfer client: sends `Telegram.WebApp.initData` in a request header and Base64 image bytes in the JSON body.
- Client image ceiling: 1,200,000 bytes.
- Allowed client MIME types: JPEG, PNG, WEBP.
- Category confirmation and Telegram caption-length checks are enforced before handoff.

## Cloudflare Worker `bridge-worker/src/index.js`

- JavaScript syntax parse: PASS.
- Streaming body ceiling: present.
- Content-Length is optional; when present it is validated, and actual streamed bytes are counted.
- Telegram Mini App Ed25519 initData verification: present.
- Manager ID check: `102875502`.
- Worker-to-TBC HMAC-SHA256 signature: present.
- Bot token: not present.
- TBC webhook URL: not present; supplied later only as a Cloudflare secret.
- Shared HMAC secret: not present; supplied later as a Cloudflare secret.
- CORS exact-origin checks: present.

## Not yet tested

- TPY runtime validation/execution of `miniapp_api`.
- TBC `Bot.saveData` image payload storage at the intended size.
- HMAC header casing and verification in a real TBC webhook call.
- Worker Free CPU usage for Ed25519 verification.
- Cloudflare account plan/billing controls.
- Worker deployment, real Telegram Mini App, and Android/iOS device tests.

## Safety boundary

These checks were source-level only. No Cloudflare Worker was created or deployed, no webhook URL was generated for the final receiver, no BotFather menu button was changed, and no existing TBC command or production destination was modified.


## Follow-up hardening (2026-12-28)

- TBC receiver now reads title-cased `X-B2T-Bridge-*` headers, matching the documented TBC webhook examples.
- TBC receiver adds a bounded 10-minute nonce cache (maximum 500 recent nonces); storage failure rejects the request.
- Worker `Content-Length` digit validation regex corrected to match decimal digits.
- Worker forwards title-cased `X-B2T-Bridge-*` headers.
- Official TBC 7.1.2 docs confirm `.env` injected globals, `libs.security.hmac_verify(secret, data, signature, algorithm="sha256")`, webhook `options.headers` / `options.json`, and in-memory byte upload APIs.

## Still not runtime-verified

- Nonce-cache atomicity under concurrent identical requests.
- TBC header casing as delivered by the live webhook runtime.
- End-to-end HMAC agreement between Worker and TPY.
- Worker runtime behavior / Free CPU budget / account billing settings.
