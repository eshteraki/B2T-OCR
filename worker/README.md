# B2T-OCR Usage Worker

## Purpose

This Worker records browser-side OCR activity in the existing Cloudflare D1 database. OCR inference remains in the visitor's browser; image files are not uploaded to this Worker.

## Endpoints

- `GET /health`: reports whether the D1 binding is configured.
- `POST /api/usage`: accepts one usage event and inserts it into `usage_events`.
- `OPTIONS`: CORS preflight.

The D1 binding name is `DB`. The database is configured in `wrangler.toml`.

## Event lifecycle

The browser integration page sends telemetry asynchronously so a slow usage API does not hold up local OCR startup. Telemetry requests are aborted after five seconds, and terminal events use the Fetch keepalive option where supported.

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

## API validation

The Worker validates the request body size, JSON structure, event type, identifiers, status length, numeric ranges, and details size. Malformed JSON and invalid payloads receive client errors. Internal database error details are logged server-side and are not returned to callers.

The test suite covers health, missing database binding, CORS preflight, malformed/oversized payloads, invalid payload values, valid insertion, duplicate event idempotency, NULL minute/day windows, and generic database failure responses.

## Security note — production blocker

The current usage endpoint is write-only and accepts browser telemetry without authentication. CORS is not authentication: non-browser clients can call the endpoint directly, and an Origin header can be forged. Events are client-reported and must be treated as analytics, not tamper-proof billing records.

Before production, add server-verified anti-abuse validation such as Cloudflare Turnstile. The Turnstile secret must be stored as a Worker secret and verified by the Worker; never put the secret in browser JavaScript. No consumption cap or user/global quota should be introduced as part of this protection.

## Deployment status

The Worker and the separate `integration-test.html` page have been prepared in the repository. **They have not been deployed.** The existing main page and the original `paddleocr-test.html` remain unchanged.
