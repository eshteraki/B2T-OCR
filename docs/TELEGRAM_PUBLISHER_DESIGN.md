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

## Operator authentication — approved approach
Use a separate password-based operator sign-in; Cloudflare Access is not required.

- Store only a password verifier (PBKDF2-HMAC-SHA-256 with a per-password random salt and a high iteration count) as Worker secrets/configuration. Never store or transmit the plaintext password after login, and never put it in HTML/JavaScript, Git history, URLs, logs, or responses.
- Login endpoint verifies the password in the Worker using constant-time comparison. Require HTTPS and enforce strict same-origin checks.
- On success, issue a cryptographically random opaque session token in a Secure, HttpOnly, SameSite=Strict cookie. Store only a hash of the token in a dedicated KV namespace; do not use in-memory state.
- Session lifetime: 8 hours maximum, with server-side expiry. Logout revokes the current session immediately. Rotating the password verifier invalidates all sessions by changing an auth-version value checked on every request.
- Rate-limit login attempts by normalized client IP and a global safety ceiling, using KV-backed counters with expiry; apply progressive cooldown and return generic authentication errors. Do not disclose whether the username/password was the mismatch.
- Protect state-changing endpoints with exact Origin validation plus a session-bound CSRF token. Require JSON/multipart requests to include the CSRF proof in a header; never accept state-changing requests without it.
- Turnstile may remain as an additional anti-automation layer, but it is not authentication and cannot replace the operator session.
- Cookie/session secrets, password verifier, allowed origin, and KV binding are configured only in the dedicated Publisher Worker.
- No default password, fallback authentication, or bypass mode is permitted. If required secrets/bindings are absent, login and publishing fail closed.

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
