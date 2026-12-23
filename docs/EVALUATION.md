# Evaluation: from a photo to a ripeness answer you can trust

"Does it work?" is several separate questions. RipeCheck answers them as a ladder. Each rung has an owner, a command, and a statement of what it proves and **what it does not**. A model reaches users only after the top rungs pass.

| Level | Question | How | Runs where | Status |
| --- | --- | --- | --- | --- |
| **L0** Contract | Do the app and pipeline agree on preprocessing, metadata and refusals? | Unit tests; shared golden vectors `contracts/golden/`; JSON Schema generated from zod | CI | ✅ automated |
| **L1** Browser plumbing | Does the real browser path (camera API → canvas → crop → ONNX Runtime Web) work and clean up? | Playwright on the production build, Chromium fake camera, synthetic fixture model | CI | ✅ automated |
| **L2** Pipeline plumbing | Does data → train → calibrate → export → browser inference → report run end to end, with browser = Python? | `make smoke-pipeline` on **synthetic** data; gate must FAIL | CI | ✅ automated |
| **L3** Offline accuracy | How good is a model on real, held-out fruit? | `ripecheck-ml predict` + `evaluate` on a frozen real test split | Agent with data (+GPU) | Recorded on Hass studio; look 2 gate FAIL ([report](reports/2026-11-04-strong-baseline-v1.md)) |
| **L4** Deployed-code accuracy | Does the *shipped web code* reproduce L3 on the same images? | `npm run eval:browser` + `evaluate --compare` (parity gate) | Agent with data | Frozen Hass comparison complete; updated UI checked on 16 validation photos ([report](reports/2026-11-04-strong-baseline-v1.md)) |
| **L5** Capture-path accuracy | Does it work when people take photos live, on real phones? | Field sessions (below) on real devices, ground truth measured afterwards | Humans + devices + agent | ⏳ needs devices |
| **L6** In the wild | Do users get value, and where does it fail? | Opt-in, privacy-preserving feedback; no images leave the device by default | Later | ⛔ out of scope v1 |

## L0–L2 (done, automated)

L0 and L1 are described in [VERIFICATION.md](VERIFICATION.md). For L2:

```bash
make smoke-pipeline         # ~2–3 min on 4 CPU cores
cat ml/runs/smoke-demo/eval/report.md
```

The run trains MobileNetV3-Small on generated ellipses, exports ONNX and runs every test image through the real app in Chromium. It then compares those predictions with Python onnxruntime.

In the recorded run, parity was exact (argmax agreement 1.000, max |Δp| < 1e-6) and the gate failed as designed, with banner *SYNTHETIC SMOKE — NOT EVIDENCE OF RIPENESS ACCURACY*. CI asserts both outcomes.

**What L2 proves:** the code paths are wired correctly and browser preprocessing matches training. **What it does not prove:** anything about avocados.

## L3 + L4: real data (for an agent with resources)

Full brief: [AGENT_TASK_ML.md](AGENT_TASK_ML.md). Plan and rules: [TRAINING_PLAN.md](TRAINING_PLAN.md).
One command runs L3 and L4 together, resumably, with validation-only selection and a
ledger-guarded test look:

```bash
cd ml
uv run ripecheck-ml run --plan configs/plans/hass-v1.toml            # studio test (Hass)
uv run ripecheck-ml run --plan configs/plans/hass-plus-field-v1.toml # phone test (field set)
```

Under the hood it runs the individual commands, which you can also call by hand:

- `datasets fetch|import`, `split` (fruit-level), `baselines`
- `train`, `calibrate`, `export --kind candidate`, `predict`
- `npm run eval:browser`, `evaluate --compare … --baseline …`

The **browser** predictions are primary: they are what users would get. Python predictions are the reference for parity.

Parity failures on real photos most often come from:

- JPEG decoder differences (±1 per channel);
- ICC profiles (Display P3 iPhone photos): the pipeline converts to sRGB on purpose;
- EXIF orientation.

The report quantifies these rather than letting them hide inside an accuracy number.

### Metrics the report produces

- **Strict accuracy and macro recall.** *Uncertain* counts as wrong, so a model cannot look good by abstaining.
- **Fruit-level bootstrap 95% CI.** Resampling avocados, not photos, because photos of one fruit are correlated.
- **Coverage** and **covered accuracy / macro-F1**.
- **ECE** (15 bins). Calibration matters because the UI shows scores.
- **Severe vs adjacent error rate.** Calling a firm fruit "ready" (two or more stages off) is worse than an off-by-one.
- **Browser ↔ Python parity** and the **release gate** (`ml/configs/release_gate.toml`). Its thresholds are owner-set proposals, not claims.
- **Improvement over the strongest simple baseline selected on train+val**: Δ strict macro recall with a fruit-level paired-bootstrap 95% CI and one-sided p-value. "Significant" means the CI's lower end is above 0 (gate row `require_significance_vs_baseline`). The contenders are colour-histogram logistic regression and foreground colour/texture histogram gradient boosting. The gate requires a frozen development selection record; the baseline must not be chosen on test scores. See [the grouped protocol](STRONG_BASELINE_EVALUATION.md).

## L5: field sessions on real phones

Tests that only feed files cannot cover optics, auto white balance, motion blur, mobile permission prompts, rotation or the user's framing. The L5 protocol:

1. **Devices.** At least one iPhone (Safari) and one Android phone (Chrome), plus any device class you intend to claim support for.
2. **Install the candidate model.** Put it in the `models/candidate/` slot of a build served over HTTPS on a private URL or local network. Camera access needs a secure context. Use `?mode=evaluation`, so every result is labelled as unvalidated.
3. **Each session.** For each test fruit (from the frozen test split's fruit pool, never photographed for training):
   1. A tester photographs it live through the app.
   2. They record `fruit_id`, device, lighting, the shown status/class/scores and a screenshot on a field sheet.
   3. They repeat for 3 orientations.
4. **Ground truth comes later,** from the same firmness/cut protocol ([DATA_PROTOCOL.md](DATA_PROTOCOL.md)). The tester must not know it at capture time.
5. **Score the sheet** as a prediction-record JSONL (`source: "field"`) with the same `evaluate` command. Compare L5 against L4 on the same fruit: the gap is the cost of live capture.
6. **Run the device checklist** in [VERIFICATION.md](VERIFICATION.md#2-device-checks-not-yet-run-unverified) on the same devices.

A planned improvement is an in-app *field log*: a local-only JSONL export of each evaluation-mode result with a typed fruit ID. It would remove manual transcription without uploading anything.

An intermediate automated step, between L4 and L5, is also planned. It would transcode test images to Y4M and feed them through Chromium's fake camera, exercising the capture path (video frame → canvas) at scale. It still excludes real optics.

## Release

Only when `evaluate --strict` passes every criterion on real data:

```bash
uv run ripecheck-ml release --model runs/real-v1/model --report runs/real-v1/eval/report.json --out ../web/public/models/active
```

`release` refuses unless the report passed and its sha256 matches the model. It writes `kind: "released"` with the report path into `model.json`. The default app mode then loads the model at build time and labels results *Model estimate from a photo — not food-safety advice*.

Ship the model card ([template](templates/MODEL_CARD.md)) and the report alongside it. Any public accuracy statement must quote the report's CI, test-set description and date — never the 2023 log.
