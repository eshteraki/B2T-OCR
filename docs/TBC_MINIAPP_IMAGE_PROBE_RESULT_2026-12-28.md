# TBC Mini App image transport probe — result

Date: 2026-12-28
Bot: `@B2T_OCR_create_post`
Admin ID: `102875502`
Branch: `feature/unified-mobile-miniapp`

## Verified result

The owner ran the documented Hoppscotch JSON request against the new `miniapp_image_probe` webhook and received:

```json
{
  "ok": true,
  "result": {
    "decoded_bytes": 68,
    "event": "miniapp_image_probe",
    "ok": true,
    "photo_sent": true,
    "request_id": "image-probe-001"
  }
}
```

This confirms for the tiny synthetic PNG test:
- webhook JSON body reached the TPY command;
- Base64 payload was decoded;
- PNG signature validation passed;
- in-memory image bytes were accepted by `bot.sendPhoto`;
- the webhook returned a successful result.

## What this does not prove

- practical maximum request/body size;
- successful transfer of typical listing photos;
- original-image fidelity for larger files;
- multipart/form-data support;
- secure Mini App authentication or server-side relay;
- end-to-end handoff to the existing ad approval/publishing workflow.

## Next validation

Run a controlled size ladder using synthetic PNG/JPEG fixtures only (not real user listings): small, medium, then larger payloads. Record request size, response, elapsed time, and whether the bot receives a viewable image. Establish a conservative tested ceiling before implementing the Mini App relay. Add strict request size limits, image MIME/signature checks, authentication, and idempotency before any production handoff.

No production commands, webhook settings, merge, or deployment were changed.
