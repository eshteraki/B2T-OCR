# Mini App → TBC Ad Workflow Contract (Draft)

Updated: 2026-12-28
Repository: `eshteraki/B2T-OCR`
Branch: `feature/unified-mobile-miniapp`
Bot: `@B2T_OCR_create_post`
Bot ID: `24659587`
Manager/admin Telegram ID: `102875502`

## Scope

This draft defines an additive workflow behind one TBC webhook receiver command. It does not modify existing `/start`, `*`, `/finish_main_photos`, `ReadMe`, `finish_album`, or any of the image-probe commands.

The Mini App is currently manager-only. The Worker validates Telegram's signed Mini App initData and accepts only manager ID `102875502`. TBC remains the authority for all state changes and publishing decisions.

## Known destinations

- Test publication destination: group «گروه آزمایشی 1-912». Its numeric chat ID is not yet verified in the project evidence; leave publishing disabled until the user supplies/confirms the exact ID. The receiver reads `TEST_DESTINATION_CHAT_ID` from `.env` and fails closed if it is absent or invalid; no destination ID is hardcoded.
- Production destination: «کانال اصلی» only after the user explicitly confirms the exact channel and authorizes switching from test to production. No production chat ID is assumed here.

## Proposed single webhook receiver

TBC command name: `miniapp_api`

The Worker holds a newly generated, user-bound webhook URL for this command as a secret. The URL must be generated only after the command is finalized. Previously exposed test webhook URLs must not be reused.

The Worker authenticates the Mini App with Telegram Ed25519 initData validation, then signs a short relay envelope with a shared HMAC secret. The shared secret exists only in Cloudflare Worker Secrets and the TBC `.env` command. TBC verifies `X-B2T-Bridge-User`, `X-B2T-Bridge-Timestamp`, `X-B2T-Bridge-Nonce`, and `X-B2T-Bridge-Signature` before reading the event payload. The TBC receiver rejects stale timestamps and replayed nonces.

Request JSON actions:

### submit_ad
Required:
- `event`: `submit_ad`
- `request_id`: unique opaque ID, 1–64 safe characters
- `image_base64`: Base64 image bytes
- `image_mime`: validated MIME type
- `image_name`: safe display filename
- `caption`: final edited caption
- `category`: selected category identifier
- `subcategory`: selected subcategory identifier
- `price`: manually entered price string or empty

TBC validates the declared Base64 length, decoded image size, image signature, MIME/signature agreement, request ID, caption length, and required category fields. It rejects duplicate request IDs. In the current receiver implementation, the Base64 image is stored temporarily in a separate Bot data key while the ad is pending review/approval; it is decoded to bytes for test publication and deleted after successful publication or final rejection. No Telegram file_id is currently persisted. This is temporary bot-side storage, not Cloudflare storage, and its real storage quota/latency still needs controlled runtime verification.

### list_ads
Returns the manager's ad records and statuses for the Mini App management panel. It returns metadata only, never raw image bytes or Telegram download URLs.

### get_ad
Returns one record by `request_id`, metadata and authoritative status only.

### approve_ad
Requires the manager ID and a record in `pending_review`. Moves it to `approved`. It does not publish.

### reject_ad
Requires the manager ID and a record in `pending_review` or `approved`. Requires a rejection reason and moves it to `rejected`.

### publish_ad
Requires the manager ID and a record in `approved`. Publishes only to the known test group `-1006084435371` during the test phase. The receiver moves the record to `publishing` before sending. If send/save outcome is uncertain, it moves to `publish_uncertain` and blocks automatic retries to avoid duplicate publication. Repeated publish requests after a completed or in-progress transition are rejected by the status guard rather than returning the prior result. Production publishing is excluded.

## Proposed status lifecycle

`draft_local` → `submitted` → `pending_review` → `approved` → `published_test`

Alternative terminal path: `pending_review` → `rejected`.

The Mini App displays status returned by TBC; it must never invent a success state based only on the browser request completing.

## TBC storage approach

- Store one small record per request using a unique Bot data key, e.g. `miniapp_ad_<request_id>`.
- Store a compact index of request IDs for listing.
- Store Base64 image content in its own Bot data key only while the ad is awaiting review/publication. TBC documents a 2 MB per-value limit; the bridge should cap the decoded image at 1,200,000 bytes so Base64 stays below that limit. This storage path must be tested before relying on it.
- Store the small metadata record separately: caption, category, price, submitter ID, timestamps, status, rejection reason, and test publication message ID.
- Delete the Base64 image key after successful publication or final rejection. Keep only the Telegram message/file reference and metadata.
- Verify actual `Bot.saveData` behavior and total bot storage behavior with a small test before production use.

## Image delivery mode (user-approved design decision)

The user approved a configurable delivery mode:
- Default mode: `sendPhoto`, so the ad is displayed inline as a Telegram photo.
- Alternative mode: `sendDocument`, so the original file can be delivered without photo-mode resizing/re-encoding.
- Keep this choice behind one isolated configuration setting (for example `IMAGE_DELIVERY_MODE`) and a small sender adapter. Do not couple the mode to OCR, caption generation, ad review, approval, rejection, or publishing state.
- Switching modes later must require only changing the setting and testing the resulting Telegram presentation, not rewriting the workflow.
- Explain that Telegram may resize/re-encode photo-mode uploads; document mode preserves the uploaded file bytes but appears as a document attachment.

This is an approved architecture decision only. It does not authorize changing live commands, creating a production webhook, deploying the Worker, or publishing.

## Current implementation boundary

- This is a draft contract, not live bot code.
- No TBC commands have been changed by this document.
- No webhook URL has been generated for the final receiver.
- No Cloudflare Worker has been deployed.
- No Telegram chat has received a real ad from the Mini App.
- No production destination is configured.
