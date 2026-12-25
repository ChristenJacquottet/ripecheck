# Stage-1 Avocado Detector & Auto-Crop Architecture

Status: **Contract, geometry, golden vectors, and training/export/gate pipeline implemented.** No trained detector weights are shipped, and no real-world detection metrics (mAP, recall, or false-positive rate) have been measured yet. A detector may enter `kind: "released"` only after `ripecheck-ml detector evaluate` passes every criterion on real held-out phone photos and non-avocado hard negatives.

## Two-stage on-device pipeline

RipeCheck splits framing from ripeness staging so the ripeness classifier never sees non-avocado backgrounds, hands, or drifting crop geometry:

```mermaid
flowchart LR
  cam["Camera / Photo<br/>(sRGB uint8, upright)"] --> lb["Stage 1: letterbox_preprocess<br/>(box_downsample + bilinear_resize,<br/>pad=114, float32 [1,3,S,S])"]
  lb --> det["TinyAvocadoDetector<br/>(ONNX opset 17 / Core ML FLOAT32)<br/>output: [1, 5, N]"]
  det --> nms["decode_detections<br/>(finite check + unletterbox +<br/>deterministic tie-breaking NMS)"]
  nms --> dec{"Decision boundary"}
  dec -->|"0 valid boxes"| noav["status: no-avocado<br/>Point at one avocado"]
  dec -->|"2+ competing boxes"| multi["status: multiple-avocados<br/>Frame just one avocado"]
  dec -->|"1 clean / dominant box"| crop["bbox_to_square_crop<br/>(pad_fraction=0.12, half-up round,<br/>in-bounds integer square)"]
  crop --> pre["Stage 2: ripecheck-preprocess-v1<br/>(exact shared crop -> [1,3,224,224])"]
  pre --> cls["Ripeness Classifier<br/>(model.json + release gate)"]
```

All inference runs on device (ONNX Runtime Web WASM in the browser; Core ML FLOAT32 ML Program on iOS). Pixels never leave the device.

## Why COCO does not work — and what the real training sources are

Standard COCO-pretrained object detectors (80 classes) include `banana`, `apple`, `orange`, `broccoli`, and `carrot`, **not `avocado`**. Using a COCO detector therefore fails silently or misclassifies avocados as apples/pears/sports balls.

Real single-class avocado detection requires avocado-specific supervision plus explicit hard-negative distractors:

1. **Phone Field Collector captures (primary domain & release-gate requirement):** owner-captured iPhone/Android photos annotated in standard YOLO format (`images/` + `labels/*.txt`), grouped by `fruit_id` / session so no fruit or session leaks across splits.
2. **Open Images v7 (`/m/01645p` Avocado + hard negatives):**
   - Verified directly against the official Open Images v7 class tables: **`/m/01645p`** is **`Avocado`** (in `oidv7-class-descriptions.csv`, which carries image-level and point labels; Avocado is not in the 601-class `oidv7-class-descriptions-boxable.csv` table).
   - **`/m/09qck`** in `oidv7-class-descriptions-boxable.csv` is **`Banana`**, not Avocado. Passing `--class-descriptions` to `ripecheck-ml detector import-openimages` verifies the requested positive MID's display name and refuses non-avocado MIDs unless explicitly overridden, preventing accidental mislabelling.
   - Positive boxes can come from curated Open Images `/m/01645p` bounding-box exports, `/m/01645p` image-level labels paired with `/m/02xwb` (`Fruit`) boxes on single-fruit images (excluding distractor fruit MIDs), or YOLO/LVIS `avocado` annotations.
   - **Hard-negative backgrounds (critical for zero false alarms on green objects):** Open Images v7 boxable distractors (`/m/0k65p` Human hand, `/m/0b3fp9` Countertop, `/m/0h8n5zk` Kitchen & dining room table, `/m/09qck` Banana, `/m/014j1m` Apple, `/m/09k_b` Lemon, `/m/061_f` Pear, `/m/0fldg` Mango, `/m/01mt0b` Lime) plus local hard-negative folders (`hands/`, `kitchen-counters/`, `bananas/`, `limes/`, `green-apples/`). Every cell on a negative frame receives objectness target `0` during focal-loss training.

Data downloads are git-ignored under `ml/data/` and require owner approval before fetching third-party archives.

## Shared contract & zero preprocessing drift

| Artifact | Purpose |
| --- | --- |
| [`contracts/detector-metadata.schema.json`](../contracts/detector-metadata.schema.json) | Strict JSON Schema (`schemaVersion: "ripecheck-detector-v1"`, `additionalProperties: false`) shared by Python, Web, and iOS |
| [`contracts/golden/detector-geometry-v1.json`](../contracts/golden/detector-geometry-v1.json) | Shared golden vectors for letterbox tensors & box round-trips, deterministic NMS tie-breaking, edge-clamped square crops, and refusal decisions |
| `ml/ripecheck_ml/detector_contract.py` | Schema validation, cross-field rules, ONNX SHA-256/size verification, and optional Core ML `.mlpackage` hash verification |
| `ml/ripecheck_ml/detector.py` | Canonical `letterbox_preprocess`, `decode_detections`, `deterministic_nms`, `bbox_to_square_crop`, and `select_avocado_detection` |

### Why `bbox_to_square_crop` guarantees zero drift into Stage 2

1. **Same resampling kernel in Stage 1 and Stage 2:** `letterbox_preprocess` reuses `ripecheck-preprocess-v1`'s float64 `box_downsample` + half-pixel `bilinear_resize`, embeds the resized frame in a `pad=114` square canvas, and scales by `1/255` to `float32 [3, S, S]`. Python, TypeScript, and Swift already share this exact kernel (no PIL, Canvas, or CoreGraphics resampling differences).
2. **Exact integer square crop:** `bbox_to_square_crop(bbox_xyxy, image_w, image_h, pad_fraction=0.12)` computes:
   - `desired_side = max(bw, bh) * (1 + 2 * pad_fraction)` (matching the `1 + 2 * margin` square-crop geometry used by the Hass training importer)
   - `side = clamp(round_half_up(min(desired_side, min(image_w, image_h))), 1, min(image_w, image_h))`
   - `x = clamp(round_half_up(cx - side / 2), 0, image_w - side)` and `y = clamp(round_half_up(cy - side / 2), 0, image_h - side)`
   - Rounding uses `floor(v + 0.5)` (half-up), matching JavaScript `Math.floor(v + 0.5)` and Swift `Int(floor(v + 0.5))` instead of Python banker's rounding.
3. **Direct handoff:** The returned integer rectangle `{"x", "y", "width", "height"}` is guaranteed in bounds and square (`width == height`), feeding directly into `ripecheck-preprocess-v1` on the original upright sRGB pixels — never on the downscaled letterbox buffer.

### Explicit refusal & multi-avocado decision boundary

Post-NMS detections are first filtered by linear span fraction `max(bw / image_w, bh / image_h)` against `[minBoxFraction, maxBoxFraction]` (default `[0.08, 0.95]`):

- **0 valid detections** → `status = "no-avocado"`, `crop = null` (`"Point at one avocado"`, or `"Move closer to one avocado"` / `"Step back slightly so the whole avocado fits"` when all detections fail size bounds).
- **1 valid detection** → `status = "detected"` with exact integer square crop and confidence.
- **2+ valid detections** → ranked by deterministic prominence `area_frac * (1 - 0.5 * center_dist)`.
  - If the runner-up is competing (`area >= 0.45 * primary_area` or `IoU >= 0.10`): default policy `"reject"` returns `status = "multiple-avocados"`, `crop = null` (`"Multiple avocados in view — frame just one avocado"`). Policy `"largest-centered"` opts into selecting the highest-prominence fruit.
  - If the runner-up is small and non-overlapping (e.g., a distant background bin fruit), the dominant foreground avocado returns `status = "detected"`.
- **Non-finite detector output (`NaN`/`±Inf`) or schema/checksum failure** raises an explicit error and never guesses a crop or ripeness class.

## Lightweight model & export contract

`TinyAvocadoDetector` (`ml/ripecheck_ml/detector_train.py`) is pure PyTorch + torchvision (MIT / BSD-3, no Ultralytics or non-OSS dependencies):

- **Backbones:** `mobilenet_v3_small` (default for real training; stride 8/16/32 FPN-lite + decoupled box/objectness heads) or `tiny_conv` (ultra-light depthwise-separable ConvNet for fast CPU smoke tests).
- **Static I/O:** input `input` (`float32 [1, 3, S, S]`, `S` multiple of 32 such as `320` or `416`), output `detections` (`float32 [1, 5, N]`, layout `cxcywh_conf_1x5xN`: `[cx, cy, w, h, conf]` in letterboxed pixels). NMS stays outside the graph so ONNX opset 17 and Core ML FLOAT32 ML Program execute identical static ops and thresholds remain configurable via `detector.json`.
- **Parity check:** Export verifies PyTorch ↔ CPU ONNX Runtime raw output `max_abs_diff <= 1e-4` plus exact decision and square-crop agreement on validation images only (never touching test images).

## Release gate

Thresholds live in [`ml/configs/detector_release_gate.toml`](../ml/configs/detector_release_gate.toml):

| Criterion | Proposed threshold |
| --- | --- |
| Non-synthetic data | Required (synthetic datasets always fail) |
| Held-out phone positives | `>= 1` phone-domain positive (`>= 50` total held-out positives) |
| Held-out non-avocado negatives | `>= 50` images (hands, counters, bananas, limes, green apples, etc.) |
| AP@50 | `>= 0.85` |
| Recall at `confidenceThreshold` (IoU >= 0.50) | `>= 0.90` |
| Non-avocado false-positive rate | `<= 0.05` |
| Mean CPU ONNX Runtime latency | `<= 80.0 ms` |
| PyTorch ↔ ONNX parity | `pass == true` and `max_abs_diff <= 1e-4` |

`detector.json` rejects `kind: "released"` unless `evaluation.status == "passed"`, `evaluation.report` is present, metrics are populated, and `evaluation.dataset` is non-synthetic. `kind: "fixture"` can never carry `evaluation.status == "passed"`.

## CLI workflow

All commands run from `ml/` (`cd ml && uv sync --extra cu132 --group dev`, or `--extra cpu` without an NVIDIA GPU):

```bash
# 1. Regenerate shared geometry golden vectors (contracts/golden/detector-geometry-v1.json)
uv run ripecheck-ml detector golden

# 2. Offline synthetic pipeline smoke test (proves plumbing only; gate is expected to FAIL)
uv run ripecheck-ml detector synth-data --out data/synth/detector-smoke
uv run ripecheck-ml detector train --manifest data/synth/detector-smoke/detector_manifest.jsonl \
  --out runs/detector-smoke --backbone tiny_conv --input-size 128 --epochs 2
uv run ripecheck-ml detector export --run runs/detector-smoke --out runs/detector-smoke/onnx --kind fixture
uv run ripecheck-ml detector evaluate --model runs/detector-smoke/onnx \
  --manifest data/synth/detector-smoke/detector_manifest.jsonl --out runs/detector-smoke/eval --split test

# 3. Real data training & release (ONLY after owner approves data download & collects phone annotations)
uv run ripecheck-ml detector import-openimages \
  --annotations data/external/open-images-v7/annotations-bbox.csv \
  --class-descriptions data/external/open-images-v7/oidv7-class-descriptions.csv \
  --image-labels data/external/open-images-v7/annotations-human-imagelabels.csv \
  --images data/external/open-images-v7/images \
  --out data/detector/openimages/detector_manifest.jsonl

uv run ripecheck-ml detector import-yolo \
  --images data/field/phone-detect/images \
  --labels data/field/phone-detect/labels \
  --metadata-csv data/field/phone-detect/metadata.csv \
  --domain phone \
  --out data/detector/phone/detector_manifest.jsonl

uv run ripecheck-ml detector import-negatives \
  --images data/field/hard-negatives \
  --domain phone \
  --out data/detector/negatives/detector_manifest.jsonl

uv run ripecheck-ml detector merge \
  --manifest data/detector/openimages/detector_manifest.jsonl \
  --manifest data/detector/phone/detector_manifest.jsonl \
  --manifest data/detector/negatives/detector_manifest.jsonl \
  --assign-splits \
  --out data/detector/combined/detector_manifest.jsonl

uv run ripecheck-ml detector train \
  --manifest data/detector/combined/detector_manifest.jsonl \
  --out runs/detector-v1 --backbone mobilenet_v3_small --input-size 320 --epochs 40 --pretrained

uv run ripecheck-ml detector export --run runs/detector-v1 --out runs/detector-v1/export --kind candidate
# Optional on macOS/Linux with `--extra coreml`:
uv run ripecheck-ml detector export-coreml --run runs/detector-v1 --out runs/detector-v1/export \
  --onnx-dir runs/detector-v1/export --kind candidate

uv run ripecheck-ml detector evaluate --model runs/detector-v1/export \
  --manifest data/detector/combined/detector_manifest.jsonl \
  --out runs/detector-v1/eval --split test --strict

# Promote ONLY after the gate passes on held-out phone photos + hard negatives:
uv run ripecheck-ml detector release --model runs/detector-v1/export \
  --report runs/detector-v1/eval/detector_report.json --out runs/detector-v1/released
```
