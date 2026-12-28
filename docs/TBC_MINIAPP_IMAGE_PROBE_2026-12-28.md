# TBC Mini App image transport probe

Updated: 2026-12-28  
Bot: `@B2T_OCR_create_post`  
Authorized admin Telegram ID: `102875502`  
Branch: `feature/unified-mobile-miniapp`

## Purpose

This is an isolated transport test. It checks whether the existing TBC webhook can accept a small Base64-encoded PNG inside a JSON payload, decode it in TPY, and send the resulting in-memory bytes to the admin chat.

It does not create an ad, change any existing workflow state, approve, reject, or publish anything. It does not replace any existing command.

## Add command 1: `/miniapp_image_link`

```python
ADMIN_ID = 102875502

current_user_id = message.from_user.id

if str(current_user_id) != str(ADMIN_ID):
    bot.sendMessage("⛔ این فرمان فقط برای مدیر ربات فعال است.")
else:
    try:
        webhook_url = libs.Webhook.getUrlFor(
            "miniapp_image_probe",
            user_id=ADMIN_ID
        )

        if not webhook_url:
            bot.sendMessage("❌ ساخت نشانی Webhook آزمایش تصویر ناموفق بود.")
        else:
            bot.sendMessage(
                "🔐 نشانی محرمانه آزمایش تصویر ساخته شد. آن را فقط در Hoppscotch استفاده کن و برای کسی نفرست.\n\n"
                + str(webhook_url)
            )
    except Exception as e:
        bot.sendMessage("❌ خطا در ساخت Webhook: " + str(e))
```

## Add command 2: `miniapp_image_probe`

```python
payload = None

if isinstance(options, dict):
    payload = options.get("json")
else:
    payload = getattr(options, "json", None)

if not isinstance(payload, dict):
    Api.setWebhookResult({
        "ok": False,
        "error": "json_object_required"
    })
else:
    event_name = payload.get("event")
    request_id = payload.get("request_id")
    image_base64 = payload.get("image_base64")

    if event_name != "miniapp_image_probe":
        Api.setWebhookResult({
            "ok": False,
            "error": "unsupported_test_event"
        })
    elif not isinstance(request_id, str) or len(request_id) < 1 or len(request_id) > 64:
        Api.setWebhookResult({
            "ok": False,
            "error": "invalid_request_id"
        })
    elif not isinstance(image_base64, str) or len(image_base64) < 20 or len(image_base64) > 4096:
        Api.setWebhookResult({
            "ok": False,
            "error": "invalid_or_oversized_test_image"
        })
    else:
        try:
            image_bytes = base64.b64decode(image_base64)

            if len(image_bytes) < 8 or image_bytes[:8] != b"\x89PNG\r\n\x1a\n":
                Api.setWebhookResult({
                    "ok": False,
                    "error": "png_signature_invalid"
                })
            else:
                sent = bot.sendPhoto(
                    image_bytes,
                    caption="✅ آزمون دریافت و رمزگشایی تصویر از Webhook موفق بود. شناسه: " + request_id,
                    chat_id=102875502
                )

                Api.setWebhookResult({
                    "ok": True,
                    "event": "miniapp_image_probe",
                    "request_id": request_id,
                    "decoded_bytes": len(image_bytes),
                    "photo_sent": True
                })
        except Exception as e:
            Api.setWebhookResult({
                "ok": False,
                "error": "image_decode_or_send_failed",
                "detail": str(e)[:250]
            })
```

## Hoppscotch test

- Method: `POST`
- Header: `Content-Type: application/json`
- Body type: `application/json`
- URL: the fresh URL returned by `/miniapp_image_link`

Test body (a tiny 1×1 PNG; no real listing photo is used):

```json
{
  "event": "miniapp_image_probe",
  "request_id": "image-probe-001",
  "image_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII="
}
```

Expected response if the path works:

```json
{
  "ok": true,
  "event": "miniapp_image_probe",
  "request_id": "image-probe-001",
  "decoded_bytes": 68,
  "photo_sent": true
}
```

The bot should also send a tiny test image to the admin chat. A successful response plus the received image proves JSON Base64 transport, TPY Base64 decoding, and in-memory `sendPhoto` for a tiny PNG. It does not yet prove practical upload sizes, original-image fidelity, or multipart support.

## Security

- The webhook URL is a bearer secret. Do not put it in browser JavaScript, GitHub, or screenshots.
- Use only this synthetic 1×1 test image.
- Do not send real listing photos until size limits, request-body limits, authentication, and secure server-side relay have been verified.
- No existing bot command is edited by these additions.
