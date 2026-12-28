# Review of @B2T_OCR_create_post export

Date: 2026-12-28
Repository branch: `feature/unified-mobile-miniapp`

## Scope and safety

This review is based only on the JSON Commands Only export pasted by the owner in chat. No live bot command was edited, added, deleted, activated, or deployed.

Bot identifier in the export: `24659587`.

## Commands present

### `/start`

- Sets `ocr_post_step = main_photos`.
- Clears `ocr_main_photos`, `ocr_text_photos`, `ocr_extracted_text`, `ocr_original_caption`, and `ocr_final_caption`.
- Prompts user to send original photos first.

### Catch-all `*`

- When `ocr_post_step == main_photos`, stores largest Telegram photo `file_id` in `ocr_main_photos`.
- When `ocr_post_step == text_photos`, stores largest Telegram photo `file_id` in `ocr_text_photos`.
- Other messages receive a prompt to run `/start`.

### `/finish_main_photos`

- Requires at least one original photo.
- Changes `ocr_post_step` to `text_photos`.
- Prompts for text-bearing OCR source photos.

### `ReadMe`

- Describes the old two-photo-group Telegram workflow.

### `finish_album`

- Exists but has empty code.

## Missing from this export

- No `/finish_text_photos` command, despite the catch-all handler's callback button pointing to it.
- No caption composition or final-caption review command.
- No command that sends original image(s) plus final caption to a destination.
- No manager/admin approval, rejection, or publication commands.
- No status callback or external Web App / Mini App bridge command.
- The stored keys `ocr_extracted_text`, `ocr_original_caption`, and `ocr_final_caption` are cleared at `/start`, but their later write/read logic is not present in the supplied export.

The export may be incomplete or the current live bot may have been partially refactored. Do not assume the missing commands do not exist outside this export until the live Commands list is checked.

## New target workflow

The new browser Mini App already contains the local OCR and caption-building logic. Therefore the intended responsibilities are:

1. Browser: choose text-source photos and original ad photo separately.
2. Browser: run local Tesseract OCR, normalize/extract non-price text, manually enter price, compose and allow editing the final caption.
3. Browser: show a final preview.
4. Secure bridge: accept the original image and final caption from an authenticated Telegram Mini App session.
5. Telebot Creator: own all subsequent ad lifecycle, admin review, approve/reject, and publication logic.
6. Browser: display the authoritative lifecycle status returned from Telebot Creator.

OCR must not approve, reject, route, or publish ads.

## Important implementation finding

The existing Mini App prototype currently has the OCR and caption composition functions but has no real handoff. Its handoff and management controls are deliberately disabled. Do not enable them until a real secure transport and actual TBC command contract have been verified.

The current TBC catch-all flow stores Telegram `file_id` values from photos sent by the user. A browser File object cannot be treated as a Telegram `file_id`. The bridge must explicitly upload/relay the original image to a TBC-supported receiving mechanism, or upload it to Telegram via the Bot API and pass the resulting file reference through a supported TBC webhook/API. This capability must be verified against current TBC documentation or the platform before implementation. Never expose a bot token or TBC secret in browser JavaScript.

## Required next verification

1. Confirm in the live TBC dashboard whether the exported command list is complete.
2. Inspect any existing commands for caption generation, finishing text-photo collection, admin review, and publication.
3. Verify the supported way for an external server to invoke a TBC command or deliver a structured event.
4. Verify whether TBC exposes a Mini App/Web App configuration or webhook receiver suitable for a persistent menu-button Mini App.
5. Only then implement the secure bridge and map the actual command names.

## Privacy and free-tier guardrails

- Do not ask the owner to send bot tokens, passwords, or API keys in chat.
- No paid OCR/API is introduced.
- No paid Cloudflare plan, paid worker, paid storage, or automatic upgrade is allowed.
- If a free quota is exhausted, fail closed with a clear error; do not incur charges.
- No production bot edits, webhook changes, merge, or deployment without separate explicit approval.
