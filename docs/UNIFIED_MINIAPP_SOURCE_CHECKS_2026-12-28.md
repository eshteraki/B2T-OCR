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
- Content-Length is optional; when present it must contain decimal digits and fit the configured ceiling; actual streamed bytes are independently counted.
- Follow-up correction: fixed the decimal-digit regular expression so ordinary numeric Content-Length values are accepted. Source syntax and regression tests still need to be rerun after this correction.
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
- Worker Free CPU usage for Ed25519 verification (10 ms/request limit; runtime measurement still required).
- Worker runtime compatibility and streaming behavior under the actual Cloudflare Workers runtime.
- Cloudflare account plan/billing controls: dashboard Subscriptions showed Workers Paid as an available upgrade, not an active subscription; account-specific spending-limit/payment configuration remains unchecked.
- Official Workers Limits page reviewed by the user: Free = 100,000 requests/day, 10 ms CPU/request, 128 MB memory, 50 subrequests/invocation; incoming body limit depends on zone plan (Free = 100 MB). These are product limits, not proof of account-specific spend settings.
- Worker deployment, real Telegram Mini App, and Android/iOS device tests.

## Safety boundary

These checks were source-level only. No Cloudflare Worker was created or deployed, no webhook URL was generated for the final receiver, no BotFather menu button was changed, and no existing TBC command or production destination was modified.


## Automated branch validation (2026-12-28)

- Added `.github/workflows/validate-unified-miniapp.yml` for the isolated development branch only; it does not deploy Pages or Cloudflare Workers.
- CI passed Worker syntax, 10 request-validation tests, and Mini App inline JavaScript syntax.
- The workflow additionally verifies the isolated Wrangler configuration pins the 10 ms Free CPU limit and has no persistent-service bindings. The follow-up run including the Free-tier config check also passed.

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
