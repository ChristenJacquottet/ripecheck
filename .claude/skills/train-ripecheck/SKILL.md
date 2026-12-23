---
name: train-ripecheck
description: Train, evaluate and report a RipeCheck avocado-ripeness model end to end on this machine. Use when the owner says "Train RipeCheck.", "train", "go train", "train the model", "start training", or asks to keep training until the result is significant.
---

# Train RipeCheck

The owner's whole instruction is usually one line: **"Train RipeCheck."** This skill is the
rest of the instruction. Follow it in order. Read `docs/TRAINING_PLAN.md` once for the why;
this file is the how. Work from the repo root unless a step says `cd ml`.

## Never

- Never edit `ml/configs/owner-approvals.toml` yourself. Only the owner flips approvals.
- Never tune anything on the test split, never move fruit between splits, never pass
  `--i-understand-test-reuse` without the owner saying so in this conversation.
- Never write `web/public/models/active/`, never run `ripecheck-ml release`, never merge.
- Never upload images anywhere, scrape datasets, or start paid compute without the owner.
- Never report a number that is not in a generated report; never quote the 2023 0.9583 log.

## 1. Environment (fix until green)

```bash
cd ml
uv sync --extra cu132 --group dev        # NVIDIA. Older driver: --extra cu126. No GPU: --extra cpu
uv run ripecheck-ml doctor --gpu
```

Fix every `FAIL` line using the printed `fix:`. Windows helpers: `scripts/setup-windows.ps1`
does uv, Node, `npm ci` and Chromium for you. For browser evaluation you also need
`cd web && npm ci && npx playwright install chromium && npm run build`.
If there is no GPU, say so and ask whether to continue on CPU (hass-v1 takes many hours on CPU).

## 2. Approvals (stop and ask if any is false)

Read `ml/configs/owner-approvals.toml`. If `hass_license_accepted`,
`ready_stage_mapping_approved` or `gate_thresholds_approved` is `false`, STOP and ask the
owner, quoting what each one means (the comments in that file and the `owner_check` in
`ml/datasets/hass-mendeley.toml`). Resume only after the owner has edited the file.
You may meanwhile run the unapproved sanity plan to prove the machine works:
`uv run ripecheck-ml run --plan configs/plans/hass-v1-quick.toml --allow-unapproved`.

## 3. Train

```bash
cd ml
uv run ripecheck-ml run --plan configs/plans/hass-v1.toml
```

It downloads/imports the dataset if needed, splits by fruit, fits the baselines, trains the
plan's search configs (validation-only selection), calibrates, exports a **candidate**,
predicts the test split once, runs the browser evaluation, evaluates against the gate and
the strongest simple baseline selected on train+val, and writes `ml/runs/hass-v1/SUMMARY.md`. It is resumable: if anything
crashes, fix the cause and run the same command again.

## 4. "Don't stop until it's significant"

For the current Hass studio experiment, two of three looks are already used. The owner
reserved the remaining studio look in `docs/TRAINING_PLAN.md`; do not run another
candidate on that test split. Further experiments use train+val only. The next new test
evaluation is the phone field set once available, not another studio look. This specific
reservation takes precedence over the generic iteration procedure below.

Significant = the gate's significance row passes: the lower end of the fruit-level 95% CI
of Δ strict macro recall vs the strongest simple baseline selected on train+val is > 0 (see `ml/configs/release_gate.toml`).

If it is not significant, or validation macro-F1 is clearly improvable, iterate — but only
on **validation** evidence, inside the budget (`max_gpu_hours_per_run` in
owner-approvals.toml, `budget` in the plan):

1. Copy the plan to `ml/configs/plans/hass-v1-iterN.toml` (new `name`), keep `[data]`
   identical (same split ⇒ same test set), and append `[[search]]` entries from the ladder
   in `docs/TRAINING_PLAN.md` ("Next-experiment ladder"), most promising first.
2. Run it. The orchestrator refuses a 4th look at the same test set; plan your looks:
   at most 3 per test set in total, so batch several search configs per iteration.
3. Stop when significance passes, when the budget is spent, or when two consecutive
   iterations improve validation macro-F1 by < 0.01. Do not keep going past the budget.

## 5. Report and hand over

- Write `docs/reports/<date>-<plan>.md`: what ran (configs, hours, GPU), SUMMARY.md and
  `eval/report.md` numbers **verbatim with their CIs**, the significance result, the
  test-look count, what failed or was skipped (e.g. browser parity), and the honest caveat
  that the Hass test set is studio photos — phone performance is unmeasured until the field
  set exists (`hass-plus-field-v1`).
- Commit the report and any new plan files on a new branch named `claude/<topic>` (Codex:
  `codex/<topic>`), push, open a **draft PR** (do not merge). Do not commit `ml/data/` or `ml/runs/` (git-ignored); attach the
  candidate `model/` folder to the PR description as a path the owner can copy.
- Tell the owner how to try the candidate on their phone (docs/TRAINING_PLAN.md,
  "Test the candidate on your phone"): copy `ml/runs/<plan>/model/*` to
  `web/public/models/candidate/`, serve the app over HTTPS on the LAN, open
  `?mode=evaluation`. Results there are labelled unvalidated; that is correct.
