# TBC Mini App Image Transfer Probe Results

Updated: 2026-12-28
Repository: `eshteraki/B2T-OCR`
Branch: `feature/unified-mobile-miniapp`
Bot: `@B2T_OCR_create_post`
Authorized admin ID used by the test commands: `102875502`

## Successful end-to-end probe results

The owner ran the following synthetic PNG tests from Hoppscotch against separate TBC webhook commands. Each test decoded the Base64 payload in the TBC command, checked the PNG signature, called `bot.sendPhoto` with in-memory bytes, and returned a successful webhook result.

| Request ID | Decoded image bytes | Result |
|---|---:|---|
| `image-probe-100kb` | 117,679 | Success; `photo_sent: true` |
| `image-probe-500kb` | 576,992 | Success; `photo_sent: true` |
| `image-probe-1mb` | 1,194,272 | Success; `photo_sent: true` |

## What this establishes

- A TBC webhook command can receive a JSON request containing a Base64-encoded PNG at least as large as 1,194,272 decoded bytes in the tested setup.
- TPY successfully decoded the Base64 value into in-memory bytes.
- The PNG signature check passed.
- `bot.sendPhoto` accepted the decoded bytes and Telegram delivery reported success for all three probes.
- The webhook returned a successful JSON result for all three requests.

## What this does not establish

- This is not a measured maximum payload size or a guarantee for all webhook requests.
- It does not establish multipart/form-data or raw binary webhook support.
- It does not establish original-image fidelity for arbitrary JPEG/HEIC/WebP images or multiple image uploads.
- It does not establish secure browser-to-server authentication, Mini App `initData` validation, retry/idempotency behavior, or a production-ready bridge.
- It does not authorize changing live bot workflow commands, BotFather settings, production webhooks, deployment, or publication.

## Architecture decision

The user decided that the tested transfer capacity is sufficient and does not want a 2 MB probe. Stop increasing synthetic image sizes and proceed to the actual Mini App ↔ TBC integration design.

Treat 1,194,272 decoded bytes as the largest successfully tested sample, not as the maximum allowed production image size. The bridge must enforce a conservative configurable size limit, reject oversize requests before forwarding, and return a clear error without charging or upgrading any service.

## Next work

1. Research and verify a no-cost server-side bridge option and its current free-plan limits. No paid upgrade, paid domain, paid storage, or automatic billing is allowed.
2. Keep the TBC webhook URL and all bot credentials server-side; never embed them in browser JavaScript or the public repository.
3. Validate Telegram Mini App `initData` server-side before accepting an upload or status request.
4. Implement a minimal authenticated relay with bounded request size, short-lived temporary handling, idempotency, and fail-closed quota behavior.
5. Verify how the relay can call the TBC webhook and how the Mini App receives authoritative status from TBC.
6. Only then enable the handoff UI in the isolated branch. Do not merge, deploy, alter BotFather settings, or change live bot workflow commands without explicit approval.
