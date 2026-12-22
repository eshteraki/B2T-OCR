# B2T-OCR PaddleOCR Migration — Quality Gate

## Decision and safety boundary

The selected target architecture is PaddleOCR in the browser, replacing Tesseract on the public OCR page only after quality acceptance. The existing public page and the currently successful telemetry implementation must remain unchanged until the user explicitly approves the final migration and deployment.

Work for this migration belongs on `feature/paddleocr-main-migration`. Do not merge this branch into `main`, publish a GitHub Pages change, or deploy a Worker as part of ordinary development.

## Current baseline

- `index.html` is the current public page and uses Tesseract.js.
- `integration-telemetry-test.html` is the separate PaddleOCR + Turnstile + Worker + D1 test page.
- The successful end-to-end telemetry path has been observed in D1 as `reserved → sent → completed` for one image, with `succeeded=1`, `failed=0`, and `partial=false`.
- An earlier batch produced `unknown` with `terminal_event_delivery_failed`; this remains an intermittent issue to investigate if it recurs.
- OCR runs locally in the browser. Image bytes must never be sent to the telemetry Worker.
- Telemetry is observational only: no per-user or global usage caps, and no token/quota enforcement.

## Quality evaluation protocol

A migration decision must be based on a labeled corpus, not OCR confidence scores alone.

For each test image, preserve:
1. The original image and a stable sample ID.
2. Human-verified ground-truth text, preserving meaningful Persian words, digits, prices, and field values.
3. Ground-truth price as a normalized integer string, or an explicit label such as `negotiable`, `free`, `not_present`, or `unreadable`.
4. Image characteristics: screenshot/photo, resolution, compression, blur, rotation, contrast, and presence of UI overlays.
5. The OCR output and structured debug report from PaddleOCR.

Include representative cases:
- Clear Divar-style screenshots with Persian text.
- Prices with Persian, Arabic-Indic, and Latin digits.
- Prices with and without thousands separators and currency labels.
- Long descriptions, short labels, mixed Persian/Latin text, and numerals embedded in prose.
- Low-resolution, compressed, blurred, skewed, and partially cropped images.
- Screenshots where nearby UI text (timestamps, category labels, warning banners) could be mistaken for listing fields.
- Images with no price, negotiable price, or unreadable price.

Do not use the OCR engine's own output as ground truth. Ground truth must be manually verified.

## Metrics

Report at least:
- Character error rate (CER) on normalized text.
- Word error rate (WER) on normalized text.
- Exact-match accuracy for price values.
- False-price rate: incorrect numeric values emitted as if confirmed.
- Coverage: fraction of images for which a price is confidently extracted.
- Manual-review rate: fraction correctly withheld for human review.
- Per-field accuracy for title, location, condition, size/specification, and other important listing fields where labels are available.
- Processing time and peak memory where measurable on desktop and mobile browsers.

Normalization may unify Persian/Arabic character variants and digit scripts for scoring, but must not silently alter the underlying OCR output. Punctuation and separators should be normalized only in a documented scoring layer.

## Price safety rules

- A structurally valid number is not necessarily the correct price.
- Multiple image transformations processed by the same model are correlated readings, not fully independent evidence. Do not describe agreement between them as statistically independent confirmation.
- Never auto-confirm a price solely because it has valid digit count/grouping or a high OCR confidence score.
- If candidates disagree, the price is absent, or the region is ambiguous, return an explicit manual-review state.
- A wrong confirmed price is more harmful than withholding a price. Track false-price rate separately from coverage.

## Iteration workflow

1. Preserve the current successful test page as the baseline.
2. Collect a small labeled corpus spanning clear, typical, and difficult cases.
3. Reproduce each image against the same PaddleOCR model versions and settings.
4. Record OCR output, price candidates, crop geometry, confidence, and runtime.
5. Change one variable at a time (crop geometry, preprocessing, detection limits, recognition settings, or post-processing).
6. Re-run the entire corpus after each change and compare metrics against the baseline.
7. Add regression cases for every previously observed failure before accepting a fix.
8. Test desktop and mobile browsers, including repeated runs and multi-image batches.
9. Re-run the telemetry acceptance checks: session success, and same-request `reserved → sent → completed`; also verify failed and pagehide/unknown behavior.
10. Only after quality acceptance and explicit user approval, prepare a PR for the public-page migration. Do not deploy the Worker again unless separately authorized.

## Current known investigation items

- Experiment 21 now treats its left/right split strictly as a geometric diagnostic. Text, currency labels, and digit groups may cross either crop boundary; these results do not feed price decisions.
- The current price consensus groups outputs from multiple transformations of the same PaddleOCR model. Matching candidates are now labeled as correlated preprocessing corroboration, not independent confirmation, and remain subject to manual review. The UI only displays a confirmed price if a future, genuinely independent validation path explicitly returns `independent_validation_passed`.
- The earlier `terminal_event_delivery_failed` event should be monitored; a later run completed successfully with all three lifecycle events.
- Price-region diagnostics now record every OCR box on the same row with its bounds, vertical-overlap ratio, and side relative to the label. The current selector still chooses the best-overlapping box to the left of the label; this remains a layout assumption to validate against the labeled image corpus, not a universal RTL rule.
- The public `index.html` has not yet been migrated and must remain unchanged during quality work.

## Acceptance gate

No numeric quality threshold is pre-approved in this document. Establish thresholds after inspecting the labeled corpus and the user's tolerance for missed fields versus incorrect extracted values. In particular, agree on the acceptable false-price rate before allowing any price to be presented as confirmed.
