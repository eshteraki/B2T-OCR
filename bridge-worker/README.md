# B2T-OCR Mini App Bridge Worker (source only)

This is an isolated, stateless relay prototype for the unified Telegram Mini App.

## Safety status

- Source only. It has **not** been deployed.
- Do not deploy this Worker without the user's separate explicit approval.
- Do not modify the existing Cloudflare Workers `cool-rice-30dc` or `b2t-ocr-quota-worker`.
- Do not use the existing D1 database for this bridge.
- The Worker must remain on Cloudflare Workers Free. Its Wrangler configuration explicitly pins `cpu_ms = 10` and has no KV, D1, R2, Durable Object, Queue, or Container bindings. Do not enable Workers Paid, add billing, request limit increases, or configure paid products.
- The Worker does not store image files or decode Base64.
- No bot token is required: the Worker uses Telegram's documented third-party Mini App Ed25519 signature validation with the public production key and bot ID.

## Required configuration

The Wrangler file sets only non-secret configuration:
- `ALLOWED_ORIGIN`: current GitHub Pages origin.
- `MAX_BODY_BYTES`: 2,000,000 bytes for the entire JSON request, not the binary image alone.

One secret is required after a final TBC receiver command exists:
- `TBC_SUBMIT_WEBHOOK_URL`: a newly generated TBC webhook URL. Never reuse a URL that has been pasted into a chat. Never commit or log this value.

The production TBC webhook URL is intentionally absent.

## Request contract

- `POST /api/handoff`
- `Origin` must exactly equal `ALLOWED_ORIGIN`.
- `Content-Type: application/json`
- `X-Telegram-Init-Data: <raw Telegram.WebApp.initData>`
- The body is passed through unchanged as a stream to the TBC webhook.
- The validated Telegram user must equal the configured manager ID in source.
- The TBC command must independently validate the body schema, file signature, size, request ID, and authorization/business rules.

## Important implementation notes

- The Worker handles CORS preflight without calling TBC.
- If Content-Length is present, it is checked before forwarding. A TransformStream also counts actual streamed bytes and aborts if the configured ceiling is exceeded. Confirm in a controlled test that an aborted oversized stream cannot create a partial TBC draft.
- Ed25519 validation is performed using Web Crypto, which Cloudflare Workers documents as supported.
- The request body is streamed; do not call `request.json()`, `request.text()`, or `request.arrayBuffer()` on the image payload.
- The Worker returns only a filtered subset of upstream headers and never logs request bodies, initData, secrets, or image data.
- TBC must enforce idempotency with `request_id`. The bridge does not provide durable deduplication.

## Automated checks

The branch CI workflow runs JavaScript syntax validation, 10 request-validation tests, Mini App inline-script syntax validation, and checks that the isolated Wrangler configuration pins the 10 ms Free CPU limit without persistent-service bindings. These tests do not measure production Cloudflare CPU consumption or replace a controlled end-to-end test.

## Local checks before any deployment

1. Run syntax checks and unit tests locally.
2. Test Ed25519 validation against known Telegram Mini App test vectors.
3. Test OPTIONS and POST CORS behavior from the exact GitHub Pages origin.
4. Test body streaming and the 2,000,000-byte limit.
5. Test TBC response relay with a non-production receiver.
6. Verify account plan and Free quota/billing settings.
7. Obtain explicit user approval before any deployment or Cloudflare setting change.


## TBC `.env` configuration shape (placeholders only)

```python
BRIDGE_SHARED_SECRET = "GENERATE_A_RANDOM_SECRET_AT_LEAST_32_CHARACTERS"
IMAGE_DELIVERY_MODE = "photo"
MAX_IMAGE_BYTES = 1200000
# Leave undefined / disabled until the exact test group chat ID is confirmed.
# TEST_DESTINATION_CHAT_ID = -100...
```

The same random secret value must be entered as the Cloudflare Worker Secret `BRIDGE_SHARED_SECRET` and the TBC `.env` value. Generate it locally; never paste it into chat or commit it.
