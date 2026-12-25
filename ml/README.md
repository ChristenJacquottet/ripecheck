# ripecheck-ml — training, export and evaluation pipeline

> **Training on real data:** see [docs/TRAINING_PLAN.md](../docs/TRAINING_PLAN.md). In short:
> `scripts/setup-windows.ps1` (or `scripts/setup.sh`), then "Train RipeCheck." or
> `uv run ripecheck-ml run --plan configs/plans/hass-v1.toml`.

> **Status (2026-11-04): local GPU training and studio evaluation completed.**
> The [Windows RTX 3060 report](../docs/reports/2026-11-04-hass-v1.md) records the real Hass
> experiment and validation continuation. Its tested candidate fails the release gate;
> no model is released. Data, runs and weights remain local and git-ignored. Phone
> performance is unmeasured. The historical synthetic example below remains plumbing
> evidence only; synthetic data cannot pass the release gate.

The pipeline turns a photo dataset with measured ground truth into an ONNX model that the
web app can load under the [model contract](../docs/MODEL_CONTRACT.md). It then decides,
with a reproducible report, whether that model may be shown to users.

```
photos + ground truth ──► manifest.csv ──► split (by fruit) ──► train ──► calibrate ──► export (smoke|candidate)
                                                                                             │
          ┌──────────────────────────────────────────────────────────────────────────────────┤
          ▼                                                                                  ▼
  predict (python, onnxruntime)                                    browser-eval (web/scripts/browser-eval.ts:
          │                                                         real app, Chromium, model in models/candidate/)
          └────────────────────► evaluate --predictions browser.jsonl --compare python.jsonl ◄┘
                                          │  metrics + parity + release gate → report.md / report.json
                                          ▼
                                 release (only if gate PASS) ──► web/public/models/active/
```

## Setup

Requires Python ≥ 3.12 and [uv](https://docs.astral.sh/uv/).

```bash
cd ml
uv sync --group dev --extra cpu       # numpy, pillow, onnx, onnxruntime, jsonschema + torch/torchvision (CPU) + pytest/ruff
# NVIDIA GPU (Windows/Linux): --extra cu132 (recent driver) or --extra cu126 (older driver). Exactly one flavour.
uv run pytest                         # full suite including the end-to-end smoke pipeline (~15 s on 4 CPU cores)
uv run pytest -m "not slow"           # skip the training smoke test
uv run ruff check . && uv run ruff format --check .
```

`uv.lock` pins every package for all three torch flavours (`cpu`: torch 2.15.0+cpu, `cu132`: 2.15.0+cu132, `cu126`: 2.14.1+cu126; `train` is an alias of `cpu`). They resolve from the matching PyTorch wheel indexes on Linux and Windows. macOS gets the PyPI wheels, which include MPS. No re-locking is needed to switch: `uv sync --extra cu132`.

Without the `train` extra you can still validate manifests, run predictions and evaluate.

## Commands

All commands run as `uv run ripecheck-ml <command>` (or `uv run python -m ripecheck_ml <command>`).

| Command | What it does |
| --- | --- |
| `golden` | Regenerates `contracts/golden/preprocess-v1.json`, the shared Python↔TypeScript preprocessing vectors |
| `fixture-model` | Regenerates the hand-built `web/public/models/fixture/` graph (byte-reproducible) |
| `synth-data --out DIR` | Writes a **synthetic** smoke dataset, a manifest and a dataset card marked `synthetic: true` |
| `validate MANIFEST [--check-sessions]` | Checks schema, labels, files and splits; fails on fruit leakage |
| `split MANIFEST [--holdout-session S]...` | Deterministic fruit-level 70/15/15 split → `manifest.split.csv` |
| `train --manifest M --out RUN [--pretrained] [--device auto]` | Fine-tunes MobileNetV3-Small |
| `calibrate --run RUN` | Temperature scaling on validation logits |
| `export --run RUN --out DIR --kind smoke\|candidate` | Writes ONNX + `model.json`, then checks torch↔onnxruntime parity |
| `export-coreml --run RUN --out DIR --kind smoke\|candidate` | Writes `RipeCheck.mlpackage` + `coreml.json` sidecar alongside strict v1 `model.json` (`--extra coreml`, iOS16, `float32`, CPU ONNX parity) |
| `predict --model DIR --manifest M --out P.jsonl` | Offline predictions as contract prediction records |
| `evaluate --manifest M --predictions B.jsonl --compare P.jsonl --model DIR --out EVAL [--strict]` | Metrics, parity and the release gate |
| `release --model DIR --report EVAL/report.json --out ../web/public/models/active` | Promotes a **candidate** only if its report passed and matches the model's sha256 (owner decision) |
| `doctor [--gpu]` | Checks Python, uv, torch/CUDA/VRAM, Node/npm, Playwright Chromium, disk, datasets and owner approvals, and prints fixes |
| `datasets list` / `fetch NAME --accept-license` / `import NAME` | Registry in `datasets/*.toml`. Downloads to `data/external/NAME/` (licence-gated, hash-checked) and writes `manifest.csv`, `labels.toml` and `DATASET_CARD.md` |
| `datasets import-field --log … --images … --ground-truth … --out …` | Phone field log, photos and measured ground truth become a phone-domain test manifest plus in-app predictions |
| `datasets pull-field (--bundle DIR \| --from-supabase) [--include-holdout] --out …` | Syncs a local field bundle or owner Supabase collector (train/val by default; `--include-holdout` for test) with split freeze and quarantine |
| `baselines --manifest M --out DIR` | Majority, colour-histogram and foreground colour/texture HGB baselines; val-only strongest selection |
| `evaluate … --baseline BASELINE_DIR` | Uses the frozen development-selected strongest baseline for paired fruit-bootstrap significance |
| `run --plan configs/plans/P.toml [--redo STAGE] [--allow-unapproved]` | The whole loop, resumable, with test-look ledger and budgets. See [TRAINING_PLAN.md](../docs/TRAINING_PLAN.md) |

### Smoke run (what was actually executed)

```bash
uv run ripecheck-ml synth-data --out data/synthetic-smoke
uv run ripecheck-ml split data/synthetic-smoke/manifest.csv --holdout-session synth-kitchen-3
M=data/synthetic-smoke/manifest.split.csv
uv run ripecheck-ml train --manifest $M --out runs/smoke-demo/train --epochs 15 --batch-size 16 --device cpu
uv run ripecheck-ml calibrate --run runs/smoke-demo/train
uv run ripecheck-ml export --run runs/smoke-demo/train --out runs/smoke-demo/model --kind smoke
uv run ripecheck-ml predict --model runs/smoke-demo/model --manifest $M --out runs/smoke-demo/predictions.python.jsonl
# browser side (see web/README or docs/EVALUATION.md):
#   npm --prefix ../web run eval:browser -- --model ml/runs/smoke-demo/model --manifest ml/$M --out ml/runs/smoke-demo/predictions.browser.jsonl
uv run ripecheck-ml evaluate --manifest $M --predictions runs/smoke-demo/predictions.browser.jsonl \
  --compare runs/smoke-demo/predictions.python.jsonl --model runs/smoke-demo/model --out runs/smoke-demo/eval
```

`data/` and `runs/` are git-ignored. The report carries the banner **SYNTHETIC SMOKE — NOT EVIDENCE OF RIPENESS ACCURACY**, and its gate always fails.

## Dataset manifest

CSV, one row per photo, with image paths relative to the manifest. The required columns are:

- `sample_id`, `image_path`, `fruit_id`, `session_id`, `captured_at` (ISO 8601)
- `days_to_ready`: ground truth measured *after* the photo (see [docs/DATA_PROTOCOL.md](../docs/DATA_PROTOCOL.md))
- `source`, `license`

The optional columns are:

- `device`, `lighting`, `cultivar`, `firmness_n`, `cut_check`
- `crop_x`, `crop_y`, `crop_size`. When all three are empty, the app's default crop is used: a centred square, 80% of the short side.
- `label` (checked against the derived label), `split`

Labels come from `days_to_ready` through `configs/labels.toml`, the **proposed** `ripeness-stage-v1` stages:

| Stage | Rule (days to ready) |
| --- | --- |
| `firm` | d ≥ 3 |
| `breaking` | 1 ≤ d < 3 |
| `ready` | −1 < d < 1 |
| `overripe` | d ≤ −1 |

Splits are by `fruit_id`. Photos of the same avocado on different days never straddle train and test. `--holdout-session` sends every fruit seen in that session to test, so the gate can require at least one unseen capture condition.

## Canonical preprocessing

`ripecheck_ml/preprocess.py` is a float64 port of `web/src/inference/preprocess.ts`. Both are checked against `contracts/golden/preprocess-v1.json`; the measured max difference is 5e-15.

`load_image_srgb` applies EXIF orientation and converts embedded ICC profiles to sRGB, matching what browsers hand to a canvas. Training augmentations (rotation ±8°, crop jitter ±10%, brightness/contrast ±0.2, saturation ±0.1, **hue ±0.02 only**) run on the full image *before* the canonical crop and resize. That way the network only ever sees what the browser produces. Hue jitter stays tiny because skin colour is part of the signal under test.

## Model and training notes

- **Backbone.** torchvision MobileNetV3-Small (about 6 MB ONNX), chosen to run on phones via onnxruntime-web WASM.
- **Pretrained weights are off by default.** `--pretrained` downloads torchvision's ImageNet weights. Real data will almost certainly want it; record that choice in the data card.
- **BatchNorm.** When training from scratch, momentum is reset from torchvision's 0.01 to 0.1. Otherwise eval-mode statistics never converge on small datasets and the model predicts a constant (observed, then fixed).
- **Training loop.** AdamW, cosine schedule, label smoothing 0.05, inverse-frequency class weights, early stopping on validation macro-F1, and seeded deterministic algorithms.
- **Export.** Uses the TorchScript ONNX exporter (`dynamo=False`, opset 17, IR 8), which PyTorch has deprecated. onnxruntime-web 1.31 was checked to load it, with logits matching Python onnxruntime within 1e-6. Migrating to the `torch.export` exporter requires `onnxscript` and a re-check of web compatibility.
- **Calibration.** Temperature scaling on validation logits, stored in `model.json` (`output.temperature`, `decision.calibrated`). It is re-measured as test-split ECE in `evaluate`.
- **Uncertainty.** `decision.minConfidence` (default 0.6) controls when the app says **Uncertain**. It is a product threshold, not an accuracy claim. Tune it on validation data, never on test.

## Evaluation and the release gate

`evaluate` reports:

- coverage, plus accuracy and macro-F1, each on all scored and on covered predictions
- **strict** accuracy and macro recall, where uncertain, error and missing all count as wrong, with fruit-level bootstrap 95% CIs
- per-class precision and recall, and the confusion matrix
- ECE over 15 bins
- adjacent-stage versus severe (two or more stages off) error rates
- browser↔Python parity

`configs/release_gate.toml` holds **proposed** thresholds. They are owner decisions, not results. The gate fails for synthetic data, for too few fruits per class, for missing browser parity and for the absence of an unseen capture session.

## What a resourced agent still has to do

1. Collect data per [docs/DATA_PROTOCOL.md](../docs/DATA_PROTOCOL.md). This needs humans, avocados and phones.
2. `validate` and `split` with a held-out session, then train with `--pretrained --device cuda` or `mps`.
3. `export --kind candidate`, then predict in both Python and the browser, then `evaluate --strict`.
4. Only on PASS: `release` into `web/public/models/active/`, rebuild the web app, and run the device checks in [docs/EVALUATION.md](../docs/EVALUATION.md).
