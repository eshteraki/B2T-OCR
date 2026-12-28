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

The user has already run `/miniapp_api_link` and confirmed that the private webhook URL was generated successfully. Do not generate another URL unless the current one is compromised or invalid. Keep it private and use it only as the Cloudflare Worker secret after deployment is separately approved. The command source remains available at:
`TBC_MINIAPP_API_LINK_COMMAND_DRAFT_2026-12-28.py`

This command supports:
- `submit_ad`: validates and stores the original Base64 image separately from metadata, then sets status to `pending_review`.
- `list_ads`: returns up to 50 recent records.
- `get_ad`: returns one record.
- `approve_ad`: transitions `pending_review` → `approved`.
- `reject_ad`: transitions to `rejected` and removes the stored image.
- `publish_ad`: publishes only when a verified `TEST_DESTINATION_CHAT_ID` exists and the record is approved. It defaults to `sendPhoto`, supports `sendDocument`, and uses a fail-closed `publishing`/ `publish_uncertain` state to avoid accidental duplicate posts.

## Storage design

TBC's current agent build guide documents a 2 MB maximum for each `Bot.saveData` value. The command therefore stores the Base64 image in its own key and keeps metadata in a separate small key. The 1,200,000-byte image ceiling is below TBC's documented 2 MiB in-memory upload limit and 2 MB per-value storage limit. The bridge and receiver cap the original image at 1,200,000 bytes; Base64 expansion remains below the documented per-value ceiling. This must still be verified with a controlled test in the actual bot before relying on it.

The image key is deleted after successful test publication or final rejection. No image bytes are stored in Cloudflare.

## Exact order of future tests

1. Run `/miniapp_api_selftest` as the manager. It performs local checks only: `.env` injection, HMAC sign/verify, Base64 decoding, and temporary Bot storage. It does not create a webhook or publish anything.
2. Confirm the self-test reports all checks successful. If any check fails, stop and fix it before proceeding.
3. Re-check the shared secret locally; do not share it. The same secret must later be added as a Cloudflare Worker secret.
4. Keep the final webhook URL private. Generate it only after the receiver and Worker are ready.
5. Test only a harmless signed `list_ads` request.
6. Test `submit_ad` with a synthetic image.
7. Verify record persistence and `get_ad`.
8. Test approve/reject state transitions.
9. Confirm the test group's exact chat ID before setting `TEST_DESTINATION_CHAT_ID`.
10. Test publishing only after the user separately approves that test publication.

## Important implementation caveats

- The receiver draft has been aligned with the documented TPY 7.1.2 APIs: `libs.security.hmac_verify(secret, data, signature, algorithm="sha256")`, `options.headers`, `options.json`, `Bot.getData/saveData/deleteData`, and byte uploads through `bot.sendPhoto` / `bot.sendDocument`. It still has not been executed in this bot's TPY runtime; run a harmless signed probe before connecting the frontend.
- TBC `Bot.saveData` has a documented 2 MB per-value limit; the total account/bot storage limit and practical write latency must be checked.
- The receiver reads the exact title-cased header names sent by the Worker (`X-B2T-Bridge-*`), matching the TBC documentation examples. Confirm actual header delivery with a signed, harmless probe first.
- A bounded nonce cache (`miniapp_nonce_cache`, last 500 entries / 10-minute window) rejects previously seen signed nonces. TBC `Bot.saveData` does not document atomic compare-and-set semantics, so simultaneous identical webhook requests still require a runtime concurrency test; publication state checks remain an additional guard.
- Do not expose `BRIDGE_SHARED_SECRET` or the final webhook URL in browser code.
- Do not modify the existing catch-all `*` command or other live commands.
