# Strong simple baseline experiment

Owner decision, 2026-11-04: significance must compare the CNN against the strongest
simple baseline selected using development data. Existing numeric gate thresholds,
the four-stage mapping and the original fruit split remain unchanged.

## Method and credit

The foreground colour/texture method and histogram gradient boosting are independently
implemented from the ideas reviewed in the prior-art review, with method credit to
[AvocadoRipenessResearch](https://github.com/Arshyi/AvocadoRipenessResearch/tree/5e61159a1764efe6831c5e8b1d6deff19fb5bb30)
(MIT code; pinned commit `5e61159a1764efe6831c5e8b1d6deff19fb5bb30`). No implementation
or model from those projects is copied. Circular hue summaries also credit
[avocado-ripeness](https://github.com/ZOE-YO618/avocado-ripeness/tree/c80da566b0acae504623ad237bdb12d8eb3bfed3)
(MIT). The source studies' five-stage numbers are not directly comparable to this
four-stage task. Hass images retain the dataset's CC BY 4.0 attribution.

Our fixed 128-pixel canonical crop produces foreground/all-image RGB statistics,
foreground HSV and greyscale statistics, RGB histograms, chromaticity, channel ratios,
excess green, centre RGB, foreground-neighbour texture differences, and saturation-weighted
circular hue mean/cosine/sine/concentration. Statistics are mean, standard deviation,
10th/50th/90th percentiles. A fixed brightness/saturation mask has a deterministic central
fallback. This is a studio heuristic, not an avocado detector. No ID, filename, capture
day, storage group or target is an input feature.

HistGradientBoostingClassifier uses 220 iterations, learning rate 0.07, 31 leaves,
minimum leaf size 25, L2 1.0, balanced classes, seed 1234. Random image-level internal
early stopping is disabled. The colour-histogram logistic baseline retains its four
L2 options, chosen on inner development fruit. Both methods always predict a stage.
Dependency API was checked against the
[official scikit-learn documentation](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.HistGradientBoostingClassifier.html).

## Frozen development protocol

- Only the original train+val pool is eligible: 9,518 photos, 277 fruit, T10 and T20.
- Five outer folds use StratifiedGroupKFold, fruit ID as group, shuffle/seed 1234.
  A separate 15% fruit-group inner split fits calibration and chooses histogram L2.
  All three methods use the same outer and inner fruit assignments.
- Every CNN fold starts from ImageNet EfficientNet-B0, with the selected configuration.
  It trains exactly the selected epoch count (six), preserving the original 45-epoch
  cosine schedule. Evaluation uses the final fixed checkpoint, never the outer-fold
  best epoch. Temperature is fitted on inner fruit only; confidence stays 0.6.
- Retrospective limitation: this recipe was selected using the earlier development
  pool. These are diagnostic refits, not nested model-selection CV or an independent
  estimate of selection performance. Original fitted CNN weights are not reused.
- T10 and T20 holdouts keep whole fruit together. Tam is wholly in the original test
  split, so Tam development holdout is unavailable. It must not be moved into CV.
  Tam may be reported as a stratum within the separately counted final test look.
- Baseline selection uses pooled outer-fold strict macro recall; ties use the stable
  baseline name. Storage holdouts are diagnostics and do not pick a winner.
- Ordinal MAE is the absolute difference in ordered four-stage indices. Within-one
  accuracy permits distance at most one. Reports distinguish scored and covered rows;
  strict within-one counts abstentions/missing as wrong. Intervals resample fruit.

The original 12-hour GPU task budget still applies. Prior unique training totals
30,274.1 seconds. The runner counts new training and inference job elapsed time and
keeps a 540-second preflight/boundary reserve. Completed folds resume without retraining.

```powershell
. .\.git\ripecheck-host-env.ps1
Push-Location ml
uv run python -m ripecheck_ml.grouped --manifest data/external/hass-mendeley/manifest.hass-v1.csv --selected-run runs/hass-v1/search/effb0-lr3e-4-long --out runs/strong-baseline-v1 --prior-gpu-seconds 30274.1
Pop-Location
```

The development phase never predicts or scores the original test set and never adds a
test-look ledger entry. Before the separately authorized look 2 of 3, the baseline choice,
fitting recipe and selected CNN must be frozen. No test-set tuning or reuse override is
permitted. Candidate artifacts remain local; nothing enters the active-model slot.

## Final comparison and regression experiment

After development completes, fit the chosen baseline on all original train+val, with its
recipe frozen. The original selected CNN stays at its train-only fit; the baseline's
extra fitting data is a conservative advantage, documented in the report. Freeze hashes
of the CNN, baseline, manifest, selection, gate, code and prior browser evidence before
reserving look 2. Reservation happens before prediction and is resumable without adding
another look. There is no override path in this comparison command.

Both simple baselines are fitted/frozen before look 2 so all three methods can be
reported on Tam and the other test storage strata in the same predeclared batch.
The nonselected baseline is a secondary diagnostic; its test score cannot change the
development-selected comparator or any fitting recipe.

The original browser records can be reused only if the CNN/metadata, manifest and
web/contracts source trees are identical. Fresh Python predictions must still pass parity
against those records. This reuses desktop implementation evidence, not a fresh camera or
phone test. Report T10/T20/Tam test strata inside this one frozen comparison batch.

```powershell
# From ml/, after grouped development has finished:
uv run python -m ripecheck_ml.comparison freeze --out runs/strong-baseline-v1 --manifest data/external/hass-mendeley/manifest.hass-v1.csv --model runs/hass-v1/model --reference-run runs/hass-v1
uv run python -m ripecheck_ml.comparison test --out runs/strong-baseline-v1
uv run python -m ripecheck_ml.regression --manifest data/external/hass-mendeley/manifest.hass-v1.csv --out runs/strong-baseline-v1 --prior-gpu-seconds 30274.1
```

The regression experiment follows the frozen classification comparison. Its target is
calendar days to the first *observed provided stage 4*, using only pre-event photos.
Original `days_to_ready` is based on stage 3 and is not reused. Fruit never observed at
stage 4 are right-censored and excluded, as are post-event photos. This restriction can
bias MAE optimistically for the full population and must be reported with
eligible/excluded counts. Every MAE summary must state this censoring limitation.

A linear head uses frozen ImageNet EfficientNet-B0 embeddings, not the earlier
ripeness-fine-tuned weights. Five fruit-grouped folds fit input and target scaling only
on their training fruit. The zero-initialized CPU head uses 400 fixed SmoothL1/AdamW
epochs, learning rate 0.01 and weight decay 0.01; constant training channels retain zero
coefficients and predictions are clipped at zero. A fixed foreground-feature
HistGradientBoostingRegressor and training-fold median are comparison experiments. Report
MAE in days with fruit-bootstrap CIs. No original test fruit, test look, phone forecast,
eating-window claim, release or merge is involved in regression.

## Owner review: coverage diagnostics and reserved test

The review requested two post-hoc comparisons from saved look-2 predictions: full
argmax macro recall, and selective macro recall with both methods retaining exactly
the CNN's covered count. HGB selection ranks its own maximum probability, breaking
ties by sample ID; no labels enter the coverage match. Each method's selective score
uses its own retained rows. A separate common-covered comparison uses identical rows.
All intervals pair full-cohort fruit resamples with fixed empirical masks (1,000 draws,
seed 0); they condition on these predictions, not on refitting or threshold selection.

`python -m ripecheck_ml.coverage --run-dir runs/strong-baseline-v1 --out runs/strong-baseline-v1/review-diagnostics.json`
verifies the frozen manifest and saved prediction hashes, reads no images and performs
no inference, fitting or ledger write. This is exploratory reanalysis after test
inspection. It changes neither the approved strict significance metric nor gate result.

The remaining studio look is reserved; the next new test evaluation is the phone field
set when available. Validation-only robustness sweeps and an embedding/foreground
hybrid are next experiments, not completed evidence. See `docs/TRAINING_PLAN.md`.
