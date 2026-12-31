# 🥑 RipeCheck

**An avocado camera that refuses to guess.** It runs entirely on your device. Its own ripeness model failed a release gate that was set before the test, so the app says *No ripeness model yet* instead of making up an answer.

### [Live site](https://ripecheck-landing.vercel.app/) · [Web scanner](https://ripecheck-ashy.vercel.app/) (phone) · [Try it on a laptop](https://ripecheck-ashy.vercel.app/?sample=ripe) · [iOS app source](ios/)

[![CI](https://github.com/ChristenJacquottet/ripecheck/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristenJacquottet/ripecheck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/ChristenJacquottet/ripecheck)](LICENSE)

[![The RipeCheck landing page: "Ripe yet? We'll only say when we actually know", beside a phone framing an avocado](docs/screenshots/00-landing.jpg)](https://ripecheck-landing.vercel.app/)

<sub>The landing page. The avocado in the phone is AI-generated, not a real photo.</sub>

| Part | Built with | Status |
| --- | --- | --- |
| [Web scanner](web/) | React 19, TypeScript, ONNX Runtime Web in a Web Worker | Live. No ripeness model released |
| [iOS app](ios/) | SwiftUI, AVFoundation, Vision, Core ML | Source ready, TestFlight prep in progress. Not yet run on a physical iPhone |
| [Landing page](landing/) | Next.js 16, Tailwind CSS 4 | Live |
| [ML pipeline](ml/) | PyTorch, ONNX and Core ML export | Best model, a fine-tuned EfficientNet-B0, failed the gate |

## The release gate, and the model that failed it

5,192 held-out studio photos of 201 avocados that were never used in training. **Verdict: FAIL.**

| Release criterion | Required | Measured | |
| --- | --- | --- | --- |
| Strict macro recall (*Hard to tell* counts as wrong) | CI95 lower bound ≥ 0.70 | 0.703 (CI95 **0.687**–0.717) | ❌ |
| Calibration error (ECE) on answered photos | ≤ 0.08 | **0.089** | ❌ |
| Recall gain over a colour-histogram baseline (look 1) | CI95 lower bound > 0 | −0.015 (CI95 **−0.030** to 0.000) | ❌ |
| Recall gain over the strongest simple baseline (look 2) | CI95 lower bound > 0 | −0.034 (CI95 **−0.050** to −0.018) | ❌ |
| Coverage: photos answered rather than *Hard to tell* | ≥ 0.60 | 0.906 | ✅ |
| Severe errors (two or more stages off), answered photos | ≤ 0.05 | 0.000 | ✅ |
| Distinct test fruit in the smallest class | ≥ 30 | 176 | ✅ |
| Storage condition never seen in training | ≥ 1 | 1 (ambient) | ✅ |
| Browser ↔ Python: same predicted class | ≥ 0.99 | 1.000 | ✅ |
| Browser ↔ Python: largest probability difference | ≤ 0.02 | 1.6e-5 | ✅ |

<sub>Confidence intervals resample whole fruit, not photos, because photos of one avocado are correlated. ECE is a point estimate. The gate also checks that the data is real and that the look-2 baseline was chosen on development data only; both pass. Sources: [look 1](docs/reports/2026-11-04-hass-v1.md) ([JSON](docs/reports/2026-11-04-hass-v1-evaluation.json)), [look 2](docs/reports/2026-11-04-strong-baseline-v1.md) ([JSON](docs/reports/2026-11-04-strong-baseline-v1-evaluation.json)), [model card](docs/reports/2026-11-04-hass-v1-model-card.md), [gate config](ml/configs/release_gate.toml).</sub>

The table combines both test looks, so it shows four misses. Counted separately, the model passed 7 of 10 criteria in look 1 and 8 of 11 in look 2, failing on recall, calibration and the baseline comparison each time. On the live site, the home page quotes look 1 and the [evidence page](https://ripecheck-landing.vercel.app/evidence) shows both.

**What "pre-registered" means here.** The thresholds were committed to the private development repository on 2026-11-03, US Central time (commits `8a67561` and significance rule `07bf06e`, predating this single-commit public export), before the first look at the test set on 2026-11-04. One rule changed after that look, and it got stricter: the model must now beat the *strongest* simple baseline, not just the colour histogram. That is why there are two baseline rows. The second look reused the same test set, so it is not independent evidence.

## The judgement calls

- **A mean of 0.703 was not enough.** It clears 0.70, but the gate reads the lower confidence bound, 0.687. With 201 test fruit, the true value could plausibly sit below the bar.
- **A favourable comparison did not overturn the verdict.** If both models must answer every photo, the CNN beats the strongest baseline by 0.018 (CI95 0.002 to 0.034). That comparison was run after the result was known, so it is reported as exploratory and the gate still fails.
- **Test looks are rationed.** A ledger allows three looks at the studio test set, and the training command refuses a fourth unless someone passes an explicit override, which is logged. Two are spent, with no override.
- **Refusal is enforced in code.** With a missing, invalid or unreleased model, the app ends in *unavailable* or *error*, never in a ripeness class. The `release` command rejects any model without a passing report that matches its checksum.
- **Passing would not have been the finish line.** The photos come from one studio, one camera and a white background, and only Hass. A studio pass would say little about a phone in a shop.

## What is missing

| Gap | Status |
| --- | --- |
| Accuracy on real phone photos | **Not measured.** No phone photos collected yet. Field test mode and an [import protocol](docs/DATA_PROTOCOL.md) are built for it |
| Checks on physical iPhones and Android phones | **Not run.** Tested in Chromium and Playwright's WebKit only ([checklist](docs/VERIFICATION.md#2-device-checks-not-yet-run-unverified)) |
| A released ripeness model | **None.** It needs a gate pass on phone data |

RipeCheck is a research project, not a food-quality or safety tool.

## Run it (no avocado needed)

The quickest look is the live scanner with a drawn sample: [ripecheck-ashy.vercel.app/?sample=ripe](https://ripecheck-ashy.vercel.app/?sample=ripe). To run it yourself:

Needs Node 22.12 or newer.

```bash
git clone https://github.com/ChristenJacquottet/ripecheck.git
cd ripecheck/web
npm ci && npm run build && npm run preview   # then open http://localhost:4173/?sample=ripe
```

On a laptop, the bare address shows a QR code for your phone. These links skip it. You can also choose *Continue on desktop anyway*, then **Settings → Try a sample**.

| Link | What you see |
| --- | --- |
| [`/?sample=ripe`](http://localhost:4173/?sample=ripe) | A drawn avocado goes through crop, quality check, colour readout and the 224 × 224 model input, then a refusal: no validated model is installed |
| [`/?sample=dim-off-centre`](http://localhost:4173/?sample=dim-off-centre) | The photo-quality check failing: too dark, fruit outside the square |
| [`/?mode=simulation&sample=firm`](http://localhost:4173/?mode=simulation&sample=firm) | The same pipeline through a synthetic test model, labelled *Simulated output — not a ripeness assessment* |

<div align="center">

<img src="docs/screenshots/01-start.png" width="200" alt="Start screen: Point at one avocado, with a note that no validated ripeness model is available yet" />
<img src="docs/screenshots/12-sample-walkthrough.png" width="200" alt="A drawn sample walked through decode, crop, quality, preprocessing and the model step, ending in an honest refusal" />
<img src="docs/screenshots/02-scanner.png" width="200" alt="Full-screen live scanner with reticle and a result labelled simulated" />

<sub>Real app states from <code>npm run e2e:screenshots</code>. The avocados are drawn by code in this repository, not photos. Any result shown comes from a hand-built synthetic test model and is labelled "Simulated".</sub>

</div>

## Native iOS app

[`ios/`](ios/) is a SwiftUI app with the same rule: no validated model, no answer.

- **Useful before any verdict.** Each scan leads with a photo check (*Clear photo*, *Too dark*, *Blurry photo*) and a colour readout, then says plainly that RipeCheck doesn't rate ripeness.
- **Auto-framing with Apple Vision.** It finds the main object in view and crops to it. It does not check that the object is an avocado.
- **Same preprocessing as training.** The Swift version is tested against the same golden vectors as the TypeScript and Python versions.
- **Core ML with a checksum.** A model package must match its recorded SHA-256 before it is compiled.
- **Private by construction.** The public target contains no networking code and bundles an Apple privacy manifest that declares no tracking and no collected data. A separate private target collects field data.

**Status:** source ready, TestFlight prep in progress, not yet run on a physical iPhone. CI does not build it, because that needs a Mac. Details: [ios/README.md](ios/README.md) and [ios/TESTFLIGHT.md](ios/TESTFLIGHT.md).

## What the research found

Every number below comes from a committed report. All of them are measured on **studio photos** from one Canon EOS 60D lightbox, not on phones. Summary: [docs/RESEARCH.md](docs/RESEARCH.md).

![Studio versus synthetic store-like lighting, including augmentation-matched baselines](docs/research/headline-lighting.png)

<sub>All-scored macro recall over four ripeness stages on development data (out-of-fold, 277 fruit). Blue: studio photos as captured. Orange: the same photos with a warm cast, half a stop darker and JPEG quality 60. These are synthetic changes to studio photos, not phone evidence.</sub>

- **A tabular colour-and-texture model wins on clean studio photos, then collapses under store-like lighting.** Clean-trained foreground HGB: 0.784 (CI95 0.771–0.796) → 0.323 (0.312–0.335). EfficientNet-B0: 0.764 (0.751–0.776) → 0.738 (0.725–0.751).
- **Most of that gap is training augmentation, not architecture.** Given the CNN's augmentation (eight copies per photo), HGB goes 0.671 → 0.634: far more robust, but with lower clean recall. The CNN stays ahead in absolute terms. Pretraining and representation are still confounded ([Study 4](docs/RESEARCH.md#study-4-is-the-lighting-advantage-augmentation-or-architecture)).
- **The foreground mask fails under a warm cast or a darker exposure.** A fixed brightness/saturation rule that works on a white studio background labels 90–100% of the crop as fruit under those conditions, against about 35% on clean photos.

## Privacy architecture

**Pixels stay on the device, and the browser enforces it, not just code review.**

- **The production build ships a strict Content-Security-Policy**: `default-src 'self'; connect-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`. There are no CDNs, analytics, remote fonts or uploads. Fonts and the ONNX Runtime WASM are bundled.
- **Inference runs in a Web Worker that is bound by the same policy.** A static host cannot send a CSP header for a worker script, and a `<meta>` policy never reaches a worker loaded from its own URL. So the worker is started from a two-line `blob:` module ([`createWorker.ts`](web/src/inference/createWorker.ts)), which inherits the page's policy. An end-to-end test runs `fetch()` to another origin inside the live worker and asserts a `connect-src` violation.
- **The network is audited in the browser.** Playwright records every request during a full journey and a sample walkthrough. All of them are same-origin GETs with no body. A no-model build requests no model, runtime or worker file, and with the service worker installed its precache holds none of them either.
- **Offline support stays same-origin.** A service worker ([`sw.template.js`](web/pwa/sw.template.js)) answers only the page's own same-origin GETs, and never sends anything.
  - It precaches the app shell straight from the network, not the HTTP cache, so an update never keeps a stale page.
  - The shell works offline after the worker installs and takes control. For simulation or evaluation, open that mode once online under service-worker control so the runtime and model finish caching. On a first visit, registration and model loading can race. Reloading the mode online after installation warms its cache.
  - Each version reads only its own caches, and cache names are keyed by install path.
- **Samples are drawn, not fetched.** Each gallery image is rendered in the page from deterministic code ([`procedural.ts`](web/src/samples/procedural.ts)), encoded as a PNG and decoded through the upload path. Samples are never written to the field-test log.

## Browser = training, verified

- **One preprocessing algorithm, implemented twice.** `ripecheck-preprocess-v1` exists in TypeScript and Python. Both are checked against shared golden vectors in [`contracts/golden/`](contracts/golden/) (largest difference 5e-15).
- **The deployed UI was compared against Python.** A harness ([`browser-eval.ts`](web/scripts/browser-eval.ts)) runs held-out photos through the real production app in Chromium: upload, crop, Analyse, read the DOM. On all **5,192** studio test photos, its predictions matched Python onnxruntime: argmax agreement 1.000, largest probability difference 1.6e-5, zero status mismatches. That run (2026-11-04) predates the Web Worker.
- **The worker gets a bit-identical tensor.** Unit tests assert that the worker path's input tensor and outcome are identical to the main thread's. CI re-checks browser ↔ Python parity end to end on synthetic data.

## Sample gallery and field test mode

**Sample gallery** (**Settings → Try a sample**, or a link such as [`?sample=ripe`](https://ripecheck-ashy.vercel.app/?sample=ripe)). Five avocados drawn by code: firm, breaking, ripe, overripe, and a dim, off-centre shot that fails the quality check. One click runs a sample through the real pipeline: decode, default crop, quality check, colour readout, the 224 × 224 preprocessed input, then the model step. A walkthrough explains each step next to the app's normal answer. Each card says *Drawn, not a photo* and shows the label the drawing was made with, *not something RipeCheck worked out*. With no model installed, the walkthrough ends in a refusal, which is the point. `npm run samples` writes the same images and a contact sheet to disk.

**Field test mode** (Settings) is how real evidence will be collected:

1. Scan an avocado you can track.
2. Type its fruit ID.
3. Tap **Log + save photo**. The photo is saved on the phone and a local JSONL log records the result, crop and model.
4. Record the day each fruit turns ready, by firmness or a cut check.
5. Import the photos, log and ground truth with `ripecheck-ml datasets import-field`. Protocol: [DATA_PROTOCOL.md](docs/DATA_PROTOCOL.md), [PHONE_TESTING.md](docs/PHONE_TESTING.md).

## How it fits together

```mermaid
flowchart LR
  subgraph Phone["Browser (on device, connect-src 'self')"]
    cam["Camera / upload /<br/>drawn sample"] --> crop["Square crop<br/>(source pixels)"] --> q["Photo-quality<br/>check"] --> w
    subgraph w["Web Worker (blob: boot, same CSP)"]
      pre["ripecheck-preprocess-v1"] --> ort["ONNX Runtime Web (WASM)"]
    end
    w --> out{"Outcome"}
    out -->|no / invalid model| un["Unavailable"]
    out -->|bad output| er["Error"]
    out -->|below threshold| unc["Uncertain"]
    out -->|released model| res["Labelled estimate"]
  end
  subgraph ML["ml/ (Python)"]
    data["Photos + measured<br/>ground truth"] --> split["Fruit-level split"] --> train["Train · calibrate"] --> onnx["ONNX + model.json"]
    onnx --> evalp["predict (Python)"]
    onnx --> evalb["browser-eval<br/>(real app, Chromium)"]
    evalp --> gate["evaluate: metrics,<br/>parity, release gate"]
    evalb --> gate
  end
  contract[["contracts/<br/>metadata schema · golden vectors"]] -.-> pre
  contract -.-> train
  gate -->|PASS only| ort
```

## Development

Requirements: Node ≥ 22.12 and npm; Python ≥ 3.12 and [uv](https://docs.astral.sh/uv/) for the ML side. Works on Windows without `PYTHONUTF8`: every text read and write in `ml/` passes `encoding="utf-8"`, and a test enforces it.

```bash
make setup          # npm ci + Playwright Chromium; uv sync (CPU torch)
make check          # contract, lint, typecheck, web unit tests, build, ruff and Python tests
make e2e            # Playwright tests in Chromium against the production build
make smoke-pipeline # synthetic data → train → export → browser + Python eval → gate (expected FAIL)

cd web && npm run e2e:webkit   # journey, samples and the 320 px layout in WebKit at iPhone sizes
cd web && npm run dev          # http://localhost:5173 (no service worker in dev)
#   /?mode=simulation   hand-built synthetic test model (labelled simulated)
#   /?mode=evaluation   candidate model from public/models/candidate/ (labelled unvalidated)
cd web && npm run phone        # https on your Wi-Fi for a phone (camera needs https); see docs/PHONE_TESTING.md
```

### Training (when you have a GPU)

```bash
cd ml && uv sync --extra cu132 --group dev && uv run ripecheck-ml doctor --gpu
uv run ripecheck-ml run --plan configs/plans/hass-v1.toml
```

### Built with coding agents, inside guardrails

Much of this repository was built with coding agents. The rules they work under are checked in:

- The training plan will not start until the approvals in [`owner-approvals.toml`](ml/configs/owner-approvals.toml) are set, and [AGENTS.md](AGENTS.md) forbids agents from setting them.
- Agents choose models on validation data only, within a compute budget and the three-look limit.
- CI trains a model on synthetic data, runs it end to end, and fails the build if the gate ever passes it.
- An agent's training run ends in a report and a draft PR, never a release.

The full procedure is one skill file: [`train-ripecheck`](.claude/skills/train-ripecheck/SKILL.md).

## Roadmap: a model that has earned an answer

The app is ready to carry a model. What it lacks is the evidence that would let one ship, in this order ([future tests](docs/RESEARCH.md#future-tests)):

1. **Phone field set.** Buy 30–60 avocados and scan them daily in field test mode. Record the day each turns ready by gentle pressure and cut checks. This is the decisive test, and the only evidence that can release a model.
2. **Real-light check.** Photograph the same fruit under warm bulbs, store LEDs, daylight and flash, to see whether the synthetic perturbations above are realistic.
3. **Phone-domain calibration and abstention.** Refit the temperature and the *Hard to tell* threshold on field data, then re-measure ECE and coverage.
4. **Release gate on phone data.** The gate is the same, including significance against the strongest simple baseline. Only a PASS puts a model in `web/public/models/active/`.
5. **On-device performance.** Measure latency, heat and memory on a mid-range Android and an iPhone, comparing WASM with WebGPU and int8 with float.

Engineering items are in [docs/ROADMAP.md](docs/ROADMAP.md).

## Repository map

| Path | What |
| --- | --- |
| [`web/`](web/) | Vite + React app. `src/capture` (state machine, camera, image I/O, quality), `src/crop`, `src/inference` (contract, preprocessing, adapter, worker), `src/samples` (procedural gallery), `pwa/` (service worker), `e2e/` (Playwright), `scripts/browser-eval.ts` |
| [`ios/`](ios/) | SwiftUI app, `RipeCheckCore` Swift package and tests: camera, Vision auto-framing, preprocessing, photo check, Core ML loading. Also the private, owner-only Field Collector target ([README](ios/README.md)) |
| [`landing/`](landing/) | Next.js landing page, the [evidence record](https://ripecheck-landing.vercel.app/evidence) and the [privacy policy](https://ripecheck-landing.vercel.app/privacy). Every number comes from `lib/facts.ts`, with its source |
| [`ml/`](ml/) | `ripecheck-ml` CLI: manifest validation, fruit-level splits, baselines, training, calibration, export, prediction, evaluation, release ([README](ml/README.md)) |
| [`contracts/`](contracts/) | Generated model-metadata JSON Schema and shared preprocessing golden vectors |
| [`supabase/`](supabase/) | Database migrations for the Field Collector's optional owner sync. The public web and iOS apps never use it ([README](supabase/README.md)) |
| [`docs/`](docs/) | **[Research log](docs/RESEARCH.md)** · [Evaluation ladder](docs/EVALUATION.md) · [Data protocol](docs/DATA_PROTOCOL.md) · [Phone testing](docs/PHONE_TESTING.md) · [Verification](docs/VERIFICATION.md) · [Model contract](docs/MODEL_CONTRACT.md) · [User flow](docs/UX_FLOW.md) · [Training plan](docs/TRAINING_PLAN.md) · [Roadmap](docs/ROADMAP.md) · [Provenance](docs/PROVENANCE.md) |

## Hosting

| Site | Address | Role |
| --- | --- | --- |
| Landing page | [ripecheck-landing.vercel.app](https://ripecheck-landing.vercel.app/) | Primary (Vercel) |
| Web scanner | [ripecheck-ashy.vercel.app](https://ripecheck-ashy.vercel.app/) | Primary (Vercel) |
| Web scanner | [christenjacquottet.github.io/ripecheck](https://christenjacquottet.github.io/ripecheck/) | Mirror (GitHub Pages) |

The scanner is a static site, because everything runs in the visitor's browser. Any HTTPS host is enough (camera access needs HTTPS), including for a future model of about 6 MB. The bundled ONNX Runtime WASM is 14.8 MB (3.9 MB gzipped).

[`pages.yml`](.github/workflows/pages.yml) builds and checks the publishable site on every push to `main`: no sourcemaps, the CSP present, the service worker emitted. It updates the mirror only when *Deploy demo to GitHub Pages* is run by hand from the Actions tab. The build uses relative paths, so it works under `/ripecheck/` without configuration.

## Provenance and licence

RipeCheck is a 2026 rebuild inspired by the owner's March 2023 *Avocado Ripeness Detector* experiment. No 2023 code, model, images or metrics are reused ([PROVENANCE.md](docs/PROVENANCE.md)). The training data is Xavier, Rodrigues and Silva (2024), *'Hass' Avocado Ripening Photographic Dataset*, CC BY 4.0. It is downloaded locally and never committed.

Code: [MIT](LICENSE) © 2026 Christen Jacquottet. Third-party data keeps its own licence and attribution.

[Development journal](docs/development-journal.md)
