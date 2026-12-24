# B2T-OCR Telegram Publisher Design

Status: implementation design only; no deployment or live Telegram publishing.
Branch: feature/telegram-publisher

## Confirmed test destination
- Telegram channel: https://t.me/forward2groups
- Telegram chat target: @forward2groups
- This is the explicitly selected test destination.
- Production destination is not in scope for this implementation.

## Separation from OCR telemetry
- Keep the existing `b2t-ocr-quota-worker` and its D1 telemetry API unchanged.
- Implement the publisher as a separate Cloudflare Worker with its own Wrangler configuration, secrets, routes, and tests.
- Never put a Telegram bot token in browser code, HTML, Git history, or client-visible configuration.
- Do not reuse telemetry Turnstile sessions as publishing authorization.

## Browser-to-publisher contract
The browser sends a request only after the user presses the final "Send to Telegram" action.
The request contains:
- a client-generated idempotency key (UUID);
- the selected original image as multipart binary data;
- the final user-reviewed caption;
- an authenticated publisher session/proof.

The server must:
- enforce a strict request-size limit before buffering the body;
- accept only the configured destination `@forward2groups` (never a client-supplied arbitrary chat_id);
- validate image MIME type by inspecting bytes, not trusting the filename or browser MIME claim;
- enforce Telegram photo and caption limits;
- validate authorization independently of Turnstile;
- use a server-side bot token secret;
- record idempotency state before calling Telegram and prevent duplicate sends;
- distinguish confirmed success, confirmed failure, and unknown outcome after timeout;
- return the Telegram message identifier and canonical post URL only on confirmed success;
- never retry an unknown outcome blindly.

## Authorization gate — unresolved before live publishing
Turnstile is anti-automation, not proof that the requester is the owner/operator.
Before implementation is enabled for live sends, select and configure one of:
1. Cloudflare Access protecting the publisher endpoint/UI, with an explicit allowlist of the operator identity; or
2. a separate authenticated operator sign-in/session mechanism with server-side verification and expiry.

Do not ship a shared secret in the HTML/JavaScript. Do not treat an unguessable endpoint URL as authorization.

## Telegram prerequisites
- Confirm which bot account will publish.
- Confirm that the bot is an administrator in `@forward2groups` and has permission to post messages.
- Store the bot token only as a Worker secret (for example `TELEGRAM_BOT_TOKEN`).
- Configure the destination as a server-side constant/secret (for example `TELEGRAM_TEST_CHAT_ID=@forward2groups`); reject any client attempt to override it.
- Do not perform a live send until the user separately approves the first test post.

## Suggested endpoints
- `GET /health`: non-sensitive service/configuration health only; never expose secret values.
- `POST /api/publish`: authenticated multipart request; fixed test destination.
- Optional authenticated `GET /api/publish-status/:idempotencyKey`: resolve in-progress/unknown state without sending again.

## Delivery state machine
- `accepted`: validated and durably recorded; Telegram call not yet confirmed.
- `sending`: Telegram request in progress.
- `sent`: Telegram confirmed success; persist message_id and canonical URL.
- `failed`: Telegram definitively rejected the request; retain browser draft for correction/retry.
- `unknown`: timeout or connection loss where Telegram may have accepted the post; require status/reconciliation and never blindly resend.

## Required tests before any deployment
- authorization absent, expired, invalid, and unauthorized operator;
- Turnstile success without operator authorization is rejected;
- wrong origin and unsupported method;
- wrong destination override is rejected;
- oversized body and invalid/mismatched image bytes;
- empty/oversized caption;
- duplicate idempotency key sends at most once;
- Telegram definite rejection retains a retryable draft;
- simulated timeout enters unknown state and does not auto-resend;
- success returns message_id and canonical URL;
- no bot token in client bundle, responses, logs, or repository.

## Explicit release boundaries
- Work on this branch only.
- No merge, production deployment, or live Telegram post without separate explicit approval.
