# Model contract (v1)

Status: **new specification, 2026-11.** Not derived from the 2023 prototype, whose class order and preprocessing were never recovered (see [PROVENANCE](PROVENANCE.md)).

Any model the web app loads must ship as two files in one directory:

```
models/<slot>/model.json   # metadata (this contract)
models/<slot>/model.onnx   # ONNX graph, opset ≥ 17, single image input
```

| Slot | Loaded in mode | Accepted `kind` |
| --- | --- | --- |
| `models/active/` | default (`/`) | `released` only (needs `evaluation.status: "passed"` and a report) |
| `models/candidate/` | `?mode=evaluation` | any; results labeled *Evaluation mode — unvalidated model output* |
| `models/fixture/` | `?mode=simulation` | `synthetic-fixture` only; results labeled *Simulated output — not a ripeness assessment* |

The default build has no `models/active/` directory, so the app shows **Model unavailable** and makes no model requests at all (decided at build time).

## Metadata

Source of truth: [`web/src/inference/metadata.ts`](../web/src/inference/metadata.ts) (zod). Generated JSON Schema: [`contracts/model-metadata.schema.json`](../contracts/model-metadata.schema.json) (`npm run contract:schema`; CI fails if stale). The Python exporter validates against the same JSON Schema, and both sides enforce the cross-field rules below in code.

Key fields:

- `kind`: `synthetic-fixture` | `smoke` | `candidate` | `released`.
- `classes`: **ordered** list; output index *i* ⇔ `classes[i]`. Unknown or missing class order ⇒ unavailable.
- `input`: `NCHW`, 3 channels, `srgb`, `width`/`height`, `mean`/`std`, `preprocessing: "ripecheck-preprocess-v1"`.
- `output`: `logits` (softmax with `temperature`) or `probabilities` (each in [0,1], sum 1 ± 1e-3).
- `decision.minConfidence`: below it the app shows **Uncertain**. A threshold is not an accuracy figure.
- `file.sha256` and `file.bytes`: the browser verifies the hash before creating a session.
- `provenance` and `evaluation`: where the data and the gate report live.

Cross-field rules: class ids are unique. A `released` model requires `evaluation.status == "passed"` and a non-null `evaluation.report`. A `synthetic-fixture` or `smoke` model can never have `passed`.

## Refusals (the adapter never maps these to a class)

| Condition | Outcome |
| --- | --- |
| No model in slot / 404 | `unavailable: no-model` / `model-not-found` |
| Metadata fails schema, unknown class map | `unavailable: invalid-metadata` / `unknown-class-map` |
| `kind` not permitted in current mode | `unavailable: model-not-permitted` |
| Hash mismatch | `unavailable: checksum-mismatch` |
| Graph input/output names or dims differ from metadata | `unavailable: incompatible-model` |
| Output length ≠ class count, empty | `error: malformed-output` |
| NaN / ±Inf | `error: non-finite-output` |
| Probabilities outside [0,1] or not summing to 1 | `error: out-of-range-output` |
| Runtime throws | `error: inference-failed` |

## `ripecheck-preprocess-v1`

Implemented in [`web/src/inference/preprocess.ts`](../web/src/inference/preprocess.ts) and `ml/ripecheck_ml/preprocess.py`, verified by the shared golden vectors in [`contracts/golden/preprocess-v1.json`](../contracts/golden/). All arithmetic is float64 until the final float32 cast.

1. **Decode.** 8-bit sRGB RGBA with EXIF orientation applied. Alpha is ignored; photos are opaque.
2. **Crop.** Integer rectangle `{x, y, width, height}` in source pixels; must lie inside the image. The app enforces square crops.
3. **Box prefilter.** `k = max(1, floor(min(cropW / outW, cropH / outH)))`. If `k > 1`, output size `floor(cropW/k) × floor(cropH/k)`; each pixel is the mean of its k×k block. Trailing rows/columns that don't fill a block are dropped.
4. **Bilinear resize** to `outW × outH` with half-pixel centres: `src = (dst + 0.5) * (in/out) - 0.5`, clamped to `[0, in-1]`; `x1 = min(x0+1, in-1)`. No antialiasing beyond step 3.
5. **Normalise.** `v = (p / 255 - mean[c]) / std[c]`, layout `[1, 3, H, W]`, float32.

Why not `canvas.drawImage` scaling or PIL `resize`? Their resampling kernels are engine-specific. A model can lose accuracy simply because the browser resized pixels differently from training. Training, offline evaluation and the browser all call this one algorithm.

Known residual parity risks are measured by the browser evaluation harness ([docs/EVALUATION.md](EVALUATION.md)), not assumed away:

- JPEG decoders can differ by ±1 per channel.
- ICC profiles: browsers convert Display P3 to sRGB; PIL does not unless asked.
- Safari Private Browsing may add noise to canvas readback.

## Prediction record (shared by Python and browser evaluation)

One JSON object per line:

```json
{"sample_id": "s-0001", "source": "browser", "status": "evaluation-result",
 "top_class": "ready", "probabilities": {"firm": 0.1, "breaking": 0.2, "ready": 0.6, "overripe": 0.1},
 "model_id": "ripecheck-stage", "model_version": "0.1.0"}
```

`status` uses the outcome vocabulary above (`unavailable`, `error`, `uncertain`, `simulated-result`, `evaluation-result`, `result`). `top_class` and `probabilities` are `null` when the status is `unavailable` or `error`.

## Field log record (phone captures → test set)

The web app's field log exports one JSON object per line to `ripecheck-field-log-<date>.jsonl`.
Photos are saved separately by the user as JPEG (quality 0.95), named exactly `image_file`.
The saved JPEG carries no EXIF rotation; its pixels are already upright. Each record is a
**prediction record** (above) plus capture metadata:

```json
{"sample_id": "A07-20261104T153012", "source": "field",
 "status": "evaluation-result", "top_class": "ready",
 "probabilities": {"firm": 0.1, "breaking": 0.2, "ready": 0.6, "overripe": 0.1},
 "model_id": "ripecheck-stage", "model_version": "0.1.0",
 "fruit_id": "A07", "captured_at": "2026-11-04T15:30:12.345Z",
 "device": "iPhone; Safari 19", "notes": "",
 "image_file": "A07-20261104T153012.jpg", "image_width": 1920, "image_height": 1080,
 "crop": {"x": 420, "y": 120, "size": 840},
 "app_mode": "evaluation", "image_source": "camera"}
```

| Field | Meaning |
| --- | --- |
| `sample_id` | Unique per capture (fruit id + timestamp) |
| `status`, `top_class`, `probabilities`, `model_id`, `model_version` | As in prediction records; `null` when the status is `unavailable`/`error`. Records with `unavailable` still matter: they carry the photo and crop for later offline prediction. |
| `fruit_id` | Typed by the tester; must match the ground-truth CSV |
| `captured_at` | ISO 8601 UTC with milliseconds |
| `device` | Short user-agent summary |
| `image_file`, `image_width`, `image_height` | Saved photo and its pixel size |
| `crop` | Square crop in the saved image's pixel coordinates; maps to manifest `crop_x`, `crop_y`, `crop_size` |
| `app_mode` | `local` \| `simulation` \| `evaluation`. `simulation` outputs are ignored as predictions. |
| `image_source` | `camera` \| `upload` |
| `firmness_answer` | Optional, added 2026-11: tester's hand-feel answer `firm` \| `slight-give` \| `soft` \| `very-soft` \| null. Logged for evaluation only; never used in the app's answer. Ignored by the current importer. |
| `quality_issue` | Optional, added 2026-11: photo-quality heuristic verdict for the square (`too-dark` \| `too-bright` \| `blurry` \| `low-detail` \| null). Ignored by the current importer. |
| `view_index` | Optional, added 2026-11: `1` for a single scan, `2` for the other side in a two-view scan. Ignored by the current importer. |

`ripecheck-ml datasets import-field --log … --images … --ground-truth gt.csv --tz <offset> --out …`
validates every field. It turns the records into a test manifest (labels derived from
measured `days_to_ready`) and writes `predictions.field.jsonl`, the in-app predictions,
which `evaluate` can score directly.
