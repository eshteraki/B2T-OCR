# Mobile OCR-to-Telegram Publisher — Product and Technical Specification

## Status
Development branch: `feature/mobile-ad-to-telegram`
Base: current `main`
Production/main branch and the existing Render deployment must remain unchanged until the user separately approves release.

## Product goal
Provide one responsive web application that works in a mobile or desktop browser. A user selects listing screenshots, extracts non-price text, reviews and edits the listing, prepares a separate price image crop, and explicitly publishes the finished post to the Telegram channel.

## User workflow
1. Select one or more listing images from a phone or computer.
2. Run Persian/English OCR for listing text only. Price recognition and price OCR candidate generation are excluded from the publishing workflow.
3. Review and edit extracted fields (at minimum title, description, category, location/contact when present).
4. Select the price region from the original image and create a native-resolution crop. Do not resize, sharpen, denoise, threshold, recolor, increase contrast, or otherwise preprocess the price crop.
5. Enter or edit the price in a separate editable text field. The numeric price must never be inferred from OCR. The price text and price crop are independent: editing one must not alter the other.
6. Review the complete Telegram post, text, original listing image(s), price text, and price crop.
7. Only after the user presses the explicit “ارسال به تلگرام” button may a server-side publisher call the Telegram Bot API.
8. Show the resulting Telegram message link or a clear error. Never auto-publish.

## Price-image integrity
- Keep the original uploaded file unchanged and available throughout editing.
- Crop coordinates are measured against the original decoded image dimensions, not a resized OCR/preprocessing canvas.
- The crop must use integer source coordinates and the original pixel dimensions of the selected rectangle.
- No visual enhancement, resampling, or resizing is permitted for the price crop.
- Prefer lossless PNG output for the crop. Validate the output at native resolution against the corresponding source pixels where the browser's image decode/encode path permits.
- JPEG decoding and re-encoding can change pixel values even without an intentional filter. Investigate a lossless crop path for JPEG; do not claim byte/pixel identity unless tests prove it. If exact preservation cannot be guaranteed for a source format, retain the original image and clearly flag the limitation rather than silently altering the price.
- The OCR engine may process a separate in-memory working copy for non-price text, but that transformed copy must never be used to produce the price crop.

## OCR engine
- The repository contains a Tesseract.js public page and a browser PaddleOCR experiment.
- The existing PaddleOCR experiment contains automatic price-region detection and transformed price second passes. Those diagnostics must not be reused for the final price workflow.
- Evaluate the browser PaddleOCR implementation for Persian text quality and mobile runtime against the existing user-verified nine-image corpus. Ground-truth non-price text was user-approved; price values are not OCR targets.
- OCR results remain editable and must not be treated as verified facts.

## Telegram publishing architecture
- Browser code must never contain a Telegram bot token.
- Publishing must go through a server-side endpoint with the bot token stored only as a deployment secret.
- The endpoint must validate the request, constrain allowed destination and payload sizes, authenticate/authorize the publisher, and prevent accidental duplicate sends (idempotency key).
- The first intended destination is `@divartotelegram`.
- Confirm the bot is an administrator in the destination channel with permission to post before enabling live publishing.
- Support a text post and image/media attachments as required by the final post layout. Respect Telegram caption/message length and media-group constraints.
- Return the published message identifier and construct the canonical channel post URL.
- Do not use the existing telemetry Worker as a publisher without a separate security review and explicit implementation. Its current documented role is usage telemetry only.

## Existing repository findings
- `main/index.html` is a responsive Tesseract.js OCR-only page with editable raw text and copy/download actions. It does not create structured listing posts or publish to Telegram. It also contains automatic price-candidate OCR logic that is out of scope for the new workflow.
- `main/paddleocr-test.html` and `main/integration-telemetry-test.html` are experimental PaddleOCR pages. The price diagnostics create enlarged/processed canvases and perform second-pass price OCR; these must not be used to generate the final price image.
- `worker/index.js` exposes `/health`, `/api/session`, and `/api/usage` for telemetry. It does not expose a Telegram publishing endpoint.
- `worker/README.md` states that OCR runs in the browser and image files are not uploaded to the telemetry Worker.
- `vendor/paddleocr.bundle.js` is approximately 10.9 MB, so first-load time, caching, memory use, and mobile performance require measurement.
- The existing telemetry Worker and current deployment are not to be changed as part of this feature without separate approval.

## Acceptance checks
- Works in current Android/iOS mobile browsers and desktop browsers without installing an app.
- Multiple-image selection and predictable image ordering.
- OCR extracts non-price text; no price candidate is displayed as an OCR result.
- All extracted fields can be edited before publication.
- Price field is manually editable and independent of the crop.
- Crop uses original-image coordinates and native pixel dimensions; no resize/filter/preprocessing.
- The original source image remains intact.
- Preview exactly reflects the text and media intended for Telegram.
- No network publishing request occurs before the explicit publish click.
- Bot token is absent from all client assets and repository files.
- Unauthorized, malformed, oversized, and repeated publish requests are rejected safely.
- Successful publish returns a working Telegram post link.
- No merge, production deployment, or live Telegram publishing test without the user's separate approval.
