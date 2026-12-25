# Telegram Publisher Test Plan

Status: implementation in progress; tests must pass before deployment. No deployment or Telegram send has been performed.

## Authentication
- [x] Missing password verifier/salt fails closed.
- [x] Wrong password returns a generic authentication error.
- [x] Correct password issues Secure, HttpOnly, SameSite=Strict cookie and CSRF token.
- [x] Session expiry, logout revocation, and AUTH_VERSION rotation work.
- [ ] D1 atomic login rate limits cannot be bypassed by concurrent requests. (Sequential per-IP and global thresholds are tested; true concurrent D1 behavior remains unverified.)
- [x] Cross-origin login, logout, session and preview requests are rejected.
- [x] Preview without session or with invalid CSRF token is rejected.
- [x] Health reports configured only when all required secrets and bindings are present.

## Preview and approval
- [x] Preview is sent only to admin ID 7417918029.
- [x] Main image and optional price crop are shown in the admin preview.
- [x] Approval controls are attached to a separate admin message.
- [x] A preview whose state changes to `unknown` during delivery does not receive stale approval controls.
- [x] Approval-control message linkage is checked; controls are removed if the database cannot attach the message to a still-pending job.
- [x] Regenerating the caption invalidates the previous preview; sending requires a fresh preview of the exact caption.
- [x] Direct `/api/publish` returns 410 and never calls Telegram send methods.
- [x] Missing and invalid Telegram webhook secrets are rejected.
- [x] Callback from any Telegram user other than 7417918029 is rejected.
- [x] Callback in a chat other than the admin's private chat is rejected.
- [x] Approval/rejection callback message ID must match the stored admin control message ID.
- [x] Reject callback marks the job rejected and removes approval controls.
- [x] Callback action names are normalized consistently regardless of letter case.
- [x] Approve callback claims a pending row atomically before sending (single-process mock coverage).
- [ ] Duplicate/concurrent approval callbacks cannot send twice. (Concurrent in-memory mock coverage added; real D1 concurrency remains unverified.)
- [x] Only approved jobs are sent to the fixed `@forward2groups` destination.
- [x] Browser-supplied destination overrides are ignored; publication uses the fixed test group.
- [x] Telegram rejection records failed; network timeout records unknown, for both preview delivery and final publication.
- [x] Unknown callbacks are never automatically retried; stale `publishing` and `preview_sending` jobs become `unknown` without retry.
- [x] Status lookup never triggers a Telegram send.
- [x] Status lookup rereads the job when stale-state reconciliation loses a concurrent state-transition race.

## Input and delivery validation
- [x] Missing Content-Length is accepted when the streamed body remains within 10 MiB.
- [x] Oversized streamed request is cancelled before multipart parsing.
- [x] Invalid main-image and price-crop bytes are rejected even if filename/MIME claims image.
- [x] Main and optional price images are each limited to 9 MiB.
- [x] Empty and over-limit captions are rejected.
- [x] Missing or duplicate idempotency keys cannot create a second preview.
- [x] Success records message_id and canonical test-group URL.
- [x] Generic authentication errors do not echo passwords; the Worker contains no console logging of request data or secrets.

## Configuration and release gates
- [ ] Create dedicated KV namespace and D1 database; apply schema.sql.
- [ ] Set exact ALLOWED_ORIGIN.
- [ ] Configure TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET as Worker secrets.
- [ ] Generate ADMIN_PASSWORD_SALT and ADMIN_PASSWORD_HASH offline.
- [ ] Set Telegram webhook URL and secret token.
- [ ] Admin opens @B2T_OCR_create_post and presses Start.
- [ ] Confirm Worker health and all automated tests in a non-production environment.
- [ ] Obtain explicit approval before deploying.
- [ ] Obtain a separate explicit approval before the first live preview and first group post.
