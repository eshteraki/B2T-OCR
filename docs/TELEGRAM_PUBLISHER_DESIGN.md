# B2T-OCR Telegram Publisher Design

Status: approval-first implementation on `feature/telegram-publisher`; no deployment or live Telegram publishing.

## Confirmed test destination and administrator
- Test destination: `@forward2groups`.
- Authorized approving Telegram user/private chat ID: `7417918029`.
- Publisher bot: `@B2T_OCR_create_post`.
- Production destination is not in scope.

## Separation
- Keep the existing OCR telemetry Worker and database unchanged.
- Publisher is a separate Cloudflare Worker with its own Wrangler configuration, dedicated D1 database, KV session namespace, secrets, and tests.
- Never put a Telegram bot token in browser code, HTML, Git history, or client-visible configuration.
- Do not reuse telemetry Turnstile sessions as publishing authorization.

## Approval-first workflow
1. Authenticated browser submits final caption, original image, optional price-crop image, and idempotency UUID to `POST /api/publish-preview`.
2. Publisher validates and sends the media privately to admin ID `7417918029`.
3. Publisher persists Telegram file IDs and creates a separate approval-control message in the admin's private chat.
4. Only a callback whose Telegram sender ID and private chat ID both equal `7417918029`, and whose webhook secret is valid, can approve or reject.
5. Approval uses an atomic D1 conditional update from `pending_approval` to `publishing` before sending to fixed `@forward2groups`.
6. Rejected or already-claimed jobs cannot be sent again.
7. Definite Telegram rejection becomes `failed`; network/persistence ambiguity becomes `unknown`. Unknown jobs are never automatically retried.

The direct-send endpoint `POST /api/publish` is disabled (HTTP 410). Browser input cannot choose the administrator or destination.

## Authentication
Use the existing separate password-based operator sign-in:
- PBKDF2-HMAC-SHA-256 password verifier with random salt and 600,000 iterations.
- Secure, HttpOnly, SameSite=Strict cookie, eight-hour maximum lifetime.
- KV-backed sessions/revocation and CSRF proof.
- D1 atomic rate limits.
- No default password or bypass mode. Missing configuration fails closed.

This login protects access to the browser-side preview submission. It does not replace Telegram's administrator callback identity check.

## Telegram prerequisites
- Bot token is a Worker secret only.
- Bot must have posting rights in `@forward2groups`.
- Admin must open `@B2T_OCR_create_post` and press Start before private previews can be delivered.
- Telegram webhook must be configured with a random `TELEGRAM_WEBHOOK_SECRET`.
- Test target remains a server-side constant.

## Release boundaries
- Work on this branch only.
- No merge, production deployment, webhook activation, or live Telegram post without separate explicit approval.
