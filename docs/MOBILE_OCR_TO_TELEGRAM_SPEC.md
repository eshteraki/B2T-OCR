# Mobile OCR-to-Telegram Publisher — Product and Technical Specification

## Status
Development branch: `feature/mobile-ad-to-telegram`
Base: current `main`
Production/main branch and the existing Render deployment must remain unchanged until the user separately approves release.

## Product goal
Provide one responsive web application that works in a mobile or desktop browser. The user first supplies one or more images whose text should be extracted, reviews and edits the OCR result, then supplies the actual main image for the Telegram post. The application places the final edited text into that image's Telegram caption and prepares a post preview. The user can explicitly publish or cancel.

## Exact user workflow
1. **Provide OCR source images:** The user selects one or more images containing the listing information to be converted to text. These are source/reference images for text extraction; they are not automatically treated as the final Telegram post image.
2. **Extract text:** Run Persian/English OCR on the selected source images. OCR must extract listing text only. Price recognition and price OCR candidate generation are excluded.
3. **Review and edit text:** Display the extracted result in editable fields or an editable text area. The user can correct, add, remove, or rewrite any text. Nothing is final until the user accepts it for the next step.
4. **Provide the main post image:** After reviewing/editing the text, the user selects the actual main image that will accompany the Telegram post. Keep this image separate from the OCR source images unless the user deliberately selects the same file again.
5. **Prepare the post:** Use the final edited text as the Telegram caption of the main image. Show a preview containing the main image and the exact caption that will be sent. Do not silently add OCR source images as media.
6. **Editable price:** If a price is part of the caption, it must be a normal editable text value. It is never inferred from OCR; the user enters or edits it manually. Changing the price text must not alter the original image or its pixels. If a price-region crop is offered, it must be taken from the original image at native resolution without filters or resizing, and it remains independent of the editable price text.
7. **Final actions:** Place two clearly visible buttons side by side (or stacked on narrow mobile screens): **«ارسال به تلگرام»** and **«انصراف»**. They must have equal visual clarity; the cancel action must not be hidden in a menu.
8. **Publish:** Only pressing **«ارسال به تلگرام»** may initiate a server-side Telegram publishing request. No automatic or background publishing is allowed.
9. **Cancel:** Pressing **«انصراف»** before publication cancels the draft, discards the prepared post state after an appropriate confirmation, and returns the user to a safe start state. It must not send anything to Telegram. If a publish request has already been accepted by Telegram, cancellation cannot retract that published message; the interface must report the actual outcome honestly. While a request is still in flight, attempt cancellation only if the server/API can safely guarantee it; otherwise show that the result is pending and prevent a misleading claim that publication was cancelled.
10. **Result:** On success, show the resulting Telegram message link. On failure, show a clear error and preserve the draft so the user can retry without redoing OCR or text editing.

## Price-image integrity
- Keep each original uploaded file unchanged and available throughout editing.
- Do not use OCR to detect, read, guess, or auto-fill the price.
- The price is entered/edited manually as text.
- If a price-region crop is included in the UI, crop coordinates must be measured against the original decoded image dimensions, not a resized OCR/preprocessing canvas.
- The crop must use integer source coordinates and the original pixel dimensions of the selected rectangle.
- No visual enhancement, resampling, resizing, sharpening, denoising, thresholding, recoloring, contrast adjustment, or other preprocessing is permitted for the price crop.
- Prefer lossless PNG output for the crop. Validate the output at native resolution against the corresponding source pixels where the browser's image decode/encode path permits.
- JPEG decoding and re-encoding can change pixel values even without an intentional filter. Investigate a lossless crop path for JPEG; do not claim byte/pixel identity unless tests prove it. If exact preservation cannot be guaranteed for a source format, retain the original image and clearly flag the limitation rather than silently altering the price.
- The OCR engine may process a separate in-memory working copy for non-price text, but that transformed copy must never be used to produce the final post image or price crop.

## OCR engine
- The repository contains a Tesseract.js public page and a browser PaddleOCR experiment.
- The existing PaddleOCR experiment contains automatic price-region detection and transformed price second passes. Those diagnostics must not be reused for the final price workflow.
- Evaluate the browser PaddleOCR implementation for Persian text quality and mobile runtime against the existing user-verified nine-image corpus. Ground-truth non-price text was user-approved; price values are not OCR targets.
- OCR results remain editable and must not be treated as verified facts.
- The user must be able to use the complete workflow from a phone browser without keeping a laptop running or installing a mobile application.

## Telegram publishing architecture
- Browser code must never contain a Telegram bot token.
- Publishing must go through a server-side endpoint with the bot token stored only as a deployment secret.
- The endpoint must validate the request, constrain allowed destination and payload sizes, authenticate/authorize the publisher, and prevent accidental duplicate sends (idempotency key).
- The first intended destination is `@divartotelegram`.
- Confirm the bot is an administrator in the destination channel with permission to post before enabling live publishing.
- Publish the main post image with the final edited text as its caption. Respect Telegram caption/message length and image upload constraints.
- Return the published message identifier and construct the canonical channel post URL.
- Do not use the existing telemetry Worker as a publisher without a separate security review and explicit implementation. Its current documented role is usage telemetry only.
- Never claim cancellation succeeded if Telegram has already accepted the message. Distinguish a cancelled unsent draft, a safely cancelled in-flight request, a failed request, and an uncertain/pending result.

## Existing repository findings
- `main/index.html` is a responsive Tesseract.js OCR-only page with editable raw text and copy/download actions. It does not create structured listing posts or publish to Telegram. It also contains automatic price-candidate OCR logic that is out of scope for the new workflow.
- `main/paddleocr-test.html` and `main/integration-telemetry-test.html` are experimental PaddleOCR pages. The price diagnostics create enlarged/processed canvases and perform second-pass price OCR; these must not be used to generate the final price image.
- `worker/index.js` exposes `/health`, `/api/session`, and `/api/usage` for telemetry. It does not expose a Telegram publishing endpoint.
- `worker/README.md` states that OCR runs in the browser and image files are not uploaded to the telemetry Worker.
- `vendor/paddleocr.bundle.js` is approximately 10.9 MB, so first-load time, caching, memory use, and mobile performance require measurement.
- The existing telemetry Worker and current deployment are not to be changed as part of this feature without separate approval.

## Acceptance checks
- Works in current Android/iOS mobile browsers and desktop browsers without installing an app.
- User can select multiple OCR source images in step one.
- OCR extracts non-price text only; no price candidate is displayed as an OCR result.
- User can edit the extracted text before selecting the main post image.
- User then selects a separate main image for the post.
- The preview shows the selected main image with the exact final edited text as its caption.
- Price, when present, is manually entered/edited and remains independent of the image.
- Any optional price crop uses original-image coordinates and native pixel dimensions, with no resize/filter/preprocessing.
- The original source images remain intact.
- The final screen displays both «ارسال به تلگرام» and «انصراف» clearly, including on mobile.
- No publishing network request occurs before the explicit publish click.
- Cancel before sending leaves no Telegram post and safely clears/abandons the draft after confirmation.
- A pending/in-flight cancellation is reported honestly; the UI never claims to retract a message already accepted by Telegram.
- Bot token is absent from all client assets and repository files.
- Unauthorized, malformed, oversized, and repeated publish requests are rejected safely.
- Successful publish returns a working Telegram post link.
- On a clear failure, the draft remains available for retry.
- No merge, production deployment, or live Telegram publishing test without the user's separate approval.
