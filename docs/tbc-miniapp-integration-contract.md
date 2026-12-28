# TBC ↔ Mini App Integration Contract

This contract is additive. It does not replace existing TBC ad commands.

## TBC-side commands (names are provisional until the live bot is inspected)

- `miniapp_receive_ad`: receives a signed bridge event containing `job_id`, temporary `original_image_url`, `caption`, and the verified Telegram owner ID. It validates the owner and payload, creates/updates the ad in the existing TBC workflow, and reports the resulting status to the bridge. It is the only owner of the ad workflow state.
- `miniapp_admin_action`: receives `job_id` and an action (`approve` or `reject`) from the bridge. It checks the real Telegram admin ID and the current TBC ad state, then executes the existing approval/rejection/publishing logic. The bridge never decides whether an action is valid.
- `miniapp_status_callback` is a bridge endpoint, not a TBC command. TBC calls it after each state transition using an HMAC-authenticated request.

These command names and the exact payload must be reconciled with the actual live bot commands before adding or editing anything.

## Bridge API (proposed)

- `POST /api/session`: validate Telegram Mini App `initData`; issue a short-lived HttpOnly session cookie and CSRF token.
- `POST /api/ad`: authenticated multipart upload of the untouched original image plus caption; enforce image type/size, quota, and idempotency; store the image temporarily; invoke the TBC receive webhook.
- `GET /api/ad/:job_id`: return a read-only status snapshot previously reported by TBC.
- `POST /api/ad/:job_id/action`: authenticate the current Mini App admin and forward the requested action to the TBC admin-action webhook. Do not mutate workflow state locally.
- `POST /api/tbc/status`: verify HMAC signature and timestamp, then persist the TBC-reported status snapshot for UI polling.
- `GET /media/:opaque_id`: serve only the temporary original image after validating an unexpired, unguessable signature.

All endpoints are proposals, not live routes. Implement only after confirming the target bot and command contract.

## Event and status contract

TBC is authoritative for state. The bridge may cache/display these reported states but may not transition them:

- `received`
- `pending_review`
- `approved`
- `rejected`
- `publishing`
- `published`
- `publish_failed`
- `unknown`

The exact labels can be mapped to the existing bot's real status values after code review. The bridge must never auto-retry an action whose result is unknown; it must ask TBC for the authoritative state.

## Reliability and security

- Every request carries an opaque `job_id` and idempotency key.
- TBC callbacks include a timestamp and HMAC signature over the raw body; reject stale timestamps and invalid signatures.
- The Mini App's Telegram `initData` is validated server-side; the client-supplied user ID is never trusted.
- The bridge forwards actions only; TBC checks admin identity, current state, and authorization again.
- The browser never receives TBC webhook URLs, bot tokens, password hashes, or signing secrets.
- The original image URL expires automatically. TBC should use it immediately, then the bridge may delete the temporary object after TBC confirms receipt and the retention window has elapsed.
- Every failure response must be explicit; no success message is shown until TBC has acknowledged the handoff.
