# Verification report

## Release polish, 2026-12-30 (Windows, local)

This change adds the landing privacy policy, share image and release-bar toy, and reworks the iOS result sheet, privacy manifests and TestFlight guide. It also refreshes the README, docs and screenshots. No model, gate, metric or web scanner code changed. Checked on Windows 11 on top of `3a52169`:

- **CI counts.** The [run on `3a52169`](https://github.com/ChristenJacquottet/ripecheck/actions/runs/52026507083) passed **226** web unit, **52** Chromium and **215** Python tests, plus the synthetic pipeline.
- **`web/`:** `npm run check` passes (**226** unit tests, 24 files). `npm run e2e`: **52 passed, 1 skipped**. `npm run e2e:webkit`: **32 passed, 4 skipped**. `npm run e2e:screenshots` regenerated `docs/screenshots/`, and each picture was looked at.
- **`landing/`:** lint and the production build pass. In Chromium, `/` and `/privacy` showed no console errors, sideways overflow or outside requests at eight window sizes from 320 to 1512 px wide. The release bar flips its verdict between 0.688 (refused) and 0.687 (passed), and was moved by mouse, touch and keyboard.
- **`ios/`, partial.** This PC has no Xcode, so no app target was compiled.
  - Swift 6.2 in a Linux container parsed all 33 Swift files, with and without `FIELD_COLLECTOR`. This checks syntax, not types.
  - The Foundation-only part of `RipeCheckCore` was compiled there, and its 12 tests pass: 8 golden-vector and 4 new photo-report tests.
  - `project.pbxproj` was parsed by a strict script and by the `pbxproj` library. IDs are unique, every reference resolves, and each privacy manifest is in its own target only.

Not run: the full Swift suite (**52** tests: 46 in the package, 6 in the app), an Xcode build, *Validate App*, VoiceOver, and any physical phone. **The iOS app awaits its first run on a physical iPhone**, from the owner's MacBook Pro. The steps are in [`ios/TESTFLIGHT.md`](../ios/TESTFLIGHT.md).

## Public release preparation, 2026-12-23 (Windows, local)

This change edits docs and contributor rules and removes the attribution-stripping workflow, hook and script. No app, model, gate or metric changed. Checked on Windows 11 (Node 24.14.1, Python 3.13.18, CPU torch) on top of `5957737`:

- **`npm run check`:** contract, lint, types and build pass; **214** unit tests pass (22 files).
- **`npm run e2e` (Chromium):** **47 passed**.
- **`npm run e2e:webkit`:** **28 passed, 2 skipped**.
- **ML:** `ruff check` and `ruff format --check` pass; **167** pytest tests pass.
- **`make smoke-pipeline`:** 68 synthetic images, argmax agreement 1.000, max |Δp| 9.6e-7, 0 status mismatches. Gate **FAIL**, as expected for synthetic data.
- **GitHub Pages path:** `dist/` was served under `/ripecheck/` on localhost and opened in Chromium. The default refusal, simulation in the worker, and an offline reload all worked. There were no 4xx responses, no requests outside `/ripecheck/` and no console errors. GitHub Pages is not enabled yet, so nothing was deployed there.

Not run: physical phones, GPU training, and any new look at the studio test set.

## Launch polish, 2026-12-02 (Windows, local)

This wave adds the sample gallery, Web Worker inference, the offline service worker, an MIT licence and a Windows encoding fix for `ml/`. It also fixes the 320 px overflow. Checked on Windows 11 (Node 24.14.1, npm 11.11.0, Playwright 1.63.0) on top of `a41f3fb`:

- **`npm run check`.** Contract, lint, types and build pass, and **189** unit tests pass (19 files). New tests cover:
  - the worker client: the same tensor and outcome as the main thread, transfer, ordering, crash, dispose, and fallbacks;
  - `extractCrop` bit-parity on the golden pattern;
  - procedural samples: deterministic output, quality pass/fail, colour ordering;
  - the gallery App flow;
  - the precache rule and service-worker template.
- **Production build.** It contains zero `.map` files. `dist/index.html` keeps `connect-src 'self'`. `dist/sw.js` precaches the shell only, since no model is bundled.
- **`npm run e2e` (Chromium): 45 passed.** The 14 new tests are listed below. They also passed three times in a row with `--repeat-each=3` (42/42).
  - **Samples** (`e2e/samples.spec.ts`):
    - one-click walkthrough ending in a refusal, with only same-origin GETs and no model or runtime request;
    - the dim sample fails the quality check;
    - a `?mode=simulation&sample=` link runs in the worker (`data-executor="worker"`, blob: worker) and is labelled simulated;
    - a cross-origin `fetch()` inside the live worker is refused with a `connect-src` violation;
    - no horizontal overflow at 320 px on start, result and tester-mode result.
  - **Offline** (`e2e/offline.spec.ts`): after one online visit, with Chromium set offline, the page comes from the service worker and a sample walks through. The simulation test reloads online under service-worker control to cache the fixture and runtime. Its subsequent offline visit gives a labelled result in the inference worker, and no request fails.
- **`npm run e2e:webkit`: 28 passed, 2 skipped.** This now covers journey and samples at iPhone SE and iPhone 15 sizes, including the worker path and the 320 px check. The skipped test is the worker-CSP check, which runs in Chromium only.
- **`make smoke-pipeline`.** It completed with the harness reporting `inference: worker`. On 68 synthetic test images, browser ↔ Python parity held: argmax agreement 1.000, max |Δp| 9.6e-7, 0 status mismatches. Gate **FAIL**, as expected for synthetic data.
- **ML checks, run without `PYTHONUTF8`.** Python reports UTF-8 mode 0 and preferred encoding cp1252. `ruff check`, `ruff format --check` and **163** pytest tests pass. Before the fix, the smoke-pipeline test failed with a cp1252 `UnicodeDecodeError`. The new `tests/test_text_encoding.py` guard fails on any text I/O in `ml/` or `scripts/` that leaves out `encoding=`.
- **`python -m unittest scripts/test_strip_attribution.py`: 8 OK.** This includes the new AI `Signed-off-by` case.

The 320 px overflow came from the main grid's implicit `auto` column taking a child's min-content width (305 px in a 288 px container). It was 1 px in WebKit and Chromium. The grid now uses `grid-cols-[minmax(0,1fr)]` below `lg`.

Limits: offline was checked only with Chromium's network emulation. The worker on iOS Safari was checked only in Playwright's Windows WebKit. Neither ran on a physical phone; both are listed in section 2. The 5,192-photo browser ↔ Python comparison (2026-11-04) ran on the main-thread path and was not repeated. The worker path is covered by the bit-identical tensor unit tests and the synthetic pipeline above.

## Phone scanner layer, 2026-11-19 (Windows, local)

The full-screen phone scanner is now a modal layer. Opening it moves focus into it, and the page behind it is inert and does not scroll. Escape cancels, and focus follows each step change. See the [development journal](development-journal.md) for matched before/after images.

Exact head `cce1081` on Windows 11 (Node 24.14.1, npm 11.11.0, Playwright 1.63.0):

- `npm run check`: contract, lint and types pass; **160** unit tests (16 files) pass; build passes. New tests cover `modalLayer` (6) and the phone-width App journey (4).
- `npm run e2e`: **31 passed**. The two new tests run at 320 × 568 with the fake camera, and both fail on `f42e6ee`:
  - Tab never reaches the page behind the scanner, a scroll gesture moves nothing, and Escape returns focus to an on-screen *Start scanning*.
  - After the shutter, the answer headline has focus and is fully on screen, and Escape closes the settings sheet rather than the scan.
- `npm run e2e:webkit` (new, opt-in; needs `npx playwright install webkit`): **20 passed**. This is the camera-free journey (upload, crop, unavailable, errors and retry, keyboard crop, settings) at iPhone SE and iPhone 15 sizes.
- `make check-ml` with `PYTHONUTF8=1`: ruff passes and **161** tests pass (unchanged code).

Limits:

- Playwright's Windows WebKit has no `MediaStream`, so the scanner itself was checked only in Chromium emulation.
- These checks did not cover physical phones, iOS Safari's own toolbars and scroll behaviour, or VoiceOver and TalkBack. Those items are added to section 2 below.

## Augmentation-matched baselines, 2026-11-04

The [full-precision report](reports/2026-11-04-augmented-baselines-v1.md) records K=8
copies per source photo, the exact hass-v1 augmentation/cache/geometry package, five
original fruit folds and the same 20 full-resolution conditions. CNN and old control
predictions are reused. Every original control metric/CI and evaluation-mask statistic
matches; original colour probabilities reproduce within 1e-5. No original test image
or prediction file was read; the ledger hash remains unchanged at 2 of 3 looks.

Final local verification on `67eda9f`: **161 pytest tests passed in 39.49 s**, ruff
lint/format passed. Added tests cover deterministic augmentation/CPU RNG preservation,
test exclusion, train-only normalization, threshold/bin transitions, logit reconstruction,
OOF identity, paired loss signs and exact float32 colour-histogram semantics. An auxiliary
histogram precision correction preserved all cached feature vectors, fitted heads,
prediction files and source blocks byte for byte; its audit is in the report JSON.

All seven report plots and the regenerated six-model research headline were inspected.
The report audit checks every emitted point/CI/delta, family arithmetic, fixed coverage,
fold/K membership, unchanged original predictions/ledger and diagnostic identities.
The study adds **0 GPU hours**, keeping the cumulative total at
**10.429770610916657 / 12 h**. Phone accuracy, device capture/runtime, backgrounds,
segmentation/detection and new browser parity remain unverified. No gate or active-model
change, release, deployment or merge.

## Capture robustness and hybrid, 2026-11-04

The [full-precision robustness report](reports/2026-11-04-robustness-v1.md) records
100 completed fold-condition batches on the original train+val: 9,518 photos / 277 fruit,
four methods, paired fruit-bootstrap CI95, matched coverage, ordinal MAE, mask statistics
and three inspected PNG curves with their JSON points. Protocol commit `35c2d1b`
preceded implementation and experiments. No original test image was decoded, predicted
or scored; the test ledger hash is unchanged, at 2 of 3 looks.

Final local Python verification: **148 pytest tests passed in 44.55 s**; ruff lint and
format passed on `2c65f57`. This includes deterministic full-resolution perturbations,
zero-severity identity, exact lookup/tensor equivalence, original fruit-fold reuse,
test exclusion, paired bootstrap, mask precision and budget/failure guards. The final
presentation/boolean serialization repair changed no generated scientific values.
Web sources and contracts were unchanged; the draft PR's CI also checks the web journey
and synthetic pipeline. No real phone, capture hardware, field accuracy or new browser
parity was measured for this study. Optional CNN retraining was skipped. All candidates
remain local; cumulative conservative GPU accounting is 10.429770610916657 / 12 h.

## Strongest-baseline follow-up, 2026-11-04

The [grouped experiment report](reports/2026-11-04-strong-baseline-v1.md) records
development-only five-fold refits and T10/T20 holdouts, the frozen look-2 comparison,
ordinal metrics and grouped days-to-observed-stage-4 regression. The CNN fails the gate
against the CV-selected foreground-feature/HGB baseline. Ledger: 2 of 3, no override.
Tam remained excluded from development; all three methods have Tam test-stratum results.

After incorporating main `d3a781e`, Python lint/format and **114 tests** passed (31.31 s);
web contract/lint/types, **144 tests** (22.95 s) and build passed; **27 e2e tests** passed
(30.2 s, two workers). The local attribution hook and seven enforcement tests passed.
The hook now prefers the project Python environment over a nonworking Windows Store alias.

Current-UI browser/Python parity on **16 original-validation photos** passed: argmax
agreement 1.0, maximum probability difference `5.186177874871856e-06`, no status mismatch
or missing records (6.5 s browser harness). This consumed no test look and is not an
accuracy estimate. Full 5,192-photo Hass parity remains bound to the earlier frozen
source; it was not rerun on the updated UI. Real phones, field accuracy and camera
hardware remain unverified. No active model, release or PR merge was performed here.

## Phase A user-experience update, 2026-11-04 (Linux sandbox)

Added photo-quality hints, plain-language answers, auto-capture when steady, two-view scans, shopper vs tester presentation, inline onboarding and the field-log firmness answer ([UX_FLOW.md](UX_FLOW.md)). All of this was observed in the sandbox with Chromium's fake camera; none of it on a physical phone.

- `npm run check`: contract, lint, types, **144** unit tests (15 files) and the build pass.
- `npm run e2e`: **27** pass. The new ones cover:
  - a quality hint on a featureless frame, which must not auto-capture;
  - a two-view scan with its combined answer;
  - the shopper answer, with details collapsed unless tester mode is on;
  - auto-capture on the textured illustration feed, plus its off switch.
- The quality thresholds are heuristics checked only on synthetic images. Tuning them on real phone captures is listed under device checks below.

## Local Windows GPU update, 2026-11-04

The [full GPU report](reports/2026-11-04-hass-v1.md) records Windows setup repairs,
actual CUDA execution, measured batch capacity, bounded validation search, licensed Hass
data, candidate export and the complete 5,192-photo Chromium/Python comparison.
The tested candidate **fails** strict recall CI, ECE and significance versus colour.
It remains local; no active model is written. Physical phones, camera hardware, phone
latency and the missing field set remain **unverified**.

On this Windows PC, Python lint/format and 92 tests passed; web contract/lint/typecheck,
133 tests and production build passed; 21 browser e2e tests passed with two workers.
The CUDA synthetic pipeline completed with its expected failed gate. These are new
observations; the Linux container record below is preserved separately.

## Earlier Linux software verification

Date: 2026-11-03. Environment: Linux container, 4 vCPU, no GPU, no camera hardware, no phones. Toolchain:

- Node 22.23.4 with npm 10.9.9 (`npm ci`; the lockfile was written with npm 11.21.1 because of an npm 10 resolver crash on `vitest@5`)
- Python 3.13 with uv
- Chromium from Playwright 1.63

Every result in the earlier record below was observed in that environment. It is split into **software checks** (done), **device checks** (not done) and **model evaluation** (no real model exists).

## 1. Software checks (observed)

| Check | Command | Result |
| --- | --- | --- |
| Model-metadata JSON Schema up to date with zod source | `npm run contract:check` | pass |
| ESLint (incl. react-hooks compiler rules), zero warnings | `npm run lint` | pass |
| TypeScript strict (app, node scripts, tests) | `npm run typecheck` | pass |
| Web unit and component tests | `npm test` | **133 passed** (13 files) |
| Production build (CSP injected, ORT lazy chunk) | `npm run build` | pass. Main JS 435 kB (135 kB gzip), self-hosted fonts. ORT WASM 14.8 MB (3.9 MB gzip), loaded only when a model is expected |
| Browser e2e on the production build | `npm run e2e` | **21 passed**: desktop + Pixel 7 emulation, fake camera (incl. live scan through real ONNX Runtime Web and a full-screen scanner check), settings, denied permission. Every test also fails on any CSP violation logged by the page (guard verified to catch an injected inline style) |
| Python lint/format | `uv run ruff check . && uv run ruff format --check .` | pass |
| Python tests (incl. CPU training smoke, importers, orchestrator, significance) | `uv run pytest -q` | **92 passed** |
| Fresh copy: `npm ci` (npm 10) → `npm run check` → `npm run e2e`; `uv sync --locked` → pytest | (scratch copy of the working tree) | pass |
| Full synthetic pipeline | `make smoke-pipeline` | pass. Gate FAIL as designed (see §3) |

### How each acceptance criterion is covered

**Camera state machine.** Covered by `src/capture/machine.test.ts`, which walks the idle → requesting → streaming → captured → analyzing → result path, plus unavailable/error. The same file checks:

- stale-token rejection for camera, decode and analysis events;
- no second session for the same facing;
- a crop edit invalidating the shown result.

**Track cleanup.** On the unit side:

- `camera.test.ts`: 20 start/stop cycles leave no live tracks; a stream granted after Cancel is stopped.
- `App.test.tsx`: tracks stop on cancel, on switching to upload and on unmount; a double click opens one session.

In the browser, `e2e/camera.spec.ts` counts live `MediaStreamTrack`s across 4 capture cycles with front/rear switches. The count is 1 while streaming and 0 after capture or cancel.

**Tensor and session cleanup.** `adapter.test.ts` asserts that input and output tensors are disposed on success, malformed output and runtime exceptions. It also checks that the session is released on dispose and when an incompatible graph is rejected.

**Crop mapping.** `geometry.test.ts` covers preview-scale-independent deltas, overlay round-trips and clamping. In the browser, `journey.spec.ts` uploads a JPEG with EXIF orientation 6:

- The app reports 80 × 120 (rotated).
- Cropping the top 56 px square measures mean red > 200.
- Cropping the bottom square measures blue > 200.

**Overlay pixels absent from inference.** Capture draws only the `<video>` element (`image.test.ts` asserts a single `drawImage(video, …)`). In the browser, the white dashed guide overlaps the default crop, yet the captured mean colour stays the fake feed's green (`camera.spec.ts`). `preprocess.test.ts` checks that pixels outside the crop never reach the tensor.

**Upload rejection and recovery.** The app rejects empty, non-image, oversized and corrupt files.

- Unit tests cover validation of all four, plus empty → Start over → valid upload.
- The e2e test runs corrupt JPEG → Start over → empty → Start over → valid upload, and records zero page navigations.

**Adapter refusals.** `adapter.test.ts`, `metadata.test.ts`, `outcome.test.ts` and `test/scenarios.test.ts` (all 5 scenarios from the original brief) cover:

- absent metadata, a null or unknown class map, and incompatible input dims/rank/names;
- malformed output shape, empty output, NaN/Inf, and probabilities out of range;
- inference exceptions, checksum mismatches, and a model kind not permitted in the current mode.

**Missing model never shows a conclusion.** Local mode shows "Model unavailable". Unit and e2e tests assert the page contains no `ripe`, `unripe`, `not ripe` or `accuracy` text. Simulation results always carry *Simulated output — not a ripeness assessment*, asserted in unit, scenario and e2e tests.

**Colour statistics** are labelled *Color experiment — not a ripeness result*. The old fixed hue rule is not implemented.

**No upload or network request in local mode,** tested in `journey.spec.ts`. It records every request during upload → crop → analyse → try again on the production build and asserts that each one:

- is a GET;
- has no body;
- is same-origin;
- is not for a model, `.onnx` or `.wasm` file.

The default build makes **zero** model or runtime requests; whether a model exists is decided at build time. The build also ships `connect-src 'self'` in its CSP. `browser-eval.ts` fails if any off-origin request occurs.

**Keyboard and reduced motion.** The crop moves and resizes with arrow keys and Shift+arrows (unit + e2e), and exact numeric crop fields are available. Transitions run only under `prefers-reduced-motion: no-preference`.

### Bugs found by these checks and fixed

- Headless shell Chromium rejects `getUserMedia` with `NotSupportedError`, which first surfaced as a generic error. It now maps to *Camera unavailable → upload instead*. The denied-permission e2e test runs on full Chromium with permission explicitly denied over CDP, and receives a real `NotAllowedError`.
- The React Compiler lint flagged a curried pointer handler as reading a ref during render. It was replaced with a single handler.

### Screenshots (real rendered states, `npm run e2e:screenshots`)

They were taken at Pixel 7 emulation, plus two at 1280 × 860 desktop. Camera frames come from Chromium's fake device playing a procedurally drawn illustration, not a photo or a real camera.

| Start | Live scanner | Scan result | Settings |
| --- | --- | --- | --- |
| ![](screenshots/01-start.png) | ![](screenshots/02-scanner.png) | ![](screenshots/03-scan-result.png) | ![](screenshots/04-settings.png) |

| Model unavailable | Field test mode | Upload error | Camera denied* |
| --- | --- | --- | --- |
| ![](screenshots/05-model-unavailable.png) | ![](screenshots/06-field-test.png) | ![](screenshots/07-upload-error.png) | ![](screenshots/08-camera-denied.png) |

The live result and the scan result in these shots come from the hand-built synthetic fixture model (simulation mode). They are labelled *Simulated*.

| Sample walkthrough (no model) | Sample quality failure (simulation) |
| --- | --- |
| ![](screenshots/12-sample-walkthrough.png) | ![](screenshots/13-sample-quality-failure.png) |

The gallery samples are procedurally drawn in `web/src/samples/procedural.ts`, not photos. The second shot runs the dim, off-centre sample through the synthetic test model: the quality check fails and the model step is labelled *Simulated*.

Desktop (1280 × 860):

![](screenshots/09-desktop-start.png)
![](screenshots/10-desktop-scanner.png)
![](screenshots/11-desktop-result.png)

\*This screenshot uses a scripted `NotAllowedError` for rendering. The real denial path is tested separately (`camera-denied` project).

## 2. Device checks (NOT yet run, unverified)

- [ ] Scanner layer on real phones (iOS Safari, Android Chrome), added 2026-11-19:
  - a swipe on the camera does not scroll the page behind or collapse the browser toolbars;
  - VoiceOver and TalkBack focus starts in the scanner and cannot reach the page behind;
  - after capture the answer headline is read first;
  - with a hardware keyboard, Escape cancels the scan.
- [ ] Offline and worker on real phones, added 2026-12-02:
  - install to the home screen, open once online, then open and scan a sample in airplane mode;
  - iOS Safari and Android Chrome start the inference worker (`data-executor="worker"` on the model chip), not the main-thread fallback;
  - a new build takes over only after every RipeCheck tab has closed.
- [ ] Phase A on real phones:
  - quality-hint thresholds (dark Hass skin, store lighting, glare);
  - auto-capture false locks and missed locks;
  - two-view flow;
  - vibration on Android.

No real phone or camera was available, and browser mocks and Chromium's fake device are not real camera acceptance. Still to run on real hardware, over HTTPS:

- [ ] iOS Safari (current and previous major): permission accept and deny; rear camera by default; rotation while streaming, then capture (frame dimensions follow orientation); 10 repeated captures without the camera indicator sticking on; backgrounding the tab while streaming.
- [ ] Android Chrome: same list, plus a device with several rear lenses (`facingMode: environment` picks one; check which).
- [ ] Upload of HEIC from the iOS photo picker (Safari usually converts to JPEG; verify) and of large 48 MP photos (memory).
- [ ] Safari Private Browsing: canvas readback noise (Advanced Fingerprinting Protection) could perturb pixels. Compare the colour-experiment values with normal mode.
- [ ] Screen reader pass (VoiceOver and TalkBack) over the crop editor and result panel.
- [ ] Desktop Firefox and Safari: upload → crop → analyse → unavailable → retry. Only Chromium was automated.

## 3. Model evaluation

- **No ripeness model has been released.** The default app shows *Model unavailable*. The best studio candidate failed the release gate ([report](reports/2026-11-04-hass-v1.md)). Accuracy on phone photos has not been measured, and none is claimed.
- **Synthetic smoke pipeline** (`make smoke-pipeline`, 2026-11-03): MobileNetV3-Small trained 15 epochs on CPU on generated ellipses.
  - Browser ↔ Python parity on 68 test images: argmax agreement 1.000, max |Δp| 6.0e-7.
  - Gate **FAIL** (synthetic data, too few fruits).
  - The report's other metrics describe synthetic shapes and are **not evidence of anything about avocados**.
- **Preprocessing parity:** TypeScript and Python implementations agree with the shared golden vectors (max difference 5e-15). onnxruntime-web and Python onnxruntime agree on logits within 1e-6 for the fixture and smoke models.
- **Historic 2023 log** (0.9583 validation accuracy) was not used, reproduced or re-reported. See [PROVENANCE](PROVENANCE.md).
- **Next:** L3–L5 in [EVALUATION.md](EVALUATION.md), executed per [AGENT_TASK_ML.md](AGENT_TASK_ML.md).
