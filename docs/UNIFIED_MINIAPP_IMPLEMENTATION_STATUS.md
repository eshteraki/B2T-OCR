# Unified Mobile Mini App — Implementation Status

Updated: 2026-12-28

## Repository isolation

- Repository: `eshteraki/B2T-OCR`
- Working branch: `feature/unified-mobile-miniapp`
- Branch base: `test/android-tesseract` at commit `facfee9496969aeb912afd7d2ea51de7e3c0be5a`
- No merge, production deployment, BotFather menu-button change, or live Telegram send has been performed.
- The user explicitly ran `/miniapp_api_selftest` and confirmed 4/4 checks passed (`.env` injection, HMAC sign/verify, Base64 decode, Bot storage).
- The user explicitly ran `/miniapp_api_link`; the private webhook URL for `miniapp_api` was generated successfully. Keep it private; do not ask the user to paste it into chat.

## Implemented in this branch

- Added `unified-miniapp/index.html` as a mobile-first Persian RTL Telegram Mini App UI prototype.
- The prototype reuses the current Android Tesseract.js OCR and caption-composition logic.
- OCR source images remain separate from the original publication image.
- Price remains manually entered; the OCR pipeline does not derive the price.
- The final caption remains editable before handoff.
- Added the Telegram Mini App SDK and calls to `ready()` and `expand()`.
- Added a sticky, thumb-accessible handoff action area and safe-area-aware mobile spacing.
- Added an in-page management panel for TBC-reported status and admin actions.
- Added a bridge client that sends the original image as Base64 JSON with Telegram Mini App `initData` in a request header. It never embeds a bot token, TBC webhook URL, or shared bridge secret.
- Added client-side checks for image size (1,200,000 bytes), supported MIME types (JPEG/PNG/WEBP), confirmed category, and Telegram photo-caption length.
- Added UI handling for submit, list, approve, reject, and test-publish actions. The list/status shown by the page comes from the TBC API response.
- Added the configurable `sendPhoto` default / `sendDocument` alternative in the TBC workflow contract.
- Removed the old Cloudflare publisher API, password login UI, and all direct publisher requests from this new page.
- The bridge base URL is intentionally blank, so all live handoff and management operations remain disabled until a separately approved Worker deployment and TBC receiver configuration.

## Static validation completed

- Earlier prototype revision passed JavaScript parsing, duplicate-ID checks, and DOM ID-reference checks.
- Current bridge-client revision passed JavaScript syntax parsing, duplicate HTML ID checks, and DOM ID-reference checks. The Worker source also passed a JavaScript syntax parse.
- Added isolated GitHub Actions validation on `feature/unified-mobile-miniapp`: Worker syntax, 10 request-validation cases, and Mini App inline JavaScript syntax. First run passed; second run includes the corrected test-case label and is being verified.
- No old publisher endpoint, password login, or publisher API references are intended to remain in this page.
- Physical Android/iOS device testing and Telegram in-app runtime testing have not yet been completed.

## Known runtime dependencies

- OCR inference runs in the browser on the device.
- Tesseract.js, its worker/core files, and Persian/English trained data are currently loaded from public CDNs. The first run therefore requires internet access; OCR inference itself is not sent to a paid OCR API.
- The selected original image file is kept separate from OCR working images and is intended to be handed off unchanged.

## Current TBC integration design

- The user's JSON Commands Only export for `@B2T_OCR_create_post` was reviewed. Existing commands do not implement final Mini App handoff, ad status, admin review, approve, reject, or publish.
- Existing commands must remain untouched. The integration is additive.
- A draft single receiver command `miniapp_api` has been prepared, with events `submit_ad`, `list_ads`, `get_ad`, `approve_ad`, `reject_ad`, and `publish_ad`.
- A draft `/miniapp_api_link` command creates a new webhook URL only after the receiver command exists.
- The receiver authenticates the Worker using a shared HMAC-SHA256 envelope. Telegram initData is validated in the Worker using Telegram's third-party Ed25519 verification method. The shared secret remains only in Cloudflare Worker Secrets and TBC `.env`.
- The TBC command stores the Base64 image separately from small metadata, relying on the documented 2 MB per-value `Bot.saveData` limit. The current receiver draft caps original image bytes at 1,200,000 bytes. This must be tested in the actual bot before relying on it.
- Test publication is fail-closed until the exact numeric chat ID for «گروه آزمایشی 1-912» is confirmed. No destination ID is assumed.
- `sendPhoto` is the approved default image delivery mode; `sendDocument` remains a configurable alternative.

Source-check report: `docs/UNIFIED_MINIAPP_SOURCE_CHECKS_2026-12-28.md`.

## Bridge source prepared (not deployed)

- Added an isolated Worker under `bridge-worker/`.
- Worker validates Telegram Mini App initData, checks manager ID `102875502`, enforces exact CORS origin and a 2,000,000-byte JSON request ceiling, streams the body, and signs a short HMAC envelope for TBC.
- Required Worker secrets: `TBC_SUBMIT_WEBHOOK_URL` and `BRIDGE_SHARED_SECRET`.
- Worker source uses only Cloudflare Workers Free-compatible features; no paid product, KV, D1, R2, Durable Object, or paid storage is used.
- Account-specific plan and billing settings have not yet been verified. No Worker has been created or deployed.

## Next steps

1. Confirm the final `miniapp_api` receiver source is installed exactly as reviewed; preserve every existing command.
2. Run a harmless signed `list_ads` probe to verify TBC header casing and HMAC verification.
3. Generate and retain the final webhook URL privately.
4. Confirm the exact test group chat ID before enabling the publish event.
5. Re-run frontend static syntax/DOM checks and test the bridge locally.
6. Verify Cloudflare account is on Workers Free and review billing/spending controls.
7. Only after the user separately approves it, create/deploy the isolated Worker and configure its secrets.
8. Test the complete flow with a synthetic image in Telegram Mini App, then test on a real phone.
9. Keep merge, production deployment, BotFather menu-button changes, and production publishing behind separate explicit approvals.

## TBC Mini App transport constraint

A page opened from the bot's menu button cannot use `Telegram.WebApp.sendData`. That method is only supported for keyboard-button Mini Apps, closes the app, and has a 4096-byte payload limit. For the required persistent, same-screen management experience, use the menu-button Mini App with a server-side bridge and TBC webhooks. The browser must never receive a bot token or TBC webhook URL.

## User action required

The bot export has already been reviewed and the receiver drafts are ready. The next user-side step is to add only the new `.env` and `miniapp_api` commands in TBC, then run the harmless signed probe. Do not send the shared secret, webhook URL, bot token, or API keys in chat.
