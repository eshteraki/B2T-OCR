# TBC command name: /miniapp_api_selftest
# Safe local checks only. No webhook, image publication, or external request.

ADMIN_ID = 102875502

if str(message.from_user.id) != str(ADMIN_ID):
    bot.sendMessage("⛔ این آزمون فقط برای مدیر ربات فعال است.")
else:
    checks = []

    try:
        secret_ok = isinstance(BRIDGE_SHARED_SECRET, str) and len(BRIDGE_SHARED_SECRET) >= 32
        checks.append(("env_secret", secret_ok))
    except Exception:
        secret_ok = False
        checks.append(("env_secret", False))

    try:
        if secret_ok:
            test_data = "B2T-OCR|TBC-SELFTEST|2026-12-28"
            test_signature = libs.security.hmac_sign(BRIDGE_SHARED_SECRET, test_data)
            hmac_ok = libs.security.hmac_verify(
                BRIDGE_SHARED_SECRET,
                test_data,
                test_signature
            )
            checks.append(("hmac_sign_verify", hmac_ok is True))
        else:
            checks.append(("hmac_sign_verify", False))
    except Exception:
        checks.append(("hmac_sign_verify", False))

    try:
        decoded = base64.b64decode("SGVsbG8=")
        checks.append(("base64_decode", decoded == b"Hello"))
    except Exception:
        checks.append(("base64_decode", False))

    try:
        test_key = "miniapp_selftest_" + str(ADMIN_ID)
        test_value = {"ok": True, "at": int(time.time())}
        Bot.saveData(test_key, test_value)
        stored_value = Bot.getData(test_key)
        storage_ok = isinstance(stored_value, dict) and stored_value.get("ok") is True
        Bot.deleteData(test_key)
        checks.append(("bot_storage", storage_ok))
    except Exception:
        checks.append(("bot_storage", False))

    passed = sum(1 for item in checks if item[1])
    lines = ["🧪 آزمون داخلی اتصال Mini App", ""]
    for name, ok in checks:
        label = {
            "env_secret": "تنظیم کلید در .env",
            "hmac_sign_verify": "امضای HMAC",
            "base64_decode": "رمزگشایی Base64",
            "bot_storage": "ذخیره‌سازی موقت ربات"
        }.get(name, name)
        lines.append(("✅ " if ok else "❌ ") + label)

    lines.extend(["", "نتیجه: " + str(passed) + " از " + str(len(checks)) + " آزمون موفق"])
    bot.sendMessage("\n".join(lines))
