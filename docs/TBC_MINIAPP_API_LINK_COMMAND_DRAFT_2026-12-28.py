# TBC command name: /miniapp_api_link
# Generates the final webhook URL for miniapp_api.
# Run only as the manager. Keep the returned URL private.

ADMIN_ID = 102875502

current_user_id = message.from_user.id

if str(current_user_id) != str(ADMIN_ID):
    bot.sendMessage("⛔ این فرمان فقط برای مدیر ربات فعال است.")
else:
    try:
        webhook_url = libs.Webhook.getUrlFor(
            "miniapp_api",
            user_id=ADMIN_ID
        )

        if not webhook_url:
            bot.sendMessage("❌ ساخت نشانی Webhook نهایی ناموفق بود.")
        else:
            bot.sendMessage(
                "🔐 نشانی محرمانه اتصال Mini App ساخته شد.\n"
                "این نشانی را در اختیار هیچ‌کس قرار نده و در چت یا تصویر صفحه منتشر نکن.\n\n"
                + str(webhook_url)
            )
    except Exception as e:
        bot.sendMessage("❌ خطا در ساخت Webhook: " + str(e))
