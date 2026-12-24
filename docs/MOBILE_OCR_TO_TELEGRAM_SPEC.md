# Mobile OCR-to-Telegram Publisher — Product and Technical Specification

## Status
- Development branch: `feature/mobile-ad-to-telegram`
- The prototype currently lives at `mobile-post-builder.html`.
- The production/main branch and existing Render deployment must remain unchanged until the user separately approves release.
- The prototype is a browser-only draft builder. Live Telegram publishing is not implemented or enabled.

## Exact user workflow
1. The user selects one or more images whose text should be extracted. These are OCR source images only.
2. The browser runs Persian/English OCR on those images. OCR must extract listing text, not detect, infer, or generate price candidates.
3. The user reviews and edits the extracted text.
4. Only after text editing is complete, the user separately selects the main image for the Telegram post. This main image may be different from every OCR source image.
5. The user enters the price manually in a separate editable text field. Price must never be extracted, inferred, or guessed by OCR. Editing the price text must not alter any image pixels.
6. The app combines the final edited text and manually entered price into an editable caption, attaches the separately selected main post image, and displays a preview.
7. The final screen presents two clear actions: “ارسال به تلگرام” and “انصراف”.
8. A future secure publisher may send the post only after the user explicitly presses “ارسال به تلگرام”. No automatic or background publishing is allowed.
9. On success, show the canonical Telegram post link. On a definite failure, retain the draft so the user can retry without repeating OCR or editing.
10. “انصراف” before publishing requires confirmation, clears the draft, and sends nothing. If a publish request is ever in flight, the UI must not claim it was cancelled unless the server can prove Telegram did not accept the post. Once Telegram accepts a post, this UI cannot undo publication.

## Image and price integrity
- OCR source images and the main post image are separate selections and separate roles. OCR source images must never be attached to the post automatically.
- The selected main post image must be the media sent with the final caption.
- Price is manually entered and remains independent from the image.
- A separately requested price crop, if included in a later UI iteration, must be taken from the original source image using integer coordinates and native pixel dimensions. It must not be resized, sharpened, denoised, thresholded, recolored, contrast-adjusted, or otherwise preprocessed.
- Keep the original uploaded file unchanged. JPEG decoding/re-encoding can change pixel values; do not claim exact pixel identity unless tests prove it. If exact preservation cannot be guaranteed, retain the original and disclose the limitation.
- The OCR engine may use a separate in-memory working copy for text extraction, but that copy must never replace the selected main post image or be used as a source for any promised pixel-exact crop.

## Current prototype scope
- Mobile-first, responsive, right-to-left Persian interface.
- Phase A: multiple OCR source image selection, browser-side Persian/English Tesseract.js OCR, editable extracted text.
- Phase B: separate main-image selection, manually editable price field, editable caption, and preview.
- Cancel confirmation clears the local draft and revokes its preview object URL.
- The “ارسال به تلگرام” control is deliberately non-publishing in this prototype. It displays a clear message that the secure backend is not yet connected.
- This prototype has not yet been verified on physical Android/iOS devices or in a real browser session. Static source checks are not a substitute for runtime testing.

## OCR engine
- The repository contains a Tesseract.js public page and a browser PaddleOCR experiment.
- The old OCR page and PaddleOCR experiments include automatic price-candidate logic. That logic must not be reused in the new publishing workflow.
- Evaluate Tesseract.js and browser PaddleOCR for Persian non-price text quality and mobile runtime against the existing user-verified nine-image corpus. The price values are not OCR targets.
- OCR output is untrusted draft text and remains editable.

## Telegram publishing architecture
- Never put a Telegram bot token in browser code, HTML, JavaScript, or repository files.
- Publishing must go through a server-side endpoint with the bot token stored only as a deployment secret.
- The endpoint must authenticate/authorize the publisher, validate the request, constrain the destination and payload sizes, and prevent duplicate sends with an idempotency key.
- First intended destination: `@divartotelegram`.
- Before enabling live publishing, confirm that the bot is an administrator in the destination channel with permission to post.
- Respect Telegram caption/message length and media constraints.
- Return the published message identifier and canonical channel post URL.
- Do not turn the existing telemetry Worker into a publisher without a separate security review and explicit implementation. Its current role is usage telemetry only.
- An in-flight or timed-out request with an unknown Telegram outcome requires a server-side status/idempotency design. A browser abort alone cannot guarantee cancellation.

## Existing repository findings
- `main/index.html` is a responsive Tesseract.js OCR-only page with editable raw text and copy/download actions. It does not create structured listing posts or publish to Telegram. It also contains automatic price-candidate OCR logic that is out of scope.
- `main/paddleocr-test.html` and `main/integration-telemetry-test.html` are experimental PaddleOCR pages. Their price diagnostics must not be used in the final workflow.
- `worker/index.js` exposes `/health`, `/api/session`, and `/api/usage` for telemetry. It does not expose a Telegram publishing endpoint.
- `worker/README.md` states that OCR runs in the browser and image files are not uploaded to the telemetry Worker.
- `vendor/paddleocr.bundle.js` is approximately 10.9 MB, so first-load time, caching, memory use, and mobile performance require measurement.
- The existing telemetry Worker and current deployment are not to be changed as part of this feature without separate approval.

## Acceptance checks
- Works in current Android/iOS mobile browsers and desktop browsers without installing an app.
- Multiple OCR source images can be selected and processed in predictable order.
- OCR extracts non-price text only; no price candidate is displayed as an OCR result.
- Extracted text can be edited before selecting the main post image.
- Main post image is selected separately and is the only image attached by default.
- Price is manually entered, editable, and independent from all image pixels.
- Preview reflects the final caption and selected main image.
- No publishing network request occurs before the explicit publish click.
- Cancel before publishing clears the draft only after confirmation and sends nothing.
- Unknown/in-flight publish outcomes are never mislabeled as cancelled.
- Bot token is absent from all client assets and repository files.
- Unauthorized, malformed, oversized, and repeated publish requests are rejected safely.
- Definite publish failures preserve the draft; success returns a working Telegram post link.
- No merge, production deployment, or live Telegram publishing test without the user's separate approval.
