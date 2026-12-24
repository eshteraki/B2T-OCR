# Telegram Publisher Test Plan

Status: not executed; no deployment or Telegram send has been performed.

## Authentication
- [ ] Missing password verifier/salt fails closed.
- [ ] Wrong password returns the same generic error as any invalid credential.
- [ ] Correct password issues Secure, HttpOnly, SameSite=Strict cookie and CSRF token.
- [ ] Session expires after eight hours.
- [ ] Logout revokes the session immediately.
- [ ] Incrementing AUTH_VERSION invalidates all existing sessions.
- [ ] D1 atomic upsert counters enforce more than eight login attempts per IP in 15 minutes.
- [ ] D1 atomic upsert counters enforce more than sixty login attempts globally in one minute.
- [ ] Concurrent login bursts cannot bypass the atomic D1 counters.
- [ ] Cross-origin login, logout, session and publish requests are rejected.
- [ ] Publish without session or with invalid CSRF token is rejected.

## Publish validation and delivery
- [ ] Missing Content-Length is accepted only when the streamed body stays within the 10 MiB cap.
- [ ] Invalid or oversized Content-Length is rejected before reading the body.
- [ ] Oversized streamed request is cancelled before multipart parsing; oversized photo is rejected.
- [ ] Invalid image bytes rejected even if filename/MIME claims to be an image.
- [ ] Empty or over-limit caption rejected.
- [ ] Missing idempotency key rejected.
- [ ] Duplicate idempotency key cannot create a second Telegram send.
- [ ] Authenticated status lookup returns the stored state and never triggers a send.
- [ ] A `sending` row older than 90 seconds is surfaced as `unknown` without retry.
- [ ] Telegram success followed by D1 finalization failure is surfaced as `unknown` and cannot be resent.
- [ ] Client cannot override the destination.
- [ ] Definite Telegram rejection records failed.
- [ ] Network timeout records unknown; client must not auto-retry.
- [ ] Confirmed success records message_id and canonical test-channel URL.
- [ ] Responses and logs contain no bot token or password material.

## Configuration and release gates
- [ ] Create dedicated KV namespace and D1 database; apply schema.sql including auth_rate_limits.
- [ ] Set exact ALLOWED_ORIGIN.
- [ ] Configure TELEGRAM_BOT_TOKEN as a Worker secret.
- [ ] Generate ADMIN_PASSWORD_SALT and ADMIN_PASSWORD_HASH offline.
- [ ] Confirm Worker health and auth tests in a non-production test environment.
- [ ] Review idempotency and timeout behavior under fault injection.
- [ ] Obtain explicit approval before deploying.
- [ ] Obtain a separate explicit approval before the first live test post to @forward2groups.
