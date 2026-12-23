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
- Price-region diagnostics now record every OCR box on the same row with its bounds, vertical-overlap ratio, and side relative to the label. The test page also OCRs a full-width strip around the price-label row so that both sides remain observable without assuming a universal RTL/LTR value position. This strip is diagnostic-only and is explicitly excluded from candidate grouping and selection; the legacy narrow pass remains unchanged and is still a layout assumption to validate against the labeled corpus.
- The full-width diagnostic canvas is now bounded to at most 12 megapixels and 8,192 pixels on either dimension. Its actual dimensions, scale, and pixel count are included in the JSON report so large screenshots cannot create unbounded diagnostic-canvas allocations.
- Price parsing now marks all-zero digit strings as structurally invalid, even if their length and grouping otherwise look plausible. Semantic price states are collected from both the original OCR boxes aligned with the price row and all second-pass OCR variants, with original geometry retained where available.
- The page's **کپی کامل گزارش** action includes original OCR item objects (including geometry when returned by the engine), price-row candidate regions, all price-pass outputs, Experiment 21 output, and internal-memory diagnostics. The user can share the copied report without uploading the source images.
- The public `index.html` has not yet been migrated and must remain unchanged during quality work.

## Acceptance gate

No numeric quality threshold is pre-approved in this document. Establish thresholds after inspecting the labeled corpus and the user's tolerance for missed fields versus incorrect extracted values. In particular, agree on the acceptable false-price rate before allowing any price to be presented as confirmed.


## Labeled corpus — first nine real listing screenshots (2026-12-23)

The user supplied nine human-labeled reference prices and the corresponding OCR/debug reports. The reports support a first failure analysis, but the original image pixels are not embedded in this document; geometric conclusions remain provisional until the image files are directly inspected.

| Sample | Listing | Ground-truth price (toman) | Normal price-pass result | Assessment |
|---|---|---:|---|---|
| 1 | MacBook | 1,000,000,000 | 1,005,005,000; 1,505,505,500 | Two valid but conflicting candidates; neither exact |
| 2 | White Vans shoes | 2,800,000 | 2,805,000; 2,805,500 | Two valid but conflicting candidates; neither exact |
| 3 | Electric scooter | 89,700,000 | No structurally valid candidate | Withheld correctly; split diagnostic was not a validated price |
| 4 | Wedding dress | 15,000,000 | 15,005,000 | One plausible candidate, +5,000; agreement across two transforms is correlated, not independent |
| 5 | Honda Click 1403 | 840,000,000 | 840,005,505; 820,000,000 | Conflicting candidates; one is close but neither is exact |
| 6 | Moulinex air fryer | 2,500,000 | 2,500,000 | Exact candidate from only one preprocessing variant; correctly withheld |
| 7 | Shahneshin Armineh | 6,900,000 | 6,905,005; 4,900,000 | Conflicting candidates; one is close, the other is materially wrong |
| 8 | Accessories | 500,000 | No valid candidate; adaptive pass emitted zero | Zero is structurally plausible under the current parser but is not a valid listing price |
| 9 | Golden Hermes Diesel shoes | 14,000,000 | No structurally valid candidate; OCR mostly read «مقطوع» plus a stray digit | Experiment 21 right crop read 12,000,000 alongside «تومان»; this is 2,000,000 below ground truth and remains diagnostic-only |

### Aggregate observations

- All 9 images completed OCR successfully; this is processing success, not field accuracy.
- At least one structurally valid numeric candidate appeared in 6/9 samples (66.7%). Three samples (3, 8, 9) produced no valid price candidate in the normal second pass.
- No sample produced an independently validated price. Sample 6 did contain an exact candidate, but it appeared in only one preprocessing variant; the system correctly withheld confirmation.
- The six samples with structurally valid candidates still include conflicting or inaccurate values. Structural validity and OCR confidence are not correctness measures.
- Sample 9 is a clear failure of current price-region extraction: the normal pass selected a mixed text/number box (قامو١), while the split diagnostic returned 12,000,000 despite the human label 14,000,000. The diagnostic does not rescue the normal pass and must not be used as a fallback price.
- The 9-image set supports the existing conservative policy: do not auto-confirm prices. It is not broad enough to establish a production-quality accuracy threshold.

### Failure analysis and next experiments

1. **Price-region localization is the first bottleneck to investigate.** The current selector chooses a single best-overlapping OCR box to the left of the «قیمت» label. A single box can contain a currency word, «مقطوع», stray glyphs, or only part of the numeric amount. The assumption that one box is the price value is not supported by these nine examples.
2. **Preserve all aligned candidate boxes rather than selecting one prematurely.** Add a diagnostic full-row crop on the value side of the price label, alongside the existing narrow crop. Record original bounds and every OCR box/candidate from each crop. Do not feed this diagnostic into price selection until evaluated across all nine images.
3. **Separate semantic price states from numeric parsing.** Detect and report labels such as «مقطوع», «توافقی», «رایگان», and «تماس بگیرید» separately from numeric tokens. A stray one-digit token or a zero-only token must never be treated as a price.
4. **Do not tune the split point from sample 9 alone.** The 12,000,000 result is wrong; changing the split percentage to make it approach 14,000,000 would overfit one screenshot.
5. **Re-run all nine samples after any change**, comparing candidate recall, exact-price matches, false numeric candidates, and manual-review rate. Preserve all candidate outputs and the conservative manual-review state.
6. **Obtain original image pixels for geometric diagnosis.** The text/JSON reports provide OCR coordinates and output but cannot show whether the crop contains clipped digits, overlapping UI text, or compression artifacts.

### Current decision

Keep PaddleOCR on the feature branch and keep the public Tesseract page unchanged. Do not merge or deploy. The next code experiment should be diagnostic-only: broaden price-row observation and improve semantic classification, without allowing the new diagnostic to choose or confirm a price.


### Repeat execution after ONNX Runtime WASM fix — sample 9 (2026-12-23)

The user reran the same Golden Hermes Diesel shoes screenshot after the explicit ONNX Runtime WASM asset-path change (commit `538cb640671b045a0bb27502dbc182b89c073112`). This confirms the browser OCR engine now initializes and completes inference:

- Image processing: 1/1 succeeded; detection 1,061.8 ms; recognition 5,886.1 ms; total 6,983.7 ms; 21 detected and recognized boxes.
- Detection model (4.6 MB), Persian recognition model (7.7 MB), and dictionary all loaded successfully. The earlier WASM backend initialization failure is no longer present in this run.
- Full-page text was partially readable (e.g. product title «کفش گلدن هرمس دیزل»), but multiple Persian words were still corrupted or reversed; this is not yet a full-text quality pass.
- Normal price pass again found no structurally valid amount. OCR mixed the «قیمت» label with a stray digit («قامو١»); all normal/variant candidates were rejected.
- Experiment 21 again isolated «مقطوع» on one side and «تومان» plus «۱۲،۰۰،۰۰۰» on the other. The recognized amount has confidence 0.6909 and is 12,000,000 toman, while the user's labeled reference for this sample is 14,000,000 toman: a 2,000,000-toman (14.3%) under-read. It remains diagnostic-only and must not be surfaced as a selected price.
- This repeat confirms the previous observation rather than providing independent validation: same image, same OCR model family, same incorrect split-diagnostic amount.

**Updated status:** WASM/runtime loading blocker resolved on the preview branch. OCR execution is operational, but price extraction still fails the labeled sample 9 and must remain manual-review-only. No production page change, merge, or deployment is authorized.


### Final price-extraction attempt — continuous value-side crop (2026-12-23)

The final permitted code attempt adds one bounded OCR pass to `integration-telemetry-test.html`:

- Detect the «قیمت» label from the original OCR geometry and crop the complete adjacent value-side strip from the left image edge to just before the label.
- OCR that entire strip continuously at up to 3.5× scale, with the same 12-megapixel / 8,192-pixel memory caps. No arbitrary left/right split is used for this pass.
- Preserve the existing narrow crop and full-width diagnostic. The full-width strip remains diagnostic-only; the new continuous value-side crop is included among price candidates and semantic observations.
- Do not infer a corrected amount from context, price plausibility, or agreement between transforms. The same PaddleOCR model's repeated readings remain correlated; no amount is auto-confirmed by this change. Ambiguous or conflicting results stay manual-review-only.

This is a single targeted geometry experiment, not evidence of improved accuracy yet. The required final evaluation is a fresh run against the same nine labeled samples, recording exact price matches, incorrect numeric candidates, candidate coverage, and manual-review rate. The nine source images are not all present in the Library; only the available stored images/reports can be checked locally, so the complete nine-image rerun still requires the user's local test selection. No Qwen-vs-Paddle comparison result is currently documented; the historical Groq logs establish request usage/limits, not per-image accuracy.

**Attempt status:** code committed to `feature/paddleocr-main-migration` as `509bf920dfa3810ed67adc0c7050f327678bd06f`. GitHub Actions validation passed (run `51207674207`, `syntax-check` success). The one final preview image run is still required. Do not merge, change GitHub Pages `main`, or deploy the Worker.
