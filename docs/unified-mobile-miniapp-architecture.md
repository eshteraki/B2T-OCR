# B2T-OCR Unified Mobile Mini App — Architecture

Status: implementation specification on `feature/unified-mobile-miniapp`.
Production, `main`, existing Pages/Render deployments, and live Telegram publishing must remain untouched until the owner explicitly approves each release action.

## Product boundary

- B2T-OCR owns image intake, OCR, text cleanup, price handling as already agreed, caption composition, and in-page caption editing.
- The OCR handoff consists of exactly: the untouched original listing image and the final edited caption.
- After handoff, the Telebot Creator (TBC) bot owns the ad workflow: receipt, admin review, edit/reject/approve decisions, routing, publishing, and durable workflow status.
- The browser presents both stages in one responsive interface. It does not duplicate TBC business rules.

## Mobile-first user journey

1. Open the bot's Telegram Mini App from its menu button (same page, no browser/tab switching).
2. Select OCR source image(s) and the original publication image using the phone gallery/camera picker.
3. Run OCR, inspect the extracted text, compose the caption, and edit it in place.
4. Review the original image + final caption preview.
5. Tap **ارسال به ربات تلگرام**. The page changes to the management stage without navigating away.
6. Review the returned ad record, then use in-page admin controls for approve/reject and monitor publishing status.
7. TBC remains the only component that executes approval/rejection and publication logic.

## Integration design

- Telegram Mini App is the single UI shell. Prefer a menu-button launch so the app stays open while it communicates with the backend; do not rely on `Telegram.WebApp.sendData`, which closes the Mini App and has a 4096-byte payload limit.
- A small Cloudflare Worker is a transport/authentication bridge only. It must not implement approval or publication business logic and must never call Telegram Bot API send/publish methods.
- Validate Telegram Mini App `initData` server-side before accepting admin actions. Never trust `initDataUnsafe` or a client-supplied Telegram user ID.
- The Worker stores short-lived draft metadata and the untouched original image in a temporary binary store, then invokes a TBC webhook command using a server-side webhook URL. The TBC webhook URL and any bot credentials must never be embedded in the page or committed to Git.
- Prefer Workers KV for temporary binary storage only if the existing account is on the Workers Free plan: its documented free allowance is 1 GB stored, 100,000 reads/day, and 1,000 writes/deletes per day; values are limited to 25 MiB. Configure a conservative per-image cap (initially 8 MiB), short TTL, daily upload cap, and fail-closed behavior so the app rejects new uploads before free limits can be exceeded. Do not silently upgrade or incur overage charges.
- KV is eventually consistent. The TBC command must retry retrieval of the short-lived image URL with bounded backoff and a clear timeout; do not assume immediate global visibility. If this proves unreliable in testing, stop and evaluate an alternative that still guarantees zero cost before enabling real transfers.
- The TBC command receives a minimal payload (job ID, image retrieval URL, caption, verified owner context), validates the payload and current state, and performs all TBC-side workflow actions. TBC sends state changes back to the bridge through a separately authenticated callback/webhook.
- Admin approve/reject buttons in the Mini App call the bridge; the bridge only forwards the requested action to the appropriate TBC webhook command. TBC validates authorization and current state and performs the action.
- Use opaque random job IDs, short-lived signed image URLs, expiration/cleanup, idempotency keys, strict CORS, request size/type limits, rate limits, and replay protection.
- Never put bot tokens, webhook URLs, passwords, signing secrets, or Telegram file credentials in client JavaScript.

## Mobile acceptance criteria

- Persian RTL; responsive from narrow phone widths upward.
- Large touch targets (at least 44 CSS px), sticky primary action area, safe-area insets, keyboard-aware caption editor.
- Native `accept="image/*"` picker; camera/gallery access remains user-controlled.
- No horizontal scrolling; images fit viewport; caption editor and preview are comfortable on phone.
- Progress, recoverable errors, retry, and clear pending/success states.
- Preserve the in-progress draft across refresh/navigation using safe local persistence for text/metadata only; do not persist image bytes in localStorage.
- Handle app minimize/resume and slow connections without duplicate handoffs.
- Accessible labels and visible focus states.

## Non-goals

- No approval, rejection, publishing, routing, or customer/order state machine in OCR code or the bridge Worker.
- No direct publishing from the browser.
- No separate Telegram chat workflow required for the user after opening the Mini App.
- No merge, production deployment, webhook registration, or real Telegram publication without separate explicit approval.

## Existing work that must not be reused as the workflow engine

The older `feature/telegram-publisher-implementation` Worker directly sends admin previews and publishes to `@forward2groups` itself. That conflicts with this architecture. It may be used only as a reference for generic security patterns after review; its publisher routes and state machine must not be carried into this implementation.

## Existing TBC bot preservation

The separate OCR post-creation bot `@B2T_OCR_create_post` was created for the OCR post workflow. Its current live command inventory and code must be inspected before any changes. Do not assume it is the older `@divartotelegrambot`; do not overwrite or replace existing commands blindly. Add new integration commands additively after reviewing the live bot state.
