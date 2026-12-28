# Unified Mobile Mini App — Implementation Status

Updated: 2026-12-28

## Repository isolation

- Repository: `eshteraki/B2T-OCR`
- Working branch: `feature/unified-mobile-miniapp`
- Branch base: `test/android-tesseract` at commit `facfee9496969aeb912afd7d2ea51de7e3c0be5a`
- No merge, production deployment, BotFather menu-button change, webhook registration, or live Telegram send has been performed.

## Implemented in this branch

- Added `unified-miniapp/index.html` as a mobile-first Persian RTL Telegram Mini App UI prototype.
- The prototype reuses the current Android Tesseract.js OCR and caption-composition logic.
- OCR source images remain separate from the original publication image.
- Price remains manually entered; the OCR pipeline does not derive the price.
- The final caption remains editable before handoff.
- Added the Telegram Mini App SDK and calls to `ready()` and `expand()`.
- Added a sticky, thumb-accessible handoff action area and safe-area-aware mobile spacing.
- Added an in-page management panel placeholder for TBC-reported status and admin actions.
- Removed the old Cloudflare publisher API, password login UI, and all direct publisher requests from this new page.
- Handoff and management buttons are deliberately disabled. The prototype does not pretend that an unconnected action succeeded.

## Static validation completed

- JavaScript in the page parses successfully.
- No duplicate HTML IDs were found.
- All IDs referenced by the page's `$()` helper exist in the HTML.
- No old publisher endpoint, password login, or publisher API references remain in this page.

These are source-level checks only. Physical Android/iOS device testing and Telegram in-app runtime testing have not yet been completed.

## Known runtime dependencies

- OCR inference runs in the browser on the device.
- Tesseract.js, its worker/core files, and Persian/English trained data are currently loaded from public CDNs. The first run therefore requires internet access; OCR inference itself is not sent to a paid OCR API.
- The selected original image file is kept separate from OCR working images and is intended to be handed off unchanged.

## Remaining integration work

1. Inspect the JSON Commands Only export from the actual `@B2T_OCR_create_post` bot before adding any commands. Preserve all existing commands and state transitions.
2. Map the existing TBC workflow's real receive, admin-review, approve, reject, and publish commands/statuses. Provisional command names in the contract are not approved implementation names.
3. Implement a small, free-tier-only bridge that validates Telegram Mini App `initData`, temporarily relays the original image, and forwards requests to TBC webhooks. It must not contain ad approval, rejection, routing, or publishing business logic.
4. Implement TBC callbacks to return authoritative status to the same Mini App.
5. Connect the handoff and management controls only after the actual command contract and security checks are verified.
6. Run browser tests at phone widths, then real Telegram Mini App tests on Android and iOS where available.
7. Keep all Cloudflare usage on a verified Free plan with hard failure before any charge or paid upgrade. Do not deploy or enable external integrations until quotas and account plan are verified.

## TBC Mini App transport constraint

A page opened from the bot's menu button cannot use `Telegram.WebApp.sendData`. That method is only supported for keyboard-button Mini Apps, closes the app, and has a 4096-byte payload limit. For the required persistent, same-screen management experience, use the menu-button Mini App with a server-side bridge and TBC webhooks. The browser must never receive a bot token or TBC webhook URL.

## User action required to finish the real integration

Upload the **JSON Commands Only** export for `@B2T_OCR_create_post`. Do not send bot tokens, passwords, API keys, or other secrets. The export is required to preserve the live bot's existing workflow and safely attach the Mini App without guessing command names or behavior.
