# RipeCheck iOS App

Native SwiftUI + AVFoundation + Vision + Core ML iOS application with strict target separation between the public on-device app (`RipeCheck`) and the private owner data-collection app (`RipeCheckFieldCollector`).

## Architecture & Guarantees

- **Strict target separation (zero collector code in public build):**
  - **`RipeCheck` (public target, `com.christenjacquottet.ripecheck`):** links ONLY `RipeCheckCore`. Pixels stay strictly in memory with zero disk photo writes, zero upload/Supabase/cloud-sync code, zero `URLSession` upload symbols, and zero active model bundled until a model passes the real-fruit release gate.
  - **`RipeCheckFieldCollector` (private owner target, `com.christenjacquottet.ripecheck.fieldcollector`, defines `FIELD_COLLECTOR`):** links `RipeCheckCore` + `RipeCheckFieldCollectorCore`. Strips GPS/EXIF/IPTC/TIFF metadata and thumbnails, encodes an upright 8-bit sRGB JPEG once, runs inference on those exact decoded bytes & crop, and stores only allowlisted EV / ISO / white-balance Kelvin telemetry locally. Opt-in owner Supabase sync is disabled by default (`Stays on this iPhone`) and stored in the device Keychain when explicitly configured (see [`../supabase/DEPLOY.md`](../supabase/DEPLOY.md)).
- **No validated model, no guess:** Standard mode ships without a released model and resolves to `unavailable`, never a ripeness class. The result sheet leads with the photo check (*Clear photo*, *Too dark* and so on) and a colour readout, then says *RipeCheck doesn't rate ripeness*. Evaluation mode badges every output *Unvalidated*; Simulation mode badges every output *Simulated*.
- **On-device Vision avocado auto-framing (`AvocadoAutoFramer`):** Uses Apple's built-in on-device `Vision` (`VNGenerateForegroundInstanceMaskRequest` on iOS 17+ / macOS 14+, falling back to tight peak-thresholded `VNGenerateAttentionBasedSaliencyImageRequest` on iOS 16+) with temporal EMA smoothing (`AutoFramingTracker`) to smoothly track & snap the reticle onto the foreground avocado and auto-crop on shutter tap or photo import. A one-tap `Auto-frame / Manual` override pill in the viewfinder lets the user pin a manual crop at any time. Auto-framing only computes a clamped integer square `CropRect` — `PreprocessV1` stays 100% golden-vector identical.
- **Canonical preprocessing parity (`ripecheck-preprocess-v1`):** `RipeCheckCore.PreprocessV1` keeps all intermediate box-prefilter and half-pixel bilinear resize math in `Double`, casting to `Float` only on the final `(p / 255.0 - mean[c]) / std[c]` normalisation into `[1, 3, H, W]`. Verified directly against all 6 cases in `../contracts/golden/preprocess-v1.json` (`< 1e-5` max sample error, `< 1e-4 * H * W` per-channel sum error).
- **Strict v1 `model.json` + `coreml.json` sidecar:** `model.json` stays strictly compliant with `../contracts/model-metadata.schema.json`. Core ML bundles require a `coreml.json` sidecar (`ripecheck-coreml-v1`) whose `.mlpackage` directory manifest SHA-256 (`<lowercase_sha256>  <relative_posix_path>\n` sorted by UTF-8 path bytes, rejecting symlinks and hidden/unexpected files) is verified BEFORE `MLModel.compileModel(at:)`. Core ML sessions use explicit `MLMultiArray` float32 tensors honoring strides, CPU-only compute units by default for initial parity, no Vision resizing, and no embedded softmax.
- **Skin & Flesh UI design system:** Light = Flesh (`#F8F7EE` paper, `#2F5D34` Hass primary), Dark = Skin (`#0B100B` paper, `#B3D270` Hass primary), always-dark Skin viewfinder with `0.62` default rounded-square reticle (`#D7E893` flesh lock), `.success` haptic on lock, light impact on shutter, and no haptic on refusal.

## Structure

- `Package.swift` — Swift Package with two products: `RipeCheckCore` (public, zero networking) and `RipeCheckFieldCollectorCore` (private owner)
- `Sources/RipeCheckCore/` — `CropGeometry`, `AvocadoAutoFramer`, `PreprocessV1`, `CaptureTelemetry`, `ModelMetadata` (strict v1 + `coreml.json` sidecar + deterministic `.mlpackage` manifest SHA-256), `AnalysisOutcome`, `PhotoReport` (photo check in plain words, colour readout matching the web scanner), `InferenceEngine`, `ProceduralSamples`
- `Sources/RipeCheckFieldCollectorCore/` — `FieldCollectorStore` (local-first Documents store, JSONL + `ground-truth.csv` export, structured Cut Check), `PrivateOwnerSyncClient` (opt-in only, zero network calls when disabled/unconfigured)
- `Tests/RipeCheckCoreTests/` & `Tests/RipeCheckFieldCollectorCoreTests/` — 6-case golden-vector parity, Vision auto-framing & orientation tests, schema & sidecar verification, refusal/tie-breaking/stride tests, env-gated real Core ML bundle parity test, Field Collector & zero-network sync tests
- `RipeCheck.xcodeproj` — Xcode project with `RipeCheck`, `RipeCheckFieldCollector`, and `RipeCheckTests` targets
- `RipeCheckApp/PrivacyInfo.xcprivacy` & `FieldCollectorApp/PrivacyInfo.xcprivacy` — one privacy manifest per app target
- `ExportOptions-TestFlight.plist` & `TESTFLIGHT.md` — TestFlight archive, signing, and upload guide

## Core ML Export & Numerical Parity Verification (`hass-v1`)

> **Honest evidence caveat:** The numbers below verify numerical runtime parity across PyTorch, CPU ONNX Runtime, Python `coremltools`, and Swift `RipeCheckCore.CoreMLInferenceEngine` on **16 deterministic synthetic/eval test inputs** (the canonical `golden_pattern` plus 15 deterministic colour/texture/radial patterns) using the unvalidated `hass-v1` candidate EfficientNet-B0 checkpoint (`effb0-lr3e-4-long`, `temperature = 0.7949842482283117`, `kind = candidate`). They prove **software and runtime numerical equivalence only** — they are **not** real-world or phone ripeness accuracy evidence, and the exported `.mlpackage` is kept strictly git-ignored (never bundled in `RipeCheck`).

- **Exported bundle (git-ignored, macOS `coremltools 9.0`, `iOS16`, `float32` ML Program):**
  - `schemaVersion`: `ripecheck-coreml-v1`
  - `modelId` / `modelVersion`: `ripecheck-stage` `0.1.0` (`kind = candidate`)
  - `onnxSha256`: `dc10c00dc987bdb1c1f1e8360567b3aa859921f741e5e62119f172ba5fe363bb`
  - `checkpointSha256`: `5eb5898f5e8b1b5e76d837659f4235997536535148577a21ed65ba25703b43d1`
  - `packageName`: `RipeCheck.mlpackage` (`16,098,989` bytes, `3` files)
  - `packageSha256`: `840ede6157dc404eb268dc7c06e848302d6c6bba51818f56cc0cfe1f27210b5f`

| Runtime Comparison (16 deterministic synthetic/eval inputs, gate `<= 1e-4`) | `max \|Δp\|` | `argmax_agreement` | `status_agreement` |
| --- | --- | --- | --- |
| Traced PyTorch vs CPU ONNX Runtime (`export_coreml_parity.json`) | `1.0540619875820667e-06` | `1.0` (`16/16`) | `1.0` (`16/16`) |
| Python `coremltools` (default compute units) vs CPU ONNX Runtime (`export_coreml_parity.json`) | `1.1699499771478106e-06` | `1.0` (`16/16`) | `1.0` (`16/16`) |
| Python `coremltools` (`CPU_ONLY`) vs CPU ONNX Runtime | `9.557039650498478e-07` | `1.0` (`16/16`) | `1.0` (`16/16`) |
| Swift `RipeCheckCore.CoreMLInferenceEngine` (`.cpuOnly`) vs CPU ONNX Runtime | `9.557039650498e-07` | `1.0` (`16/16`) | `1.0` (`16/16`) |
| Swift `RipeCheckCore.CoreMLInferenceEngine` (`.cpuOnly`) vs PyTorch | `6.121278265381e-07` | `1.0` (`16/16`) | `1.0` (`16/16`) |
| Swift `RipeCheckCore.CoreMLInferenceEngine` (`.cpuOnly`) vs Python `coremltools` (`CPU_ONLY`) | `1.110223024625e-16` | `1.0` (`16/16`) | `1.0` (`16/16`) |

Across the 16 deterministic inputs, all 4 contract classes (`firm`: 9, `overripe`: 5, `breaking`: 1, `ready`: 1) and both decision outcomes (`uncertain`: 13, `evaluation-result`: 3) were exercised. Standard mode (`.local`) refused the unvalidated candidate bundle before compilation (`.modelNotPermitted`).

To re-run the Swift parity test against any local exported bundle (kept outside git, e.g. `/tmp/ripecheck-hass-v1-coreml`):

```bash
cd ios
RIPECHECK_COREML_PARITY_DIR=/tmp/ripecheck-hass-v1-coreml \
RIPECHECK_COREML_PARITY_REF=/tmp/hass-v1-work/python_parity_reference.json \
swift test --filter testRealCoreMLBundleParityWhenEnvConfigured
```

## Build and Test

Run pure Swift package tests (including all 6 golden vectors in `contracts/golden/preprocess-v1.json` and Vision auto-framing tests):

```bash
cd ios
swift test
```

Build both iOS targets and run iOS Simulator tests:

```bash
xcodebuild build \
  -project ios/RipeCheck.xcodeproj \
  -scheme RipeCheck \
  -destination 'platform=iOS Simulator,name=iPhone 17'

xcodebuild build \
  -project ios/RipeCheck.xcodeproj \
  -scheme RipeCheckFieldCollector \
  -destination 'platform=iOS Simulator,name=iPhone 17'

xcodebuild test \
  -project ios/RipeCheck.xcodeproj \
  -scheme RipeCheck \
  -destination 'platform=iOS Simulator,name=iPhone 17'
```

## Signing & TestFlight

`RipeCheck.xcodeproj` is configured with Automatic signing (`DEVELOPMENT_TEAM = 79ZMFN56R2`), `ITSAppUsesNonExemptEncryption = false`, and unique bundle IDs (`com.christenjacquottet.ripecheck` and `com.christenjacquottet.ripecheck.fieldcollector`). Never commit `.p12`, `.p8`, `.mobileprovision`, `.xcarchive`, `.ipa`, or `.mlpackage` artifacts. See [`TESTFLIGHT.md`](TESTFLIGHT.md) for the exact Xcode / `xcodebuild` archive and upload steps.
