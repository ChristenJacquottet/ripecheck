# Training plan

Status, 2026-11-04: a full local Windows RTX 3060 run now has
[studio evaluation evidence and a validation search record](reports/2026-11-04-hass-v1.md).
The tested candidate fails the release gate and remains local; no model is released.
Phone-domain performance is unmeasured. The earlier sandbox CPU sanity run below is
separate historical evidence.

The [strongest-baseline follow-up](reports/2026-11-04-strong-baseline-v1.md) adds five-fold
fruit-grouped CV, storage holdouts, ordinal metrics and a days-to-observed-stage-4 head.
Look 2 of 3 still fails the gate: the selected feature/HGB baseline has higher strict
macro recall than the frozen CNN. Tam is test-only and was excluded from development.

**Test reservation (owner review, 2026-11-04): two of three Hass studio looks are used.**
Reserve the remaining studio look; do not evaluate new candidates on that test split.
The next new test evaluation is for the phone field set, once collected and frozen,
with its own test-set hash/ledger. It is not permission to reuse the studio test or
reset its count. Further model selection, robustness sweeps and hybrid experiments
must use train+val only. Reanalysis of the existing look-2 prediction files is labelled
post-hoc and cannot change the frozen gate, selected baseline or model.

The [coverage-matched review analysis](reports/2026-11-04-strong-baseline-v1.md#coverage-matched-review-diagnostics)
separates abstention policy from argmax quality: the CNN has higher all-scored macro
recall, while its approved strict gate still fails. Do not describe the strict deficit
as evidence that the CNN's classification is significantly worse.

The [frozen capture-robustness experiment](reports/2026-11-04-robustness-v1.md) is now
complete on the original train+val only: five original outer folds, 20 full-resolution
conditions and four methods including a clean-inner-selected embedding/feature hybrid.
The CNN loses less recall under white balance, exposure, JPEG and the mixed condition;
colour LR loses least under motion blur. The hybrid meets no predeclared promising
criterion. This is synthetic studio evidence, not phone performance. The test ledger
remains 2 of 3, and cumulative conservative GPU accounting is 10.429770610916657 / 12 h.

The [augmentation-matched baseline study](reports/2026-11-04-augmented-baselines-v1.md)
then fits eight copies from the exact CNN augmentation/cache/geometry package, CPU-only.
It substantially reduces foreground HGB's lighting degradation, with lower clean recall;
its WB/exposure/mixed loss differences versus CNN are unresolved, while CNN remains
higher in absolute clean/mixed recall. Architecture alone is not identified as the cause.
This fixed research ablation changes no default recipe, selected gate baseline or
release threshold. Zero new test looks and zero new GPU time; the reservation above
and the 10.429770610916657 / 12 h cumulative total remain unchanged.

## TL;DR: on a machine with a GPU

```powershell
git clone https://github.com/christenjacquottet/ripecheck; cd ripecheck
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1     # uv, CUDA torch, npm ci, Chromium, doctor
# owner: review and flip ml/configs/owner-approvals.toml (3 decisions, see below)
```

Then tell your agent (Claude Code, Codex, …) one line:

> **Train RipeCheck.**

The agent follows [`.claude/skills/train-ripecheck/SKILL.md`](../.claude/skills/train-ripecheck/SKILL.md)
(AGENTS.md and CLAUDE.md point there). Without an agent: `scripts\train.ps1` or `make train`.

## What "significant" means here

A model is worth showing only if it beats the cheapest honest alternative on fruit it has
never seen. Two baselines are trained on the same split:

- **majority**: always the most common stage.
- **colour**: logistic regression on hue/saturation/value histograms of the same crop. This
  is the principled version of the 2023 prototype's hue thresholds.

**Significant** = the lower end of the fruit-level paired-bootstrap 95% CI of Δ strict
macro recall (model − strongest simple baseline selected on train+val) is above 0.
The contenders are colour-histogram logistic regression and foreground colour/texture
histogram gradient boosting; see [the grouped protocol](STRONG_BASELINE_EVALUATION.md). The model's "uncertain" answers count as
wrong; the baseline never abstains, so the test is conservative. The rule is in
`ml/configs/release_gate.toml` (`require_significance_vs_baseline`, proposed). The other
gate rows (fruit counts, calibration, severe errors, browser↔Python parity, unseen session)
still apply on top.

Significant on the **Hass test split** means "learned something beyond colour **in the
studio**". It does not mean it works on a phone in a shop. That needs the field set
(plan `hass-plus-field-v1`).

## Owner decisions (ml/configs/owner-approvals.toml)

| Key | Decide | Default |
| --- | --- | --- |
| `hass_license_accepted` | Use the Mendeley Hass dataset under CC BY 4.0 with attribution. The site footer's generic "all rights reserved … AI training" text conflicts with the dataset's licence field; see [datasets/hass-mendeley.md](datasets/hass-mendeley.md). | false |
| `ready_stage_mapping_approved` | Ripening Index → stages: 1→firm, 2→breaking, **3 and 4→ready**, 5→overripe. The alternative is 3→breaking. | false |
| `gate_thresholds_approved` | The thresholds in `release_gate.toml`, including the significance rule. | false |
| `max_gpu_hours_per_run` | Compute an agent may spend per run without asking. | 12 |

Plans with `require_approvals = true` refuse to start while any of these is false. Agents
are instructed never to flip them.

## Data

| Dataset | Role | Notes |
| --- | --- | --- |
| [`hass-mendeley`](datasets/hass-mendeley.md) | train / val / studio test | 478 Hass fruits, 14,710 photos, daily, 5-stage visual index, CC BY 4.0. Downloaded and verified here. |
| `field-phone` | **phone test** | Your photos via the app's field log plus measured ground truth ([DATA_PROTOCOL.md](DATA_PROTOCOL.md#field-captures-with-the-app)). |
| `roboflow-avocado-ripe-level` | external test only | Manual export zip; unknown provenance. |
| `strawberry-avocado-mendeley` | not used | Only 1,333 of its 14,630 images are originals; deposit is a code dump. |

```bash
cd ml
uv run ripecheck-ml datasets list
uv run ripecheck-ml datasets fetch hass-mendeley --accept-license   # ~420 MB, sha-checked
uv run ripecheck-ml datasets import hass-mendeley                   # manifest + crops (~2.5 min)
```

## Plans

| Plan | Purpose | Approvals | Compute |
| --- | --- | --- | --- |
| `hass-v1-quick` | Sanity: 120 fruits, 2 epochs, MobileNetV3-Small | not required (report labelled UNAPPROVED) | CPU, ~25 min |
| `hass-v1` | Real run: 6-config bounded search, studio test (ambient storage group held out) | required | GPU, est. 1–3 h |
| `hass-plus-field-v1` | Train on all Hass fruits, **test on your phone photos** | required + field set | GPU, est. 1–2 h |

`ripecheck-ml run --plan <plan>` stage graph (resumable; each stage stamps `runs/<plan>/stages/`):

```
doctor → approvals → data (import, subset, fruit-level split, leakage check)
       → baselines (majority, colour) → search (val only) → select (best val macro-F1)
       → calibrate (temperature, val) → export (candidate ONNX + metadata + attribution)
       → predict (TEST LOOK, ledger-guarded) → browser (real app in Chromium)
       → evaluate (gate + significance) → SUMMARY.md + ledger
```

### Rules the code enforces

- **Validation-only selection.** The test split is predicted once per run, after everything
  else is frozen.
- **Test-look ledger.** `ml/runs/ledger.jsonl` counts looks per test-set hash. A 4th look is
  refused unless `--i-understand-test-reuse` is given, and the override is recorded.
- **Approvals.** Real plans refuse to start until the owner approvals are set.
- **No release from a run.** Nothing writes `web/public/models/active/`. `release` stays a
  manual, human-approved command.
- **Budgets.** `max_configs` and `max_hours` (capped by `max_gpu_hours_per_run`). Training
  stops at the time budget.

### Training details

- **Backbones:** `mobilenet_v3_small`, `mobilenet_v3_large`, `efficientnet_b0`. All are
  ImageNet-pretrained, 224 px, exported as ONNX opset 17 and run by onnxruntime-web WASM.
- **GPU speed-ups:** CUDA AMP (fp16), channels-last, cuDNN autotune when
  `deterministic = false`, and `workers = "auto"` (Windows-safe spawn).
- **Cache:** each crop's context region is resized once to 256² and stored as `.npy` in
  `ml/runs/_cache/` (~2.9 GB for the full dataset).
- **Studio→phone augmentation:**
  - background replacement (the studio background is uniform, so the fruit mask comes from
    border colour);
  - rotation, brightness/contrast/saturation, per-channel white balance;
  - blur, JPEG re-compression, noise, and crop jitter/scale.
  - **Hue jitter stays at ±0.02**, because skin colour is signal.
- **Class balance:** balanced sampling or a class-weighted loss, plus label smoothing.
- **Resume:** `last.pt` every epoch.
- **Canonical preprocessing is always the last step.** Test predictions, export parity and
  browser evaluation use the full-resolution canonical path, so cache effects can't hide.

### Next-experiment ladder (for agents iterating "until significant")

Change one thing per config. Order is by expected value per GPU-hour. Judge on validation
macro-F1 and keep the same `[data]` section so the test set stays the same.

1. Larger backbone (`mobilenet_v3_large`, then `efficientnet_b0`).
2. Learning rate ×0.5 / ×2 around the best.
3. Stronger domain augmentation (`bg_replace_p` 0.8, `white_balance` 0.18, `jpeg_p` 0.6).
4. Longer schedule (epochs 45–60, patience 10) if validation was still rising.
5. `balanced_sampler = false` with the class-weighted loss.
6. Input crop context: re-import with a larger bbox margin (`fruit_bbox_crop(margin=…)`).
7. Ordinal-aware loss or label smoothing 0.1 (if adjacent-stage errors dominate).

Stop when significance passes, when the budget is spent, or after two iterations each
gaining under 0.01 validation macro-F1.

For the current Hass experiment, the studio-test reservation above takes precedence
over this general ladder: any new recipe stays in development until a field evaluation
is separately ready. The validation-only white-balance, exposure, blur and JPEG sweep
and the fixed embedding/foreground hybrid are complete under the committed
[robustness protocol](ROBUSTNESS_EVALUATION.md); see the report above. Optional
perturbation-matched CNN retraining was prospectively skipped to preserve the budget.
Any follow-up recipe needs a new frozen development protocol; never retune it against
saved studio test scores, and never spend the reserved studio look.

## Estimated runtimes (estimates, not measurements)

| Hardware | hass-v1 (6 configs × ≤30 epochs, ~10k train images) |
| --- | --- |
| Sandbox CPU (4 vCPU) | ~1–2 days (6 configs; MobileNetV3-Large/EfficientNet are several times slower than Small). Measured for MobileNetV3-Small with augmentation: 70 s per epoch for 1,946 train + 472 val images with a warm cache (≈0.03 s/image); 158 s for the first, cache-building epoch. |
| NVIDIA T4 (Kaggle/Colab free) | ~3–6 h. Data loading/augmentation on 2–4 CPU cores is the bottleneck. |
| RTX 3080/4080/4090 desktop | ~1–2.5 h, with 8+ CPU workers |

These are extrapolated from the sandbox timing and typical MobileNet/EfficientNet-B0
throughput. Measure your own by running `hass-v1-quick` first.

Browser evaluation drives the real UI once per test photo. It measured 0.72 s per photo here
(1,260 photos in 905 s). For `hass-v1`'s ~4.7k-photo test split, budget about an hour
regardless of GPU.

## Test the candidate on your phone

The model never leaves your network.

1. `copy ml\runs\hass-v1\model\* web\public\models\candidate\` (create the folder; it is git-ignored).
2. Serve the app so the phone can open it with camera access. Put the phone on the same Wi-Fi and run
   `npm --prefix web run phone -- --mode evaluation`.
   This builds the app, serves it over HTTPS on your LAN with a self-signed certificate, and prints the URL to open.
   Accept the certificate warning once. Details, including the Windows firewall prompt, are in [PHONE_TESTING.md](PHONE_TESTING.md).
   Alternatives:
   - **Android over USB:** `adb reverse tcp:5173 tcp:5173` + `npm --prefix web run dev`, then open `http://localhost:5173/?mode=evaluation`. Localhost counts as a secure context.
   - **An HTTPS tunnel you control.** It makes the page and the model reachable by anyone with the URL while it runs.
3. Results show *Evaluation mode — unvalidated model output*. Turn on Settings → *Field test mode* to tag captures with fruit IDs. Export the log for the phone test set.

## Free and cheap GPUs

See [GPU_OPTIONS.md](GPU_OPTIONS.md) and the notebooks
[`notebooks/train_kaggle.ipynb`](../notebooks/train_kaggle.ipynb) and
[`notebooks/train_colab.ipynb`](../notebooks/train_colab.ipynb).

## Sandbox CPU sanity run (studio-domain test split, not a release, not phone evidence)

Run on 2026-11-04 in this repository's cloud sandbox (4 vCPU, no GPU), command:
`uv run ripecheck-ml run --plan configs/plans/hass-v1-quick.toml --allow-unapproved --accept-license`.
It proves the real-data path works end to end:

- download → import → split → baselines → train → calibrate → export;
- Python predictions → **browser predictions through the real app in Chromium** → evaluate.

It is **not** a model result. The settings are unapproved; it used 120 of 478 fruits,
2 epochs and one config; and its test split is studio photos.

**Data:** subset of 120 fruits split by fruit (train 1,946 photos / 57 fruits, val 472 / 11,
test 1,260 / 52, test = storage group `Tam` held out plus a hash share). Test fruits per
class: firm 52, breaking 50, ready 50, overripe 46.

**Model:** MobileNetV3-Small, ImageNet-pretrained, 2 epochs.

- Validation macro-F1 was 0.508 after epoch 1 and 0.633 after epoch 2.
- Temperature after calibration: 1.32. Validation ECE went from 0.152 to 0.115.
- Export parity, torch vs onnxruntime: max |Δlogit| 5.2e-6, argmax agreement 16/16.

**Test (studio domain), verbatim from `eval/report.md`:**

| Metric | Value |
| --- | --- |
| n | 1260 |
| coverage | 0.651 (440 uncertain) |
| strict macro recall | 0.502 (fruit-bootstrap CI95 0.480–0.525) |
| accuracy (covered) | 0.645 |
| ECE (covered) | 0.112 |
| severe error rate (covered) | 0.001 |
| browser↔Python argmax agreement | 1.000 (1,260 photos) |
| browser↔Python max \|Δp\| | 0.000 |
| majority baseline strict macro recall | 0.250 |
| **colour baseline** strict macro recall | **0.728** |
| Δ vs colour baseline | **−0.226** (CI95 −0.263 – −0.193, one-sided p = 1.000) |
| gate | FAIL: macro recall CI low, ECE, significance |

What it tells us:

- **The plumbing works on real photos.** In particular, browser and Python agree exactly on
  1,260 real JPEGs.
- **The colour baseline is strong on this studio dataset** (Hass skin darkens as it ripens,
  under controlled light). A 2-epoch CNN is far below it. This is why the significance rule
  exists. `hass-v1` (pretrained, more epochs, larger backbones) must beat 0.73-ish
  colour-only performance with a CI above zero to count.
- **The quick model's main confusion is ready → overripe** (178 of 215 covered "ready"
  photos). With visual labels 3/4 vs 5, this is the boundary to watch, and it relates to the
  owner's stage-mapping decision.
- **Timings:** baselines 39 s, training 230 s, Python predictions 31 s, browser
  evaluation 905 s; about 20 min wall-clock in total.

## Phase 2: "point the camera, see the avocado and its ripeness"

The app today analyses the square reticle. The user aims; nothing claims to find the fruit.
Real detection needs its own model, data and evaluation. **No fake detection**: no colour
blobs or ellipse guesses presented as "detected".

**Option A — presence gate (cheaper, do first).** A 2-class "one avocado fills the reticle
/ not" classifier.

- **Positives:** Hass crops plus field crops.
- **Negatives:** licensed or self-shot shelves, hands, other produce (limes, mangos, kiwis
  are the hard ones), and empty tables.
- **Use:** run it before staging. "Not an avocado" means *uncertain*, never a stage.
- **Cost:** same backbone, same contract (`classes: [avocado, not-avocado]`), a few hundred
  negatives.

**Option B — localisation (live boxes).**

1. On a GPU, use an open-vocabulary detector (OWLv2 or Grounding DINO, text prompt
   "avocado") as a *teacher* to pseudo-label boxes in field photos and licensed shelf images.
2. Spot-check 200 boxes by hand and record precision.
3. Distil into a small single-class detector (e.g. an SSDLite/YOLO-n class model, 320 px)
   exported to ONNX for onnxruntime-web.
4. Evaluate box recall/precision at IoU 0.5 on a hand-labelled field set.

Check licences of teacher weights and images before any of this.

**Contract v2 sketch (separate detector model).**

```jsonc
// models/detector/model.json
{ "schemaVersion": 2, "kind": "candidate", "task": "avocado-detect-v1",
  "input": { "width": 320, "height": 320, "preprocessing": "ripecheck-preprocess-v1", ... },
  "output": { "name": "boxes", "type": "xyxy-score", "maxDetections": 10, "scoreThreshold": 0.4 },
  "classes": [{ "id": "avocado", ... }],
  "evaluation": { "status": "passed", "report": "…", "metrics": { "recall@0.5": …, "precision@0.5": … } } }
```

The app would run the detector at ~5 fps on the video frame. It would crop the best box
(square, margin 12%, as the Hass importer does) and pass that crop to the stage model.
Detector and stage model are evaluated separately, then together on the field set.
