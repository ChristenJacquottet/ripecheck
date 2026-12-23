# Frozen augmentation-matched baseline protocol: augmented-baselines-v1

Freeze and commit this document separately, after pulling main with PRs #10 and #11
merged, before any fitting, feature extraction, diagnostic analysis or study execution.
The protocol/source commits and input hashes will be recorded with the run.

## Question and limits

Does the CNN's lighting advantage over clean-trained colour/foreground baselines
persist when those baselines receive the CNN's training augmentation distribution?
This tests an augmentation confound. It cannot isolate architecture causally: CNN
ImageNet pretraining, representation, optimization, stochastic exposure frequency and
finite augmentation sampling remain different. Synthetic changes are not phone evidence.
Do not train a new CNN, change the augmentation recipe, tune on perturbations or spend
any test look. No release, active-model write, deployment or merge.

## Data, folds and controls

Use only the original 9,518 train+val photos / 277 fruit, same manifest and stage map.
Reuse exactly the five original strong-baseline-v1 outer folds and their saved fit,
inner/calibration and evaluation fruit lists, as in robustness-v1. No original test
image may be decoded, predicted or scored; no test prediction file may be read.
Hash the original test ledger before/after; it must remain at 2 of 3 looks. Tam stays
excluded. Verify original manifest, fold metadata and saved robustness prediction hashes.

Reuse robustness-v1's saved CNN predictions without new inference. Retain its clean-
trained colour LR, foreground HGB and hybrid predictions as historical development
controls; do not refit/reselect the hybrid. Fit two new models per fold: augmented
colour LR and augmented foreground HGB. Report all six methods, clearly distinguishing
clean-trained controls from augmented fits. All methods use the same outer photos.

## Fixed augmentation fitting

**K = 8 augmented copies per original fit photo, no extra clean copies.** Use the
existing `train.Augmenter`, unmodified, with exact hass-v1 defaults inherited by the
selected CNN: ColorJitter brightness/contrast .2, saturation .1, hue .02; white_balance
.12; blur_p .25; jpeg_p .4; noise_p .25; bg_replace_p .6; rotation_deg 15. Match the
training input path too: `ImageCache(size=256, context=1.15)`, then `Augmenter`, then
`train._jitter_crop` with crop_jitter .12 and crop_scale .15, then canonical feature
preprocessing (64 pixels colour, 128 pixels foreground). Augmentation therefore acts
on the same cached crop-context scale as CNN training, not on full-resolution pixels.
Evaluation perturbations below still act on the full-resolution image first.

Copy seeds are the first eight SHA-256 digest bytes, little-endian, masked to 63 bits,
of UTF-8 `augmented-baselines-v1|1234|<sample_id>|<copy_index>` (index 0 through 7).
Seed the CPU Torch generator for torchvision colour/rotation; give the same seed to
NumPy's `default_rng` and Python `random.Random` for the other augmentation and crop
operations. Restore CPU Torch RNG state around each copy. No CUDA RNG/device is used.
Seeds do not depend on scheduling, labels, fold or other samples. The same photo/copy
can share deterministic image-only features across folds, but only each fold's fit
fruit enter model fitting/normalization. Inner and outer fruit never enter that fit.
No augmented sample is treated as an independent fruit in evaluation/bootstrap.

Use exactly the original 33 colour and 89 foreground features. Colour LR uses each
fold's previously saved clean-inner-selected L2, unchanged, class-balanced 800-step
full-batch softmax gradient descent, learning rate .5, and augmented-fit-only mean/std
normalization (`std + 1e-6`). Do not reselect L2 on augmented or perturbed data.
Foreground HGB remains max_iter 220, learning_rate .07, max_leaf_nodes 31,
min_samples_leaf 25, l2_regularization 1, class_weight balanced, early_stopping false,
random_state 1234. Eight copies give each source photo equal replication; class
balancing remains the original estimator rule. No hyperparameter search or K retry.

## Evaluation and inference

Use exactly robustness-v1's 20 fixed conditions: clean; WB -1500/-1000/-500/+500/
+1000/+1500 K; exposure -1/-.5/+.5/+1 EV; Gaussian sigma 1/2/4 source pixels; horizontal
motion length 5/11; JPEG 90/60/30; mixed warm -1500 K then -.5 EV then JPEG 60.
Reuse `perturb.CONDITIONS` and the unchanged transforms/physical limits in
[ROBUSTNESS_EVALUATION.md](ROBUSTNESS_EVALUATION.md). Decode full-resolution sRGB,
apply the condition, then use the original crop and canonical 64/128 feature path.
Exact RGB lookups may be reused, with their hashes, without fitting them to data.
The test split is structurally rejected before any image resolution/loading.

Pool predictions with each development photo scored once out of fold per condition.
Report all-scored macro recall, coverage-matched selective macro recall, ordinal MAE,
natural coverage and matched coverage, with each condition minus clean delta. New
baselines always answer; CNN natural coverage retains its fixed calibrated .6 rule.
Match exactly robustness-v1's clean OOF CNN count **7,911/9,518** in every method and
condition, ranked by own max probability with sample-ID tie breaks. Selected cohorts
differ; this rank diagnostic is not a deployed confidence threshold.

Use the identical paired fruit bootstrap: 1,000 draws, NumPy seed 0, full 277-fruit
cohort, all photos of drawn fruit together, same draws across methods/conditions.
Keep empirical selection masks fixed, do not refit, omit absent classes from macro
averaging. Emit point values, percentile CI95 and paired clean deltas without rounding
in report tables and JSON. Intervals condition on fitted models and this retrospective
development pool, with no multiplicity correction or phone-population guarantee.

## Frozen decision rule

Same primary rule as robustness-v1: loss = clean minus perturbed all-scored macro
recall; average equally over nonzero severities within each family. Keep mixed separate.
Smallest observed family-average loss is only the descriptive winner. Claim less
degradation than CNN or another method only if the paired CI of loss difference is
entirely below zero; otherwise report unresolved. Report every family and absolute
perturbed scores as well, since weak clean performance can produce a small loss.
Report paired loss differences augmented-minus-CNN and augmented-minus-own-clean-
trained control with CI95. Matched recall/ordinal error are secondary, not new gates.
Do not reinterpret a failure to reject a difference as equivalence or architecture proof.

## Masks and non-monotonic curves

The fixed mask itself cannot learn from augmentation: `V<.95 & (S>.08 | V<.70)`,
central fallback below 1% raw foreground, exact float64 math at the 128-pixel crop.
Report raw/effective fraction, fallback and clean-membership change for every condition:
fruit-bootstrap mean CI95, median and q10/q90. Verify these evaluation statistics match
robustness-v1 independently of new training; also report their distribution across
the augmented training copies, and how prediction robustness changes despite the
same evaluation-mask failure. Do not call augmentation a repaired segmentation mask.

Predeclare four diagnostic transitions, over all development images: clean -> WB+500,
WB+500 -> WB+1500, clean -> EV+.5, EV+.5 -> EV+1. Compute per-image transition counts
between the eight Boolean states (V<.95, S>.08, V<.70), foreground entry/exit fractions,
and which V/S comparisons flip, with paired fruit CI95 for average fractions. Draw
aggregate aligned-crop pixel-frequency heatmaps of foreground entry/exit and threshold
crossings, plus V/S density plots with all three boundaries. These are aggregate
diagrams, not source-photo uploads or segmentation ground truth. Include deterministic
first row-major crossing-pixel numeric examples (sample ID, coordinates, RGB/V/S before
and after) without selecting by label or prediction outcome.

For colour LR, explicitly state that there is **no foreground threshold mask**. At its
64-pixel crop, quantify saturation (6 bins), value (9 bins) and weighted-hue histogram
changes across EV+.5 -> EV+1. Recreate only its original clean-fit LR coefficients
on the exact fit fruit and fixed L2; require original predictions to agree within 1e-5.
Decompose the linear-logit change into hue-histogram, saturation-histogram,
value-histogram and RGB-moment contributions, including true-versus-originally-predicted
wrong-class margins for photos whose original prediction changes from wrong to correct.
This is an explanatory decomposition of fixed old models, not refitting on perturbations
or using it to select augmented models. Mask/feature drift can support a mechanism;
correlation alone must not be presented as a complete causal attribution of HGB/hybrid.

## Execution, resources and deliverables

CPU-only; set process-local `CUDA_VISIBLE_DEVICES` empty and do not allocate CUDA tensors
or invoke CNN inference. Cumulative GPU usage remains **10.429770610916657 / 12 h**.
Use at most four CPU feature workers, initially two until measured RAM supports four;
bound estimator/BLAS threads at four. Record actual phase/job elapsed time, CPU resource
samples and disk/RAM headroom; retain failed/partial job records on resume. Keep all
caches/temp/data/runs on D: and stop new large writes if C: or D: falls below 15 GiB.
Never kill unrelated processes or clean unrelated data. Cache only deterministic image-
derived features; resume requires unchanged source/protocol/manifest/folds/input hashes.

Add tests for exact config/seeds and reproducible copies across scheduling, CPU-only
execution, no input mutation, original fold/test exclusion, train-only normalization,
mask state/threshold transitions and correct colour-feature logit decomposition. Run
ruff lint/format and pytest before the study; rerun appropriate checks after fixes.

Write `docs/reports/<date>-augmented-baselines-v1.md`, full-precision JSON and PNG
degradation/diagnostic plots; update Study 3/open caveats/future test 1 in RESEARCH.md
and include the two augmented baselines in its headline figure using
`scripts/research_figures.py`. Explain what augmentation controls and what remains
confounded. Preserve method credit to AvocadoRipenessResearch and avocado-ripeness
(MIT); data credit Xavier, Rodrigues and Silva (2024), Mendeley Hass V1, CC BY 4.0.
List augmentation, crops, features and perturbations as modifications. Keep photographs,
weights, per-photo predictions and caches local/ignored. Commit only source/docs/tests
and aggregate report artifacts. Open a draft PR on `codex/augmented-baselines`, no AI
attribution, never merge or release, zero new test looks.
