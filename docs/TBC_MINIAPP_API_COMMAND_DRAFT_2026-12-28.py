# TBC command name: miniapp_api
# Additive command only. Do not edit existing commands.
# Required .env globals:
# BRIDGE_SHARED_SECRET, IMAGE_DELIVERY_MODE, MAX_IMAGE_BYTES
# TEST_DESTINATION_CHAT_ID must be configured only after its exact value is confirmed.

def api_reply(data):
    Api.setWebhookResult(data)

def api_safe_id(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value) is not None

def api_get_payload():
    if isinstance(options, dict):
        return options.get("json")
    return getattr(options, "json", None)

def api_get_headers():
    if isinstance(options, dict):
        return options.get("headers")
    return getattr(options, "headers", None)

def api_get_record(request_id):
    return Bot.getData("miniapp_ad_" + request_id)

def api_save_record(record):
    Bot.saveData("miniapp_ad_" + record["request_id"], record)

headers = api_get_headers()
payload = api_get_payload()

if not isinstance(headers, dict):
    api_reply({"ok": False, "error": "bridge_headers_required"})
else:
    bridge_user = str(headers.get("X-B2T-Bridge-User", ""))
    bridge_timestamp = str(headers.get("X-B2T-Bridge-Timestamp", ""))
    bridge_nonce = str(headers.get("X-B2T-Bridge-Nonce", ""))
    bridge_signature = str(headers.get("X-B2T-Bridge-Signature", ""))

    try:
        timestamp_number = int(bridge_timestamp)
        current_timestamp = int(time.time())
        timestamp_valid = abs(current_timestamp - timestamp_number) <= 120
    except Exception:
        timestamp_valid = False

    signed_message = bridge_user + "\n" + bridge_timestamp + "\n" + bridge_nonce

    bridge_valid = False
    try:
        bridge_valid = (
            bridge_user == "102875502"
            and timestamp_valid
            and 16 <= len(bridge_nonce) <= 80
            and len(bridge_signature) == 64
            and libs.security.hmac_verify(
                BRIDGE_SHARED_SECRET,
                signed_message,
                bridge_signature,
                algorithm="sha256"
            )
        )
    except Exception:
        bridge_valid = False

    # Best-effort replay protection: accept each signed nonce once.
    # Keep only recent entries to bound Bot.saveData storage.
    if bridge_valid:
        try:
            nonce_cache = Bot.getData("miniapp_nonce_cache") or []
            if not isinstance(nonce_cache, list):
                nonce_cache = []

            nonce_now = int(time.time())
            recent_cache = []
            nonce_seen = False

            for nonce_item in nonce_cache:
                if not isinstance(nonce_item, dict):
                    continue
                try:
                    item_time = int(nonce_item.get("timestamp", 0))
                except Exception:
                    continue
                if item_time >= nonce_now - 600:
                    recent_cache.append(nonce_item)
                    if nonce_item.get("nonce") == bridge_nonce:
                        nonce_seen = True

            if nonce_seen:
                bridge_valid = False
            else:
                recent_cache.append({
                    "nonce": bridge_nonce,
                    "timestamp": nonce_now
                })
                Bot.saveData("miniapp_nonce_cache", recent_cache[-500:])
        except Exception:
            # Fail closed if replay-cache storage is unavailable.
            bridge_valid = False

    if not bridge_valid:
        api_reply({"ok": False, "error": "bridge_authentication_failed"})

    elif not isinstance(payload, dict):
        api_reply({"ok": False, "error": "json_object_required"})

    else:
        event_name = payload.get("event")
        request_id = payload.get("request_id")

        if event_name == "submit_ad":
            image_base64 = payload.get("image_base64")
            image_mime = payload.get("image_mime")
            image_name = payload.get("image_name")
            caption = payload.get("caption")
            category = payload.get("category")
            subcategory = payload.get("subcategory")
            price = payload.get("price", "")

            if not api_safe_id(request_id):
                api_reply({"ok": False, "error": "invalid_request_id"})

            elif api_get_record(request_id):
                api_reply({
                    "ok": True,
                    "duplicate": True,
                    "request_id": request_id,
                    "status": api_get_record(request_id).get("status")
                })

            elif not isinstance(image_base64, str) or not (20 <= len(image_base64) <= 1600000):
                api_reply({"ok": False, "error": "invalid_or_oversized_image"})

            elif not isinstance(caption, str) or not (1 <= len(caption) <= 1024):
                api_reply({"ok": False, "error": "caption_length_invalid"})

            elif image_mime not in ["image/jpeg", "image/png", "image/webp"]:
                api_reply({"ok": False, "error": "unsupported_image_type"})

            elif not isinstance(image_name, str) or not (1 <= len(image_name) <= 120):
                api_reply({"ok": False, "error": "invalid_image_name"})

            elif not isinstance(category, str) or not (1 <= len(category) <= 80):
                api_reply({"ok": False, "error": "invalid_category"})

            elif not isinstance(subcategory, str) or not (1 <= len(subcategory) <= 80):
                api_reply({"ok": False, "error": "invalid_subcategory"})

            elif not isinstance(price, str) or len(price) > 100:
                api_reply({"ok": False, "error": "invalid_price"})

            else:
                try:
                    image_bytes = base64.b64decode(image_base64)
                    max_image_bytes = int(MAX_IMAGE_BYTES)

                    signature_ok = False
                    if image_mime == "image/png":
                        signature_ok = image_bytes[:8] == b"\x89PNG\r\n\x1a\n"
                    elif image_mime == "image/jpeg":
                        signature_ok = image_bytes[:3] == b"\xff\xd8\xff"
                    elif image_mime == "image/webp":
                        signature_ok = (
                            image_bytes[:4] == b"RIFF"
                            and image_bytes[8:12] == b"WEBP"
                        )

                    if len(image_bytes) < 12 or len(image_bytes) > max_image_bytes:
                        api_reply({"ok": False, "error": "decoded_image_size_invalid"})

                    elif not signature_ok:
                        api_reply({"ok": False, "error": "image_signature_mismatch"})

                    else:
                        record = {
                            "request_id": request_id,
                            "status": "pending_review",
                            "submitter_id": bridge_user,
                            "caption": caption,
                            "category": category,
                            "subcategory": subcategory,
                            "price": price,
                            "image_mime": image_mime,
                            "image_name": image_name,
                            "image_bytes": len(image_bytes),
                            "created_at": current_timestamp,
                            "updated_at": current_timestamp,
                            "rejection_reason": "",
                            "published_message_id": 0
                        }

                        index = Bot.getData("miniapp_ad_index") or []
                        if not isinstance(index, list):
                            index = []

                        Bot.saveData("miniapp_image_" + request_id, image_base64)
                        api_save_record(record)

                        if request_id not in index:
                            index.append(request_id)
                        if len(index) > 200:
                            index = index[-200:]
                        Bot.saveData("miniapp_ad_index", index)

                        api_reply({
                            "ok": True,
                            "request_id": request_id,
                            "status": "pending_review",
                            "image_bytes": len(image_bytes)
                        })

                except Exception as e:
                    try:
                        Bot.deleteData("miniapp_image_" + str(request_id))
                    except Exception:
                        pass
                    api_reply({
                        "ok": False,
                        "error": "ad_storage_failed",
                        "detail": str(e)[:160]
                    })

        elif event_name == "list_ads":
            index = Bot.getData("miniapp_ad_index") or []
            items = []
            if isinstance(index, list):
                for item_id in reversed(index[-50:]):
                    item = api_get_record(item_id)
                    if isinstance(item, dict):
                        items.append({
                            "request_id": item.get("request_id"),
                            "status": item.get("status"),
                            "caption": item.get("caption"),
                            "category": item.get("category"),
                            "subcategory": item.get("subcategory"),
                            "price": item.get("price"),
                            "image_name": item.get("image_name"),
                            "created_at": item.get("created_at"),
                            "updated_at": item.get("updated_at"),
                            "rejection_reason": item.get("rejection_reason")
                        })
            api_reply({"ok": True, "items": items})

        elif event_name == "get_ad":
            if not api_safe_id(request_id):
                api_reply({"ok": False, "error": "invalid_request_id"})
            else:
                record = api_get_record(request_id)
                if not isinstance(record, dict):
                    api_reply({"ok": False, "error": "ad_not_found"})
                else:
                    api_reply({"ok": True, "item": record})

        elif event_name == "approve_ad":
            if not api_safe_id(request_id):
                api_reply({"ok": False, "error": "invalid_request_id"})
            else:
                record = api_get_record(request_id)
                if not isinstance(record, dict):
                    api_reply({"ok": False, "error": "ad_not_found"})
                elif record.get("status") != "pending_review":
                    api_reply({
                        "ok": False,
                        "error": "invalid_status_transition",
                        "status": record.get("status")
                    })
                else:
                    record["status"] = "approved"
                    record["updated_at"] = int(time.time())
                    api_save_record(record)
                    api_reply({
                        "ok": True,
                        "request_id": request_id,
                        "status": "approved"
                    })

        elif event_name == "reject_ad":
            reason = payload.get("reason")
            if not api_safe_id(request_id):
                api_reply({"ok": False, "error": "invalid_request_id"})
            elif not isinstance(reason, str) or not (1 <= len(reason) <= 500):
                api_reply({"ok": False, "error": "rejection_reason_required"})
            else:
                record = api_get_record(request_id)
                if not isinstance(record, dict):
                    api_reply({"ok": False, "error": "ad_not_found"})
                elif record.get("status") not in ["pending_review", "approved"]:
                    api_reply({
                        "ok": False,
                        "error": "invalid_status_transition",
                        "status": record.get("status")
                    })
                else:
                    record["status"] = "rejected"
                    record["rejection_reason"] = reason
                    record["updated_at"] = int(time.time())
                    api_save_record(record)
                    Bot.deleteData("miniapp_image_" + request_id)
                    api_reply({
                        "ok": True,
                        "request_id": request_id,
                        "status": "rejected"
                    })

        elif event_name == "publish_ad":
            if not api_safe_id(request_id):
                api_reply({"ok": False, "error": "invalid_request_id"})
            else:
                record = api_get_record(request_id)
                if not isinstance(record, dict):
                    api_reply({"ok": False, "error": "ad_not_found"})
                elif record.get("status") != "approved":
                    api_reply({
                        "ok": False,
                        "error": "ad_not_approved",
                        "status": record.get("status")
                    })
                else:
                    try:
                        destination_id = int(TEST_DESTINATION_CHAT_ID)
                    except Exception:
                        destination_id = 0

                    if destination_id == 0:
                        api_reply({
                            "ok": False,
                            "error": "test_destination_not_configured"
                        })
                    else:
                        image_base64 = Bot.getData("miniapp_image_" + request_id)
                        if not isinstance(image_base64, str):
                            api_reply({"ok": False, "error": "stored_image_not_found"})
                        else:
                            try:
                                image_bytes = base64.b64decode(image_base64)
                                record["status"] = "publishing"
                                record["updated_at"] = int(time.time())
                                api_save_record(record)

                                if IMAGE_DELIVERY_MODE == "photo":
                                    sent = bot.sendPhoto(
                                        image_bytes,
                                        caption=record["caption"],
                                        chat_id=destination_id
                                    )
                                elif IMAGE_DELIVERY_MODE == "document":
                                    sent = bot.sendDocument(
                                        image_bytes,
                                        caption=record["caption"],
                                        visible_file_name=record["image_name"],
                                        chat_id=destination_id
                                    )
                                else:
                                    raise ValueError("invalid_image_delivery_mode")

                                record["status"] = "published_test"
                                record["published_message_id"] = int(sent.message_id)
                                record["updated_at"] = int(time.time())
                                api_save_record(record)
                                Bot.deleteData("miniapp_image_" + request_id)

                                api_reply({
                                    "ok": True,
                                    "request_id": request_id,
                                    "status": "published_test",
                                    "message_id": record["published_message_id"]
                                })

                            except Exception as e:
                                record["status"] = "publish_uncertain"
                                record["updated_at"] = int(time.time())
                                api_save_record(record)
                                api_reply({
                                    "ok": False,
                                    "error": "publish_result_uncertain_manual_check_required",
                                    "detail": str(e)[:160]
                                })

        else:
            api_reply({"ok": False, "error": "unsupported_event"})
