# Frozen robustness and hybrid protocol: robustness-v1

Frozen before experiment execution, 2026-11-04, on main `344bf5b`. The protocol commit
hash and implementation/artifact hashes will be recorded with the run. Changes needed
to repair implementation failures must be documented; severities, selection criteria
and decision rules must not change after seeing results.

## Scope and isolation

Use only the original 9,518 train+val images / 277 fruit. Reuse the exact five outer
fruit folds and fit/inner/evaluation fruit lists from `strong-baseline-v1/cv-{1..5}`.
Verify sample IDs and split disjointness. Never decode, predict or score original test
images; never call the test evaluator or change its ledger. Tam is test-only and is
absent here. Two studio test looks remain used; the last studio look stays reserved.
The next new test evaluation is the phone field set when available.

This is retrospective development analysis: the CNN recipe was selected using this
development pool. Outer folds protect against training on evaluated fruit but do not
undo recipe-selection bias. Synthetic perturbations are not phone evidence.

## Image transforms (fixed, full resolution)

Decode EXIF/ICC into uint8 sRGB, perturb the **entire original-resolution image**, then
use the original crop coordinates and canonical preprocessing. No transformed image
is written to the repository. Each single-family condition starts from the clean
decoded image. Severity zero is an exact byte identity for every transform.

| Family | Nonzero levels | Definition |
| --- | --- | --- |
| White balance | -1500, -1000, -500, +500, +1000, +1500 K | Nominal daylight 6500 K shifted to 5000–8000 K using CIE D-series xy locus and linear Bradford adaptation in XYZ, then back to sRGB with gamut clipping. Negative means warmer. |
| Exposure | -1, -0.5, +0.5, +1 EV | Linearize sRGB, multiply by `2**EV`, clip to [0,1], encode sRGB and round to uint8. |
| Gaussian blur | sigma 1, 2, 4 pixels | Pillow GaussianBlur on full-resolution RGB; sigma is in original pixels. |
| Motion blur | length 5, 11 pixels | Uniform horizontal line kernel, reflected boundary, RGB channels separately. Odd kernel length, no rotation or random orientation. |
| JPEG | quality 90, 60, 30 | In-memory Pillow JPEG encode/decode, RGB, 4:2:0 subsampling, optimize/progressive disabled. Quality 0 is the identity sentinel, not an actual JPEG quality. |
| Mixed | one condition | Warm -1500 K, then -0.5 EV, then JPEG 60. This is an illustrative mixed cast, not a calibrated store simulation. |

Together with clean, this gives **20 fixed conditions**. All transforms are deterministic;
seed 1234 governs model fitting/inner selection, seed 0 governs bootstrap draws.
White-balance math: inverse sRGB transfer, RGB→XYZ, Bradford cone matrix
`B=[[.8951,.2664,-.1614],[-.7502,1.7135,.0367],[.0389,-.0685,1.0296]]`,
`XYZ'=B^-1 diag((B W_target)/(B W_source)) B XYZ`, XYZ→linear RGB, clipping and sRGB
encoding. Use the same nominal 6500 K daylight-locus formula for the source and targets.
For T≤7000 K, x=`-4.6070e9/T³+2.9678e6/T²+99.11/T+.244063`; above 7000 K,
x=`-2.0064e9/T³+1.9018e6/T²+247.48/T+.237040`; y=`-3x²+2.87x-.275`, Y=1.

References: [W3C sRGB specification](https://www.w3.org/Graphics/Color/srgb),
[W3C CSS Color 4](https://www.w3.org/TR/css-color/), and the CIE D-series daylight
locus implemented/documented by [Colour](https://colour.readthedocs.io/en/develop/generated/colour.temperature.CCT_to_xy_CIE_D.html).
This approximates a residual chromatic cast in an already-rendered sRGB image. It is
not spectral relighting, calibrated camera white balance, RAW sensor simulation, a
change of illuminant with known reflectance, or a model of LED spectra, mixed light,
auto-exposure, noise, shadows or phone computational photography. Kelvin labels are
approximate equivalents. Blur in source pixels depends on source resolution; JPEG
recompresses images already compressed in the dataset.

## Fixed models and hybrid fitting

- CNN: reuse each fold's final `last.pt`, fixed six-epoch ImageNet EfficientNet-B0
  refit with original 45-epoch schedule, lr .0003, seed 1234, and that fold's saved
  inner-fruit temperature. No CNN weights are retrained. Use float32 CUDA inference,
  eval mode, no random augmentation; 224-pixel canonical input. Validate clean
  predictions against the saved fold probabilities before interpreting perturbations.
- Colour LR: recreate the original fold fit on the exact fit fruit only; its saved
  inner-selected L2 is fixed. Same 33 features, training-only normalization, balanced
  800-step full-batch optimizer as the original. Inner fruit are not refit into it.
- Foreground HGB: recreate the original fold fit on the exact fit fruit only; same
  89 features, 128-pixel crop and fixed 220-iteration/.07/31-leaf/L2=1 balanced HGB,
  seed 1234, early stopping disabled. No perturbed labels select anything.
- Hybrid: concatenate that fold CNN's 1280-dimensional penultimate pooled embedding
  (before dropout/classifier) and 89 foreground features. Fit balanced multinomial
  logistic regression using the existing optimizer, training-only standardization,
  L2 in `{.0001,.001,.01,.1}`. Choose L2 by **clean inner-fruit macro F1 only**, ties
  prefer smaller L2, then freeze. Use the same fit/inner fruit as all other methods;
  do not refit on outer evaluation fruit or select on perturbed labels. The CNN
  extractor already trained on fit fruit and never saw inner/outer fruit gradients.

Features retain method credit to AvocadoRipenessResearch (MIT) and circular-hue credit
to avocado-ripeness (MIT), as in `STRONG_BASELINE_EVALUATION.md`. Images retain Xavier,
Rodrigues and Silva (2024), Mendeley Hass V1, CC BY 4.0 attribution; transformations
and derived features are modifications. Artifacts and prediction arrays stay local.

## Metrics and inference

Pool outer-fold predictions with each photo evaluated exactly once per condition.
Report for every method/condition: all-scored argmax macro recall, ordinal MAE on
ordered four-stage indices, natural coverage (CNN max calibrated probability≥.6;
baselines/hybrid always answer), and selective macro recall at matched coverage.
The matched count is the **pooled clean OOF CNN covered count**, fixed across methods
and severities. Each condition/method retains that many highest own-max-probability
rows, ties by sample ID; this is a diagnostic rank match, not a deployable threshold.
Also report achieved matched coverage. Selective macro recall uses each method's own
covered rows, so selected cohorts differ. No original test coverage is used.

For all metrics, provide fruit-bootstrap percentile CI95 and paired Δ vs the same
method's clean condition, with CI95. Use 1,000 draws of the same 277-fruit cohort,
seed 0, all photos of a selected fruit together, same draws across conditions/methods.
Keep empirical rank masks fixed in resamples; do not refit models. Classes absent in a
resample are omitted from macro averaging. These are conditional, exploratory intervals,
without multiplicity correction or population/phone guarantees. Coverage deltas may
be exactly zero by construction. Preserve full precision in JSON and report tables.

Report raw and effective foreground-mask fraction per image (mean, median, q10/q90,
fruit-bootstrap mean CI), fraction using central fallback, and fraction of crop pixels
whose raw mask membership changes from clean. Compute at the same 128-pixel canonical
feature crop; raw mask is `V<.95 & (S>.08 | V<.70)`, fallback when raw fraction<.01.
These reveal instability, not segmentation accuracy: no mask ground truth exists.

## Decision rule and outputs

Primary robustness loss is clean minus perturbed **all-scored macro recall**. For each
family, average this loss equally over its nonzero severity levels; report each
method's family loss and paired fruit CI, plus each severity's absolute recall and
ordinal MAE. Do not average the mixed condition into another family or overweight WB
because it has more levels. The smallest family-average loss is the descriptive
winner. Claim less degradation than a competitor only when the paired CI of its loss
minus that competitor's loss is entirely below zero; otherwise say unresolved.
Also show absolute perturbed performance: a weak model can degrade less from a low
clean score. Matched recall is a secondary comparison, not the selection/gate metric.

Call the hybrid promising only if clean recall is no more than .01 below the better
CNN/HGB clean score, and it reduces family-average recall loss by at least .02 versus
**both** CNN and HGB in at least one family, with paired loss-difference CI below zero.
Report all families regardless of outcome. No model will be released or gated here.

Produce `docs/reports/<date>-robustness-v1.md`, full-precision JSON, and PNG degradation
curves (aggregate metrics only, no source images). State which method degrades least
under each family and what remains unverified for the phone app.

## Budget, resources and optional work

Carry forward conservative cumulative task usage **9.911368705861126 GPU-hours** of
the unchanged 12-hour cap (including the earlier 540-second reserve). The remaining
allowance is **7519.072658899946 seconds**. Charge all new CUDA inference job elapsed
time, including loader time and failed/repeated CUDA jobs; record CPU-only head fits
separately. Persist a resumable accounting record before each CUDA job; interrupted
jobs conservatively charge their reserved time. Bound batches at 48, loaders at two
workers; monitor RAM, GPU and C:/D: reserves. Keep all cache/temp/runs on D: and pause
new large writes if either drive would drop below 15 GiB. Do not kill unrelated work.

Skip optional CNN augmentation retraining: remaining compute is reserved for the
requested OOF robustness/hybrid comparison, not another selection cycle. If budget
prevents completion, report missing conditions rather than silently shrinking the
cohort, changing folds or using test images. Run ruff and pytest, including deterministic,
shape/dtype-preserving and exact zero-severity identity tests before the real sweep.
Open a draft PR on `codex/robustness-and-hybrid`; never release, deploy or merge.

## Execution repair before perturbation results

The initial clean-only reproduction guard stopped the run: colour LR and foreground
HGB reproduced exactly, but CNN probabilities differed by up to 0.004194855690002441.
The original fold runner inherited `seed_everything(1234, deterministic=False)` and
cuDNN benchmarking from training. The new inference process initially used defaults.
Restore those original execution settings and verify clean reproduction before any
perturbed evaluation. Archive the initial clean cache/provenance and charge its CUDA
elapsed time; do not reuse that cache. No severities, models, selection metrics or
decision rules changed, and no perturbed labels/results were inspected for this repair.

Restoring benchmarking alone did not reproduce historical probabilities exactly
(first 48 photos: max difference 0.0017936229705810547). Independent CPU checks found
byte-identical canonical tensors and exactly equal original-forward vs extracted-
embedding outputs, while CPU float32 vs historical CUDA differed by 0.001272439956665039
on the first eight photos. Historical cuDNN algorithm/TF32 choices were not saved.
Therefore standardize **all new clean and perturbed inference** to seeded deterministic
float32, TF32 disabled, cuDNN benchmarking disabled. This is an execution repair, not
checkpoint/model/label selection. Fresh clean controls define every degradation delta.

The new embedding path must exactly match the original model forward on each fold's
first clean batch. Separately audit historical readback with max probability difference
≤.01 and argmax agreement≥.99, while baseline fits must still match within 1e-5.
Report all observed differences; do not call these CNN outputs bit-for-bit historical
reproductions. These implementation-readback bounds do not replace or change any
release gate or scientific decision rule. They were recorded before perturbed results.
An auxiliary Windows stdin diagnostic could not spawn data-loader workers and was
stopped; its entire 600-second reservation remains charged, as specified above.

## Resource scheduling repair (timing evidence only)

The first two white-balance CUDA jobs took 245.90656339999987 and 268.2211716999882
seconds, predominantly waiting for full-resolution CPU colour transforms/features.
Pause at the completed job boundary; retain the saved clean/first-WB predictions and
charge the second job even though its result was not saved. No robustness scores or
perturbed labels were inspected to make this scheduling decision.

Prepare the **same float32 canonical tensors and features on CPU first**, using two
workers, into a single reusable D:-local `.npy` scratch file (at most about 5.8 GB for
the full development pool). Then allocate the CUDA model and infer those tensors in
batches of 48 with direct pinned-memory copies, without extra loader workers. Charge
every complete CUDA job interval including model setup, cached-tensor reads and
copies. Report CPU preparation and head-fitting time separately. All earlier charges,
including failed/interrupted/unused jobs, remain in the cumulative account.

Cache image-independent colour math without quantizing it: exposure has only 256
possible uint8 channel inputs; white-balance has 2^24 possible uint8 RGB inputs. Build
each WB lookup on CPU in bounded chunks with the original float64 formula and exact
uint8 rounding, checking **every RGB triplet** against the direct transform at a
second row width. Tests also compare lookup/direct full images and downstream tensors
byte for byte. Lookups are not fitted or selected from data; six ~50 MB files stay
local/ignored. This changes neither colour values nor canonical preprocessing.

Verify saved resume artifact hashes, manifest, checkpoint hashes and original ledger
hash before reuse; preserve the earlier source provenance alongside the new one.
No fold, model, label, severity, selection criterion, metric or decision rule changes.

Mask-statistics precision correction: auxiliary HSV initially ran on float32 crop
values, whereas `foreground_features` casts to float64 before comparing thresholds.
At values such as float32(.95), this can change raw-mask membership. Use the exact
float64 feature-mask math for diagnostics; repair only the stored mask-statistics
arrays of completed conditions on CPU, preserving classification probabilities byte
for byte. Add a threshold-boundary regression test. This fixes diagnostic metadata,
not a model, feature vector, score, severity or selection rule.

Measured worker scaling: after staging, two CPU workers leave about 10 GiB available
RAM on the 32 GiB host. Each worker's working set is about 0.7 GiB. Use at most four
CPU workers for outer-fold batches below 3,000 photos, and retain two for the large
9,518-photo clean embedding pass to bound RAM/file-cache pressure. Preserve batch size
48 and ordered deterministic sampling. Verify the four-worker staged output against
the earlier direct output before proceeding. This timing/memory-driven scheduling
change does not use class scores or perturbed labels for selection.
