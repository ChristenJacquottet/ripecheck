# Agent task: train, evaluate and (maybe) release a real ripeness model

> **The executable version of this brief is the skill
> [`.claude/skills/train-ripecheck/SKILL.md`](../.claude/skills/train-ripecheck/SKILL.md)**
> (one-line prompt: "Train RipeCheck."). Tooling and plans: [TRAINING_PLAN.md](TRAINING_PLAN.md).
> This page keeps the wider context and the release path.

This brief is for an agent working with **real resources**: a GPU or a capable CPU, plus a human partner who can buy avocados, measure firmness and hold phones, or a dataset the owner provides with a documented licence and ground truth. Everything up to this point has been built and verified on synthetic data. Your job is to replace "synthetic" with evidence, or to report honestly why you could not.

Read first:

- [AGENTS.md](../AGENTS.md)
- [PROVENANCE.md](PROVENANCE.md)
- [MODEL_CONTRACT.md](MODEL_CONTRACT.md)
- [DATA_PROTOCOL.md](DATA_PROTOCOL.md)
- [EVALUATION.md](EVALUATION.md)
- [ml/README.md](../ml/README.md)

## Preconditions (stop and ask the owner if any is missing)

- [ ] A dataset collected per DATA_PROTOCOL, or owner-provided images with per-image licence and measured ground truth.
- [ ] The owner has approved the stage thresholds in `ml/configs/labels.toml` and the gate thresholds in `ml/configs/release_gate.toml`. Both are marked PROPOSED.
- [ ] Authorisation for any paid compute. Do not start paid GPU jobs, upload images to third-party services or publish anything without it.

## Steps and exit criteria

1. **Set up.** On Windows run `scripts/setup-windows.ps1`; elsewhere run `scripts/setup.sh`, or `make setup TORCH=cu132`. Then run `uv run ripecheck-ml doctor --gpu`. `make check` and `make smoke-pipeline` must be green, and the synthetic gate must FAIL, before you touch real data. CUDA wheels come from the `cu132`/`cu126` extras; no re-locking is needed.
2. **Ingest.** Use `ripecheck-ml datasets fetch|import hass-mendeley`; it writes the manifest, labels.toml and data card. Bring your own data per DATA_PROTOCOL.md, or the phone field set via `datasets import-field`. Splits are made by `ripecheck-ml run` (fruit-level, hold-out sessions from the plan); its ledger records the test-set hash.
3. **Baseline.** Train `--pretrained` with defaults. Keep `runs/<name>/train/run.json`; it records the dataset hash, label config, seeds and versions. Iterate only against **validation** metrics.
4. **Calibrate and export** as `--kind candidate`. The export parity check (torch↔onnxruntime) must pass.
5. **L3 + L4.** Run `predict`, then `npm run eval:browser`, then `evaluate --compare --strict`. Every parity criterion must pass. If one fails, fix preprocessing (EXIF, ICC, decode) — do not loosen thresholds.
6. **L5 field sessions** per EVALUATION.md, with your human partner on real phones. Fill in the device checklist in VERIFICATION.md with what was actually observed.
7. **Decide.**
   - **If the gate passes:** ask the owner. Releasing is their decision. Propose the exact `ripecheck-ml release` command into `web/public/models/active/` and a model card with the report's numbers, CIs and test-set description verbatim. Only run it after an explicit yes. A pass on the studio (Hass) test alone should not be released for phones; that needs the field set (`hass-plus-field-v1`).
   - **If it fails:** do not release. Write up what failed and what data would most likely fix it. That is a valid, valuable outcome.
8. **Deliver a PR** (do not merge) containing:
   - the data card, model card, `report.md` and field-session sheets;
   - the model files, but only if released and the owner agreed to commit weights (otherwise attach them to a release draft);
   - a VERIFICATION.md update separating software checks, device checks and model evaluation.

## Experiments worth trying, in order of expected value

1. **More and more varied data.** Devices, lighting and batches matter more than architecture at this scale.
2. **Cultivar-specific models,** or a cultivar input the user selects.
3. **Ordinal or regression heads.** Predict `days_to_ready` with an interval, then derive stages; report MAE in days. This is often more useful to people than four classes.
4. **An "is this one avocado?" gate.** A small out-of-distribution or object check so bananas and empty tables give *uncertain*, never a stage. Test it with explicit negative images (licensed or self-shot).
5. **Better uncertainty.** Temperature scaling exists. Try conformal prediction sets for stage, which give a coverage guarantee you can state honestly.
6. **Backbone and size.** Try MobileNetV3-Large or EfficientNet-Lite, and INT8 quantisation (onnxruntime quantize). After each, re-run L4 parity and record model size and phone latency.

## Rules that do not bend

- Never tune anything on the test split. Never move fruit between splits after seeing results.
- Never label photos by eye as stage ground truth.
- Never scrape images. Never use images without a licence.
- Never reuse or quote the 2023 log's 0.9583 figure as a result of this project.
- Never present smoke or candidate output as a ripeness assessment. The app enforces this; your README and posts must too.
- Report unavailable checks as **unverified**, not as passed.
