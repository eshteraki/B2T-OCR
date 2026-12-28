# Zero-Cost Mini App ↔ TBC Bridge Design

Updated: 2026-12-28
Repository: `eshteraki/B2T-OCR`
Branch: `feature/unified-mobile-miniapp`

## Objective

Connect the existing mobile-first Mini App to `@B2T_OCR_create_post` while keeping the Mini App open during submission and later status checks. TBC remains the authority for ad workflow state and admin decisions. The bridge only authenticates, transports, and relays.

## Verified image transport probe

Separate TBC webhook commands successfully accepted Base64 PNG JSON bodies, decoded them to in-memory bytes, checked the PNG signature, sent them with `bot.sendPhoto`, and returned success:

- 117,679 decoded bytes — success.
- 576,992 decoded bytes — success.
- 1,194,272 decoded bytes — success.

The largest value is a successfully tested sample, not a guaranteed maximum. No further size probe is planned per the user's decision.

## Candidate bridge platform: a new Cloudflare Worker on Free

Current official documentation (checked 2026-12-28):
- Workers Free: 100,000 requests/day and 10 ms CPU per HTTP request.
- Worker memory: 128 MB.
- Free-zone incoming request body limit: 100 MB.
- Workers Free usage is distinct from the Workers Paid plan; the published Paid plan has a minimum monthly charge. Do not select or enable it.
- Cloudflare Secrets are intended for sensitive tokens and are not exposed as plaintext in the dashboard after creation.

Sources:
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.cloudflare.com/workers/configuration/secrets/

## Account-specific constraints

The user's Cloudflare account previously showed:
- Account subdomain: `persia-m-e.workers.dev`.
- Existing Worker `b2t-ocr-quota-worker`.
- Existing Worker `cool-rice-30dc`.
- Existing D1 database `b2t-ocr-usage`.

Do not modify, repurpose, overwrite, or deploy to either existing Worker or the existing D1 database for this integration. The user previously required explicit separate permission before creating/changing Cloudflare settings, deploying, enabling webhooks, or publishing to Telegram. The user inspected Billing → Subscriptions and saw Workers Paid as an available upgrade, not an active subscription. The user also inspected Workers & Pages → Settings → Limits and saw resource counts below displayed caps. The official Workers Limits page was reviewed: Free allows 100,000 requests/day, 10 ms CPU/request, 128 MB memory, and 50 subrequests/invocation; Free-zone request body maximum is 100 MB. This does not establish payment-method status, spending-limit configuration, or guarantee that no other account-level charge is possible.

If deployment is later explicitly authorized, create a completely separate Worker with a new name. Before deploying, inspect the account plan and billing controls. If the account is on a paid plan or the Free-only condition cannot be established, stop. Do not add a card, enable Paid, request a limit increase, or configure automatic upgrades. Design the app to fail closed when Cloudflare's Free quota is exhausted (Cloudflare documents Error 1027 at the daily request limit).

## Proposed request path

1. The Mini App sends `Telegram.WebApp.initData` in a request header and sends the ad payload as the request body.
2. A new stateless Worker validates Telegram's third-party Mini App Ed25519 `signature` using the bot ID and Telegram's public key, checks `auth_date` freshness, and verifies the authorized Telegram user ID. No bot token is placed in the Worker.
3. The Worker enforces method, exact allowed origin, content type, declared/streamed body size, and a conservative configured image payload ceiling.
4. The Worker streams the request body directly to a server-side TBC webhook URL held in a separate secret. It must not parse, Base64-decode, store, resize, or log the image.
5. The TBC command validates the JSON schema and image bytes, then owns all ad creation and workflow state.
6. The Worker returns the TBC webhook response to the Mini App after filtering unsafe headers and adding the exact CORS response headers.
7. Status and admin actions use separately authorized endpoints/commands. Every admin action is re-authorized inside TBC.

## Free CPU design

The Free plan's 10 ms CPU limit makes full JSON parsing, Base64 decoding, image manipulation, or repeated buffering inside the Worker unsuitable. The Worker uses Web Crypto for Ed25519 validation and HMAC signing, then streams the body without reading it into memory. The isolated Wrangler config now pins `cpu_ms = 10` and has no KV/D1/R2/DO/Queue/Container bindings. Branch CI validates syntax, request rejection paths, the Mini App script, and this Free-tier config. A local/production-compatible CPU measurement and controlled end-to-end test are still outstanding.

Cross-origin browser calls may require an OPTIONS preflight. The Worker must answer OPTIONS without invoking TBC, allow only the exact GitHub Pages origin, and permit only the required method and headers. Count preflight calls against the Free daily request budget.

## Secrets and revocation

Required Worker secret (name only; never commit its value):
- `TBC_SUBMIT_WEBHOOK_URL`: newly generated webhook URL for the final submit receiver.

No bot token is required by the bridge because Telegram documents Ed25519 validation for third parties using the bot ID and public key. A webhook URL that has previously been pasted into a chat is considered exposed and must not be reused for the final integration. Generate a fresh URL only after the final TBC receiver command is defined. Never write the URL to this repository, frontend JavaScript, logs, screenshots, or chat messages.

## TBC workflow gap

The reviewed JSON Commands Only export for `@B2T_OCR_create_post` did not contain the final submission receiver, admin review, approve, reject, publish, or status commands. Existing `/start`, `*`, `/finish_main_photos`, `ReadMe`, and `finish_album` must remain untouched.

The next bot-side implementation must add independent commands with a documented payload/state contract. The exact destination chat, review message layout, and publish behavior must be grounded in this bot's intended test/production destinations before any publishing command is enabled. The admin ID for this bot is `102875502`; do not substitute IDs belonging to other bots.

## Idempotency and temporary data

- Require a client-generated opaque `request_id` and reject duplicates in TBC before creating another draft.
- Do not persist the image in Worker storage, KV, D1, or R2 for this initial relay.
- TBC should retain only what its workflow requires; image retention and cleanup must be explicit.
- Retries must return the existing request state, not create duplicate review posts.
- On any quota, authentication, body-size, schema, or upstream failure, return a clear error and do not silently fall back to another paid service.

## No-action boundary

This document and any Worker source prepared in this branch are design artifacts only. No Cloudflare Worker has been created or deployed; no existing Worker, D1 database, BotFather setting, live TBC workflow command, production webhook, or Telegram publication has been changed. A separate explicit approval is required before deployment or any live configuration change.
