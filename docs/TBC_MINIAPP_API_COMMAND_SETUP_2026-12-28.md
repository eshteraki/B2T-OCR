# TBC Mini App API Receiver — Setup Guide

Updated: 2026-12-28
Target bot: `@B2T_OCR_create_post` (bot ID `24659587`)
Manager ID: `102875502`

## Scope and safety

This adds one new webhook command named `miniapp_api` and one new `.env` configuration command. It does not edit existing commands. Do not configure a live publishing destination until its exact chat ID is confirmed. No Worker deployment is authorized by this guide.

## Why the shared HMAC secret exists

Telegram initData is validated in the Worker. The Worker then signs a short envelope (verified Telegram user ID, timestamp, nonce) with HMAC-SHA256. The TBC command verifies the HMAC before accepting any request. This prevents someone who only discovers the TBC webhook URL from impersonating the Worker.

The same secret must exist in:
- Cloudflare Worker Secret named `BRIDGE_SHARED_SECRET`.
- TBC command `.env` as `BRIDGE_SHARED_SECRET`.

Generate it locally. Never paste the value into chat, screenshots, GitHub, or the Mini App frontend.

## TBC `.env` command

The bot export reviewed on 2026-12-28 did not include a `.env` command. Add a new command named exactly `.env` with these settings, replacing the placeholder locally with your own generated random secret:

```python
BRIDGE_SHARED_SECRET = "REPLACE_WITH_YOUR_PRIVATE_RANDOM_SECRET"
IMAGE_DELIVERY_MODE = "photo"
MAX_IMAGE_BYTES = 1200000
```

Do not define `TEST_DESTINATION_CHAT_ID` yet. The exact numeric ID for the test group has not been verified. Publishing therefore remains fail-closed.

## TBC receiver command

Add a new command named exactly `miniapp_api`. Use the complete code in:
`TBC_MINIAPP_API_COMMAND_DRAFT_2026-12-28.py`

After saving and testing the receiver, add `/miniapp_api_link` using:
`TBC_MINIAPP_API_LINK_COMMAND_DRAFT_2026-12-28.py`
This command generates the final webhook URL for the Worker secret. Keep the URL private.

This command supports:
- `submit_ad`: validates and stores the original Base64 image separately from metadata, then sets status to `pending_review`.
- `list_ads`: returns up to 50 recent records.
- `get_ad`: returns one record.
- `approve_ad`: transitions `pending_review` → `approved`.
- `reject_ad`: transitions to `rejected` and removes the stored image.
- `publish_ad`: publishes only when a verified `TEST_DESTINATION_CHAT_ID` exists and the record is approved. It defaults to `sendPhoto`, supports `sendDocument`, and uses a fail-closed `publishing`/ `publish_uncertain` state to avoid accidental duplicate posts.

## Storage design

TBC's current agent build guide documents a 2 MB maximum for each `Bot.saveData` value. The command therefore stores the Base64 image in its own key and keeps metadata in a separate small key. The bridge and receiver cap the original image at 1,200,000 bytes; Base64 expansion remains below the documented per-value ceiling. This must still be verified with a controlled test in the actual bot before relying on it.

The image key is deleted after successful test publication or final rejection. No image bytes are stored in Cloudflare.

## Exact order of future tests

1. Generate a fresh random shared secret locally.
2. Add the new `.env` command with that secret; do not share the secret.
3. Add `miniapp_api` from the draft file.
4. Test only a harmless `list_ads` request after the Worker is deployed and configured.
5. Test `submit_ad` with a synthetic image.
6. Verify record persistence and `get_ad`.
7. Test approve/reject state transitions.
8. Confirm the test group's exact chat ID before setting `TEST_DESTINATION_CHAT_ID`.
9. Test publishing only after the user separately approves that test publication.

## Important implementation caveats

- The draft command has not yet been executed by TBC's TPY runtime. Save/test it in TBC before connecting the frontend.
- TBC `Bot.saveData` has a documented 2 MB per-value limit; the total account/bot storage limit and practical write latency must be checked.
- The receiver currently assumes `options.headers` is a dictionary and that the HMAC signature is exposed as lowercase header keys. Confirm this with a signed, harmless probe first.
- Do not expose `BRIDGE_SHARED_SECRET` or the final webhook URL in browser code.
- Do not modify the existing catch-all `*` command or other live commands.
