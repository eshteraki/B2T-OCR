# B2T-OCR Usage Worker

## Purpose

This Worker records browser-side OCR activity in the existing Cloudflare D1 database. OCR inference remains in the visitor's browser; image files are not uploaded to this Worker.

## Endpoints

- `GET /health`: reports database and security configuration status.
- `POST /api/session`: verifies a Turnstile token with Cloudflare and issues a short-lived signed session token bound to one OCR `request_id`.
- `POST /api/usage`: accepts a usage event only when its signed session token is valid and bound to that same `request_id`.
- `OPTIONS`: CORS preflight for explicitly allowed browser origins.

The D1 binding name is `DB`. The database is configured in `wrangler.toml`.

## Security configuration required before deployment

Set these Worker environment values/secrets:

- `ALLOWED_ORIGINS` (non-secret variable): comma-separated exact origins, initially `https://eshteraki.github.io`. Do not include URL paths. When the custom domain is connected later, append its exact HTTPS origin.
- `TURNSTILE_ALLOWED_HOSTNAMES` (non-secret variable): comma-separated hostnames, initially `eshteraki.github.io`. When the custom domain is connected later, append its hostname.
- `TURNSTILE_SECRET_KEY` (Worker secret): the secret key from the Turnstile widget. Never put this value in HTML, JavaScript, GitHub, or chat.
- `TELEMETRY_SESSION_SECRET` (Worker secret): a separate high-entropy random secret used to sign short-lived telemetry session tokens. Never put this value in browser code or version control.

The public Turnstile sitekey belongs in `integration-test.html` as `TURNSTILE_SITE_KEY`. It is designed to be public. The current sitekey has been configured for the `eshteraki.github.io` hostname.

The Turnstile widget must use the action `b2t_ocr_usage`. The Worker verifies the token server-side and checks both the returned action and hostname. A successful challenge creates a signed session token valid for 30 minutes and bound to one OCR request ID. Each event in that batch reuses the signed session token; the single-use Turnstile token itself is never reused.

## Event lifecycle

The browser integration page sends telemetry asynchronously so the usage API does not control OCR processing. If Turnstile is unavailable, unconfigured, or rejected, OCR continues locally and telemetry for that batch is skipped.

The browser integration page currently emits:

- `reserved`: the user started an OCR batch. This is an activity marker only; it does not reserve tokens or enforce a quota.
- `sent`: the local OCR engine initialized and processing began.
- `completed`: at least one selected image completed; details indicate partial failures.
- `failed`: engine initialization failed or all selected images failed.
- `unknown`: the page was closed before a terminal event could be sent.
- `released`: accepted by the API for a future explicit cancellation/release flow.

No per-user or service-wide consumption limits are implemented. The minute/day window columns remain NULL.

## Token accounting

PaddleOCR currently runs locally in the browser. It does not make an LLM token-metered inference request, so the browser records estimated and reserved token counts as zero and actual token counts as NULL. Do not interpret these fields as model-token billing.

## API validation and abuse resistance

The Worker:

- Requires an exact allowed `Origin` for browser POST requests and CORS preflight. This is defense in depth, not authentication.
- Requires a server-verified Turnstile token to create a telemetry session.
- Verifies Turnstile `success`, `action`, and `hostname` using Cloudflare Siteverify.
- Signs a short-lived session token with HMAC-SHA-256 and binds it to a single OCR request ID.
- Requires that signed token for every event and rejects modified, expired, or cross-request tokens.
- Validates request body size, JSON structure, event type, identifiers, status length, numeric ranges, and details size.
- Uses `INSERT OR IGNORE` so repeated event IDs are idempotent.

CORS alone is not authentication; non-browser clients can forge an Origin header. Turnstile and the signed session token materially raise the bar for automated fake submissions, but this remains client-reported analytics, not tamper-proof billing or proof that OCR actually ran. A person or bot able to obtain a valid challenge can still submit fabricated event details within that session's lifetime. Do not use these records as billing evidence.

## Tests

Run:

```sh
node --check worker/index.js
node worker/test.mjs
```

The test suite covers allowed/blocked origins, missing security configuration, Turnstile success/failure/upstream outage, session issuance, request-bound session validation, token tampering, valid insertion, duplicate event idempotency, NULL minute/day windows, invalid payload values, and generic database failure responses.

## Deployment status

The Turnstile integration is prepared on the separate `security/turnstile-telemetry` branch and its automated validation has passed. The Worker and integration test page have **not** been deployed. The existing `main` branch, main OCR page, and original `paddleocr-test.html` remain unchanged.
