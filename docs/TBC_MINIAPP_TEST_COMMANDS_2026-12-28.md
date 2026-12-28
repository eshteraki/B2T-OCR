# Mini App bridge — TBC test commands

Updated: 2026-12-28  
Bot: `@B2T_OCR_create_post`  
Bot ID from owner-provided export: `24659587`  
Authorized admin Telegram ID: `102875502`  
Branch: `feature/unified-mobile-miniapp`

These are additive test commands. They do not replace or edit `/start`, `*`, `/finish_main_photos`, `ReadMe`, or `finish_album`.

## 1. Command name: `/miniapp_link`

Purpose: generate a user-bound webhook URL for the JSON receiver and send it only to the authorized admin.

```python
ADMIN_ID = 102875502

current_user_id = user.id if hasattr(user, "id") else user

if str(current_user_id) != str(ADMIN_ID):
    bot.sendMessage("⛔ این فرمان فقط برای مدیر ربات فعال است.")
else:
    try:
        webhook_url = libs.Webhook.getUrlFor(
            "miniapp_receive",
            user_id=ADMIN_ID
        )

        if not webhook_url:
            bot.sendMessage("❌ ساخت نشانی آزمایشی Webhook ناموفق بود.")
        else:
            bot.sendMessage(
                "🔐 نشانی محرمانه Webhook آزمایشی ساخته شد.\n\n"
                + str(webhook_url)
                + "\n\n"
                + "این نشانی را در کد مرورگر قرار ندهید و برای دیگران ارسال نکنید. "
                + "در مرحله بعد فقط از سمت سرور واسط استفاده خواهد شد."
            )
    except Exception as e:
        bot.sendMessage("❌ خطا در ساخت Webhook: " + str(e))
```

## 2. Command name: `miniapp_receive`

Purpose: accept only a small JSON ping test. It does not accept or process image data, create an ad, change ad state, approve, reject, or publish.

```python
ADMIN_ID = 102875502

current_user_id = user.id if hasattr(user, "id") else user

if str(current_user_id) != str(ADMIN_ID):
    Api.setWebhookResult({
        "ok": False,
        "error": "unauthorized_target_user"
    })
else:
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

        if event_name != "miniapp_ping":
            Api.setWebhookResult({
                "ok": False,
                "error": "unsupported_test_event"
            })
        elif not isinstance(request_id, str) or len(request_id) < 1 or len(request_id) > 64:
            Api.setWebhookResult({
                "ok": False,
                "error": "invalid_request_id"
            })
        else:
            Api.setWebhookResult({
                "ok": True,
                "event": "miniapp_ping",
                "request_id": request_id,
                "bot": "B2T_OCR_create_post",
                "admin_id": ADMIN_ID
            })
```

## Test request

Send this JSON from a server-side test client to the generated webhook URL. Do not put the webhook URL in browser JavaScript or a public repository.

```json
{
  "event": "miniapp_ping",
  "request_id": "test-001"
}
```

Expected successful response:

```json
{
  "ok": true,
  "event": "miniapp_ping",
  "request_id": "test-001",
  "bot": "B2T_OCR_create_post",
  "admin_id": 102875502
}
```

## Safety and verification boundary

- The webhook URL is a bearer secret; keep it on the server side only.
- The receiver is intentionally JSON-only for this first test. Official TBC documentation confirms JSON and form-urlencoded webhook bodies; multipart/raw image upload is not yet verified.
- A successful ping proves command invocation and JSON delivery only. It does not prove original-image transfer.
- No production webhook, BotFather Mini App setting, live workflow command, merge, or deployment is changed by this command pack.
- Do not enable the Mini App handoff or management controls until server-side Telegram Mini App `initData` validation, secret handling, idempotency, and original-image transport have passed separate tests.
