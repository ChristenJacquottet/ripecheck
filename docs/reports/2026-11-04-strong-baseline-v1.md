# Strongest simple baseline: grouped development and look-2 comparison

Completed 2026-11-04T17:19:45.086483+00:00. **CNN release gate: FAIL.** The strongest simple baseline selected on development data was **`baseline-foreground-hgb`**.
The original selected CNN remained frozen. This follow-up consumed **one additional test look: 2 of 3 total**, no override. Regression consumed zero test looks.

**Review correction:** the CNN does not pass the approved strict significance gate,
which penalizes its abstentions against an always-answering baseline. This does not
establish worse classification quality. From saved look-2 predictions, all-scored CNN
macro recall is `0.75434874302095` versus HGB `0.7368347575696966`; paired delta
`0.017513985451253378`, CI95 `[0.0015323593616010463, 0.034113296715467534]`.
The requested coverage-matched comparisons below are exploratory after test inspection;
they do not replace the predeclared gate or establish phone performance.

Delta strict macro recall versus the selected baseline: `-0.034308728575481506`, fruit-paired CI95 `[-0.05035631064251207, -0.017866818501542703]`, one-sided p `1.0`, `1000` resamples.
Conservative total GPU accounting, including prior unique jobs and the preflight/boundary reserve: **`9.911368705861126` hours of the unchanged 12-hour task cap**.

The comparison definition changed by owner decision after look 1; this is a second analytical look at the same frozen test set, not a new independent test set. No model was released or merged.

## Method, credit and data

See the [predeclared protocol](../STRONG_BASELINE_EVALUATION.md) and [initial GPU report](2026-11-04-hass-v1.md). Main was pulled at the start and was unchanged at `d45eb27`. This follow-up builds on the earlier local GPU branch.

The 89 foreground RGB/HSV, chromaticity, centre and texture features plus HistGradientBoosting were independently re-implemented. Method credit: [AvocadoRipenessResearch](https://github.com/Arshyi/AvocadoRipenessResearch/tree/5e61159a1764efe6831c5e8b1d6deff19fb5bb30), MIT code. Circular hue summaries also credit [avocado-ripeness](https://github.com/ZOE-YO618/avocado-ripeness/tree/c80da566b0acae504623ad237bdb12d8eb3bfed3), MIT. No source, weights or feature table from those projects was copied. CNN initialization used torchvision ImageNet weights. Published five-stage scores are not comparable four-stage results.

Images: Xavier, Rodrigues and Silva (2024), *'Hass' Avocado Ripening Photographic Dataset*, [Mendeley Data V1](https://data.mendeley.com/datasets/3xd9n945v8/1), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modifications: canonical crops/resizing and CNN training augmentation; observed stage-4 time targets derived for regression. [Data card](2026-11-04-hass-v1-data-card.md).

Original manifest SHA-256: `b8e801cda68bb98fbd21d2fd891e524562a870e4d0bcd6561566e70ed5e16b04`. Mapping remains 1=firm, 2=breaking, 3+4=ready, 5=overripe. Numeric gate thresholds are unchanged; the strongest-baseline selection requirement is new.

## Development-only grouped comparison

Original train+val only: 9,518 photos, 277 fruit. Five outer fruit-grouped folds share assignments across all three methods. A 15% inner fruit split supplies histogram L2 selection and CNN temperature. All original test fruit are excluded. Each CNN starts from ImageNet, trains exactly six epochs with the original 45-epoch LR schedule, and uses the final fixed checkpoint. Outer labels do not choose a checkpoint or temperature.

These are retrospective diagnostic refits: the recipe/epoch had already been selected using the development pool. They are not nested model-selection CV or an independent final performance estimate. Intervals resample fruit conditional on the fitted out-of-fold predictions; they do not refit models in each bootstrap. Seeds were fixed; CNN cuDNN autotuning remained enabled as in the selected recipe, so exact floating-point results need not repeat.

| Method | Pooled strict macro recall (CI95) | Ordinal MAE (CI95) | Within one stage (CI95) | Coverage |
| --- | --- | --- | --- | --- |
| baseline-color | `0.7600754028895305` (CI95 `[0.746400462408091, 0.7744242748557687]`) | `0.26329060727043496` (CI95 `[0.2470601573227016, 0.27893247741622396]`) | `0.9973733977726413` (CI95 `[0.9949960904591068, 0.9989269488194059]`) | `1.0` |
| baseline-foreground-hgb | `0.7836143647006198` (CI95 `[0.7705544427663897, 0.7964489393450073]`) | `0.19436856482454298` (CI95 `[0.182342990468029, 0.20644917481801434]`) | `0.9986341668417735` (CI95 `[0.9977541344506484, 0.9993675022554942]`) | `1.0` |
| cnn | `0.6703755761313657` (CI95 `[0.6571536015030122, 0.6832040930728502]`) | `0.2600336205085102` (CI95 `[0.2469272754155432, 0.2735281979421105]`) | `0.9989493591090566` (CI95 `[0.9976405726434744, 0.9997977130745558]`) | `0.8309518806471948` |

Ordinal CV values use all scored argmax predictions, including uncertain CNN predictions. Strict metrics count uncertain as wrong. Baselines never abstain. Distances use the ordered four-stage indices, not the original five-stage indices.

### Storage-condition development holdouts

**Tam development holdout was unavailable:** all 2,924 Tam photos are in the frozen test split. They were not moved into development. T10/T20 holdouts below use only their original development fruit; entire fruit are excluded from training/calibration.

| Held storage | Method | Strict macro recall (CI95) | Ordinal MAE (CI95) | Within one stage (CI95) |
| --- | --- | --- | --- | --- |
| T10 | baseline-color | `0.6715501754037653` (CI95 `[0.6530587052181884, 0.690172532345891]`) | `0.35857716580608145` (CI95 `[0.3406701767611329, 0.3781576517474566]`) | `0.995697074010327` (CI95 `[0.9921288940202466, 0.9989590923840892]`) |
| T10 | baseline-foreground-hgb | `0.7027440824490878` (CI95 `[0.6852187200129801, 0.7198483402721881]`) | `0.32415375788869766` (CI95 `[0.3066429080048688, 0.34201251204780364]`) | `0.9938324727481354` (CI95 `[0.9900845128490421, 0.9976657449158384]`) |
| T10 | cnn | `0.5610459585404521` (CI95 `[0.5455964360637827, 0.5770032890424653]`) | `0.34710269650028686` (CI95 `[0.3275983568795732, 0.3680646615747023]`) | `0.9995697074010327` (CI95 `[0.9989602496049272, 1.0]`) |
| T20 | baseline-color | `0.639475702697939` (CI95 `[0.6230172166879338, 0.6561912401190322]`) | `0.38413197172034563` (CI95 `[0.3598332330883597, 0.4058636345560885]`) | `0.9677926158680282` (CI95 `[0.9598925747968882, 0.9755044655772587]`) |
| T20 | baseline-foreground-hgb | `0.6393189641073442` (CI95 `[0.6221008980931698, 0.6569498925546015]`) | `0.319324430479183` (CI95 `[0.2979723034437947, 0.34103974897770517]`) | `0.9913589945011784` (CI95 `[0.9871891921484313, 0.9953199950427923]`) |
| T20 | cnn | `0.5777414715325137` (CI95 `[0.5595770448027931, 0.5947047767910092]`) | `0.3271798900235664` (CI95 `[0.30563831624249505, 0.3477581087380716]`) | `0.997643362136685` (CI95 `[0.9951276163847579, 0.9995981189710611]`) |

Selection was frozen from pooled five-fold strict macro recall: `{'baseline-color': 0.7600754028895305, 'baseline-foreground-hgb': 0.7836143647006198}`. Storage holdouts were diagnostic and did not select the winner. [Full development snapshot](2026-11-04-strong-baseline-v1-development.json).

## Frozen classification test comparison

Both simple baselines were refit on all original train+val: `9518` photos / `277` fruit. The CNN stayed at its original train-only fit. This gives the baseline a conservative extra-data advantage; no fitting used original test data.

CNN artifact: `ml/runs/hass-v1/model`, SHA-256 `dc10c00dc987bdb1c1f1e8360567b3aa859921f741e5e62119f172ba5fe363bb`. Baseline artifact: `ml/runs/strong-baseline-v1/frozen-foreground.joblib`, SHA-256 `b8c5529e3de3b2c4cceb60c40c67d9561ae431c350cfd3c51dc922793af156aa`. [Frozen selection and provenance](2026-11-04-strong-baseline-v1-freeze.json). All weights remain local.

Reused look-1 browser records: identical CNN/metadata, manifest and web/contracts trees; parity checked against fresh look-2 Python predictions. No new browser capture was run.

The gate requires a valid, manifest-bound development selection record for both simple baselines. Passing a weaker comparator or omitting that record fails the gate. The comparison reserved look 2 before prediction; retries preserve the frozen reservation.

| Method | Strict accuracy (CI95) | Strict macro recall (CI95) | Coverage |
| --- | --- | --- | --- |
| CNN | `0.7072419106317411` (CI95 `[0.6913414770170608, 0.7230430856534178]`) | `0.7025260289942151` (CI95 `[0.6873878898361198, 0.7171476250673448]`) | `0.9062018489984591` |
| baseline-color | `0.713020030816641` (CI95 `[0.6945178719864041, 0.732018530234656]`) | `0.7184949717966159` (CI95 `[0.7032408216915923, 0.7352117664572387]`) | `1.0` |
| baseline-foreground-hgb | `0.7577041602465331` (CI95 `[0.7364276865638407, 0.7762798620357853]`) | `0.7368347575696966` (CI95 `[0.7185074273636057, 0.7541854215636222]`) | `1.0` |

| Method | Scope | Ordinal MAE (CI95) | Within one stage (CI95) |
| --- | --- | --- | --- |
| CNN | all_scored | `0.24114021571648692` (CI95 `[0.2268459488213046, 0.25699550492565065]`) | `1.0` (CI95 `[1.0, 1.0]`) |
| CNN | covered | `0.2195536663124336` (CI95 `[0.20492747399477731, 0.23495064741985852]`) | `1.0` (CI95 `[1.0, 1.0]`) |
| baseline-color | all_scored | `0.28929121725731893` (CI95 `[0.26982035886228234, 0.30814183023806413]`) | `0.9978813559322034` (CI95 `[0.9961789963583363, 0.9992412890392662]`) |
| baseline-color | covered | `0.28929121725731893` (CI95 `[0.26982035886228234, 0.30814183023806413]`) | `0.9978813559322034` (CI95 `[0.9961789963583363, 0.9992412890392662]`) |
| baseline-foreground-hgb | all_scored | `0.24364406779661016` (CI95 `[0.22483040437792143, 0.2649708975823339]`) | `0.9986517719568567` (CI95 `[0.9975931886390327, 0.9995945096024378]`) |
| baseline-foreground-hgb | covered | `0.24364406779661016` (CI95 `[0.22483040437792143, 0.2649708975823339]`) | `0.9986517719568567` (CI95 `[0.9975931886390327, 0.9995945096024378]`) |

CNN strict within-one-stage accuracy: `0.9062018489984591` (CI95 `[0.898061967588702, 0.9143426213570535]`). Covered/scored MAE does not penalize missing scores; strict accuracy/recall and strict within-one count abstentions/missing as wrong. The strict comparison includes the CNN's abstentions, while baselines never abstain; all-scored ordinal values retain uncertain argmaxes and answer a different question.

Selected baseline strict macro recall: `0.7368347575696966`. Paired delta `-0.034308728575481506`, CI95 `[-0.05035631064251207, -0.017866818501542703]`, p `1.0`. The significance criterion requires a lower CI bound above zero.

### Coverage-matched review diagnostics

The owner requested these comparisons after inspecting the test results. They use only
the saved look-2 prediction files, verified against their recorded SHA-256 hashes and
frozen manifest. No images were read, no model was fitted or run, no threshold was
changed in the candidate, and no ledger entry was added. The test count remains 2 of 3;
the remaining studio look is reserved and the next new test evaluation is the phone
field set when available. Original gate results remain verbatim below.

| Recall comparison | CNN (CI95) | foreground-HGB (CI95) | Paired delta CNN minus HGB (CI95) |
| --- | --- | --- | --- |
| All 5,192 scored argmaxes, no abstention | `0.75434874302095` (`[0.7386210774624061, 0.7686367115732515]`) | `0.7368347575696966` (`[0.7185074273636057, 0.7541854215636222]`) | `0.017513985451253378` (`[0.0015323593616010463, 0.034113296715467534]`) |
| Selective, each method's own 4,705 covered rows | `0.7721937735218294` (`[0.7552118279800127, 0.7874107235643428]`) | `0.7533842716766843` (`[0.734694143197266, 0.771205468277941]`) | `0.01880950184514507` (`[0.002951788128487559, 0.036410864268429544]`) |
| Selective, same 4,278 common-covered rows | `0.7726592366347431` (`[0.7535912410259042, 0.7902308599485418]`) | `0.7591740907812617` (`[0.7400425759360725, 0.7765939039261672]`) | `0.013485145853481373` (`[-0.0028448500884140746, 0.03142909665289074]`) |

Both methods retain exactly `4705/5192`, coverage `0.9062018489984591`, for the second
comparison. HGB retains its highest maximum probabilities, ties broken by sample ID;
the lowest retained confidence is `0.6579589511565833`. No labels enter that ranking.
Selective macro recall divides each class's correct covered predictions by that class's
covered count, rather than penalizing abstentions. Each method selects different rows;
their intersection has 4,278 photos. Matching coverage does not remove the baseline's
extra train+val fitting-data advantage.

All intervals use 1,000 paired resamples of the full 201-fruit cohort, seed 0. Empirical
coverage masks remain fixed in resamples. One-sided bootstrap p values for CNN minus
HGB at or below zero are respectively `0.016983016983016984`, `0.012987012987012988`,
and `0.06293706293706294`. These are post-hoc, unadjusted diagnostic intervals, not a
new confirmatory test or a deployable HGB confidence threshold.

The CNN has a modest exploratory macro-recall advantage at full or matched coverage;
the same-row intersection CI includes zero. All-scored ordinal MAE remains similar
(`0.24114021571648692` CNN versus `0.24364406779661016` HGB), as does argmax accuracy
(`0.7588597842835131` versus `0.7577041602465331`). The significantly negative strict
delta describes the approved abstention policy comparison; it must not be summarized
as significantly worse classification quality or evidence that the CNN adds nothing.
The approved strict gate still fails. No model selection or tuning followed this analysis.

Reproduce from `ml/`:
`uv run python -m ripecheck_ml.coverage --run-dir runs/strong-baseline-v1 --out runs/strong-baseline-v1/review-diagnostics.json`.
[Full review diagnostics](2026-11-04-strong-baseline-v1-review.json).

### Approved release gate (unchanged)

| Gate criterion | Value | Threshold | Pass |
| --- | --- | --- | --- |
| real (non-synthetic) data | `True` | `True` | True |
| min test fruits per class | `176` | `30` | True |
| macro recall CI95 low (strict) | `0.6873878898361198` | `0.7` | False |
| ECE (covered) | `0.08862310207202428` | `0.08` | False |
| coverage | `0.9062018489984591` | `0.6` | True |
| severe error rate (covered) | `0.0` | `0.05` | True |
| browser↔python argmax agreement | `1.0` | `0.99` | True |
| browser↔python max prob diff | `1.6482840314913094e-05` | `0.02` | True |
| strongest simple baseline frozen on train+val | `baseline-foreground-hgb` | `validated baseline selection` | True |
| Δ strict macro recall vs baseline-foreground-hgb (CI95 low) | `-0.05035631064251207` | `> 0.0` | False |
| test has an unseen capture session | `['Tam']` | `≥1` | True |

### Original-test storage strata (same frozen look-2 batch)

Tam is a genuinely unseen storage condition for these final fits. T10/T20 test strata are held-out fruit from storage conditions represented in training; they are not storage-condition holdouts. These diagnostics did not choose or tune a model.

| Storage | Method | Strict macro recall (CI95) | Ordinal MAE all scored (CI95) |
| --- | --- | --- | --- |
| T10 | cnn | `0.749369625184803` (CI95 `[0.7215002709954739, 0.7802361709371122]`) | `0.18743400211193242` (CI95 `[0.16148996268398869, 0.21256656722243908]`) |
| T10 | baseline-color | `0.7546183267248541` (CI95 `[0.7234141597917485, 0.786836580018709]`) | `0.2925026399155227` (CI95 `[0.25507458062231664, 0.32990276975025096]`) |
| T10 | baseline-foreground-hgb | `0.767797289446286` (CI95 `[0.7254556542545377, 0.8101918419166543]`) | `0.23231256599788808` (CI95 `[0.19137769143597214, 0.2750672183046898]`) |
| T20 | cnn | `0.7463235294117647` (CI95 `[0.6942879163812861, 0.7944284726201086]`) | `0.22727272727272727` (CI95 `[0.17914438502673796, 0.2727272727272727]`) |
| T20 | baseline-color | `0.7992647058823529` (CI95 `[0.7596835092652952, 0.845380442196121]`) | `0.232620320855615` (CI95 `[0.18181818181818182, 0.2807486631016043]`) |
| T20 | baseline-foreground-hgb | `0.8316176470588235` (CI95 `[0.7915398139423927, 0.8693635307522304]`) | `0.15775401069518716` (CI95 `[0.12299465240641712, 0.1952540106951871]`) |
| Tam | cnn | `0.6831164862140432` (CI95 `[0.6680044090377852, 0.6976959721770044]`) | `0.2777017783857729` (CI95 `[0.2618129895432281, 0.2942644121668124]`) |
| Tam | baseline-color | `0.710541627808739` (CI95 `[0.6912153612671543, 0.7282892748278931]`) | `0.29445964432284544` (CI95 `[0.2730033029254483, 0.31708353785480947]`) |
| Tam | baseline-foreground-hgb | `0.7261356505838086` (CI95 `[0.7102875161396691, 0.7421471232798318]`) | `0.26196990424076605` (CI95 `[0.24301295160190867, 0.2802838347212913]`) |

[Full look-2 comparison and strata](2026-11-04-strong-baseline-v1-test-comparison.json); [generated CNN evaluation](2026-11-04-strong-baseline-v1-evaluation.json). Original test performance of the CV refits was not evaluated.

## Days-to-observed-stage-4 regression experiment

Target: days to first OBSERVED provided stage 4; eligible pre-event photos only. Original days_to_ready is stage-3-based and is not used. Fruits never observed at stage 4 are right-censored/excluded; post-event photos excluded. This is not measured eating readiness or a phone forecast. MAE is conditional on fruit with an observed stage-4 event and pre-event photos; it does not validate forecasts for censored or post-event fruit.

**Censoring bias:** excluding the 34 never-observed-stage-4 fruit makes these MAEs
optimistic for the full development population. The table describes eligible observed
trajectories only; the size of the censoring bias has not been measured. This limitation
applies to every MAE and CI in the table and the frozen regression JSON snapshot.

Eligible: `5465` photos / `243` fruit; `4053` photos excluded; `34` development fruits had no observed stage-4 event. Only original train+val was used.

Predictors: 1280-dimensional frozen ImageNet EfficientNet-B0 embedding; no ripeness-fine-tuned weights. Head: zero-initialized linear, SmoothL1, AdamW lr=0.01 weight_decay=0.01, 400 fixed epochs; CPU; train-fold standardization and target scaling; nonnegative predictions. 5-fold GroupKFold by fruit; fixed head recipe; no model/epoch selection on outer targets.

| Experiment | Grouped out-of-fold MAE, days (CI95) |
| --- | --- |
| cnn-regression-head | `2.6703455466532557` (CI95 `[2.5615125858830163, 2.7832673236551106]`) |
| foreground-hgb-regressor | `1.904100176973588` (CI95 `[1.8148489295057568, 2.0063664733272195]`) |
| train-median | `3.9921936269526612` (CI95 `[3.8704738176126448, 4.110540920294638]`) |

The final experiment head was fitted on all eligible development fruit and retained locally at `ml/runs/strong-baseline-v1/days-to-stage4-head.npz` (SHA-256 `43ca19a4c6e32565a77a6f9caf17fa19cefb8a84e547cd319641033afe73ce29`), with `regression-model.json` attribution/preprocessing/limitations. Fold heads and OOF predictions remain local. It is not an ONNX/browser release. [Regression snapshot](2026-11-04-strong-baseline-v1-regression.json).

## Timing, resources and verification

Prior unique training: `30274.1` seconds. Seven new CV/storage training-and-inference jobs: `4793.834137400059` elapsed seconds. Regression ImageNet embedding inference: `72.99320369999623` seconds. Head fitting and gradient boosting run on CPU. The charged total including the 540-second preflight/boundary reserve is `9.911368705861126` hours, below 12. GPU-job wall time includes loading/validation/inference; it is not a kernel-active profiler.

| Fold | Training seconds | Training + inference job elapsed seconds |
| --- | --- | --- |
| cv-1 | `717.7` | `780.284844800015` |
| cv-2 | `683.3` | `744.5535571000073` |
| cv-3 | `675.3` | `732.6720387999958` |
| cv-4 | `679.1` | `741.6091522999923` |
| cv-5 | `675.1` | `738.8509490000142` |
| storage-T10 | `244.7` | `353.240417300025` |
| storage-T20 | `630.2` | `702.6231781000097` |

Telemetry: `193` samples every 30 seconds, minimum RAM `6.651` GiB, minimum C:/D: free `{'C': 31.005, 'D': 124.204}` GiB; max sampled board memory `5101.0` MiB, temperature `63.0` C, power `117.19` W. Board totals include desktop activity; samples are not continuous peaks. All sampled disk reserves exceeded 15 GiB. No unrelated processes/data were removed.

[Full resource and per-fold source/config provenance](2026-11-04-strong-baseline-v1-resources.json). Portable Node and all dependency/cache/temp/CUDA paths remain process-local on D:. No shared installation or global environment was changed.

On 2026-12-02, the absolute machine paths in the committed JSON copies (`-freeze`, `-regression`, `-resources`) were rewritten as repository-relative paths. No value, metric or hash inside them changed. The local run files under `ml/runs/`, which the ledger's freeze hash covers, were not touched. So the committed `-freeze.json` copy is no longer byte-identical to `ml/runs/strong-baseline-v1/freeze.json`.

Python lint/format and 112 tests passed (34.53 seconds). The new synthetic baseline/evaluation integration passed strongest-selection enforcement and browser parity; its release gate correctly failed. This integration reused the existing synthetic browser model/predictions, with new baselines and evaluator. Final CI status is recorded in the draft PR; no physical-device test was run.

## Integration with updated main

While the experiments ran, the owner merged the earlier training/prior-art work and
phase-A UX changes. After all scientific predictions were complete, this branch
incorporated main `d3a781e` and the draft PR was retargeted to main. The recorded benchmark
remains bound to frozen source `26c7793` and its original browser records; the numerical
results and ledger were not reset or recomputed to select a different model.

The updated main parser reproduced the cached Hass strict metrics exactly and retained
the provided 3+4-to-ready mapping. Integrated-source lint/format and **114 Python tests**
passed (31.31 seconds); contract/lint/types, **144 web tests** (22.95 seconds) and production
build passed; **27 e2e tests** passed (30.2 seconds, two workers). The new local commit
hook initially selected a nonworking Windows Store Python alias; it now prefers the
project environment and validates fallback interpreters. The real hook and seven
attribution-enforcement tests passed. No shared Python alias was changed.

A separate current-UI parity check used 16 original-validation photos (four per class),
not test photos. Browser/Python argmax agreement was `1.0`, maximum absolute
probability difference `5.186177874871856e-06`, with zero status mismatches or missing records.
The browser harness took 6.5 seconds. This is implementation agreement, not an accuracy
estimate. No additional test look was consumed. The complete 5,192-photo Hass comparison
was not rerun on the updated UI; its earlier frozen-source provenance remains explicit.
See the [integration snapshot](2026-11-04-strong-baseline-v1-integration.json).

## Review follow-up and next experiments

The saved-prediction review analysis adds tests for exact confidence-based coverage,
tie handling, selective denominators, paired fruit resampling, complete score validation
and immutable look-2 provenance. Report JSON files are marked `linguist-generated`;
full-precision snapshots are retained in this PR for review and reproducibility.
Review changes to regression code add censoring warnings to future output metadata;
the original study outputs, weights, source freeze and ledger were not rewritten.
Review verification: full Python suite **119 passed in 29.97 seconds**; ruff lint and
format passed. The real saved-prediction diagnostic completed without CUDA execution;
the conservative task GPU total remains `9.911368705861126` hours. The saved hashes
match the registered look-2 prediction stamp, and its ledger count remains two.

The review's next experiments have **not run**: a validation-only white-balance
(approximately ±1500 K equivalent, with the transform and its physical limitations
documented), exposure (±1 EV), blur and JPEG degradation sweep across CNN/colour/HGB,
then a CNN-embedding plus foreground-feature hybrid. Freeze severities and the fitting
recipe first; use only original train+val and report degradation curves. These are
future experiments, not evidence that any method is robust to store lighting.

Deployability is also unverified: the foreground mask assumes a studio backdrop and
needs an appropriate phone reticle crop or separately evaluated detector. Shipping the
baseline would require a TypeScript feature port with golden-vector parity and an
ONNX/tree implementation. No such port, detector or baseline browser runtime is included.

## Remaining coverage and local artifacts

This remains four-stage ripeness classification on an assumed avocado crop. The foreground heuristic is not an avocado-presence gate, detector or segmentation model. The source labels are visual/tactile ripening index, not measured eating readiness, internal quality or food safety. Regression days target an observed source stage, not a validated eating window.

Phone field data, real iPhone/Safari and Android/Chrome capture checks, phone latency, memory, thermal and battery measurements remain missing. Studio and desktop parity do not establish phone performance. No active model, release, deployment or merge was performed.

For an unvalidated local phone trial of the original CNN, copy `ml/runs/hass-v1/model/*` into `web/public/models/candidate/`, run `npm --prefix web run phone -- --mode evaluation`, and open the printed HTTPS LAN URL with `?mode=evaluation`. Retain the unvalidated label; see [PHONE_TESTING.md](../PHONE_TESTING.md). The regression head is a separate offline experiment and is not served by that command.

<details>
<summary>Generated look-2 evaluation report (verbatim)</summary>

# RipeCheck evaluation report

- Test set: `manifest.hass-v1.csv sha256:b8e801cda68bb98fbd21d2fd891e524562a870e4d0bcd6561566e70ed5e16b04 split=test`
- Model: ripecheck-stage@0.1.0 (`sha256:dc10c00dc987bdb1c1f1e8360567b3aa859921f741e5e62119f172ba5fe363bb`)
- Summary: n=5192, coverage=0.906, strict macro recall=0.703 (CI95 0.687–0.717), gate FAIL

## Metrics

| Metric | Value |
| --- | --- |
| n | 5192 |
| coverage | 0.906 |
| accuracy_strict | 0.707 |
| macro_recall_strict | 0.703 |
| accuracy_covered | 0.780 |
| macro_f1_covered | 0.767 |
| accuracy_all_scored | 0.759 |
| macro_f1_all_scored | 0.749 |
| ece_covered | 0.089 |
| adjacent_error_rate_covered | 0.220 |
| severe_error_rate_covered | 0.000 |
| ordinal_mae_all_scored | 0.241 |
| ordinal_mae_covered | 0.220 |
| within_one_stage_accuracy_all_scored | 1.000 |
| within_one_stage_accuracy_covered | 1.000 |
| within_one_stage_accuracy_strict | 0.906 |
| macro_recall_strict CI95 (fruit bootstrap) | 0.687 – 0.717 |
| accuracy_strict CI95 (fruit bootstrap) | 0.691 – 0.723 |
| status counts | {'uncertain': 487, 'evaluation-result': 4705} |
| ordinal_mae_all_scored CI95 (fruit bootstrap) | 0.227 – 0.257 |
| within_one_stage_accuracy_all_scored CI95 (fruit bootstrap) | 1.000 – 1.000 |
| ordinal_mae_covered CI95 (fruit bootstrap) | 0.205 – 0.235 |
| within_one_stage_accuracy_covered CI95 (fruit bootstrap) | 1.000 – 1.000 |
| within_one_stage_accuracy_strict CI95 (fruit bootstrap) | 0.898 – 0.914 |

MAE and within-one use ordered class indices, separately for scored and covered; strict within-one counts abstentions/missing as wrong.

## Confusion matrix (covered predictions; rows = truth)

| truth \ pred | firm | breaking | ready | overripe |
| --- | --- | --- | --- | --- |
| firm | 970 | 95 | 0 | 0 |
| breaking | 203 | 539 | 73 | 0 |
| ready | 0 | 167 | 1475 | 249 |
| overripe | 0 | 0 | 246 | 688 |

## Browser ↔ Python parity

- compared: 5192, with scores in both: 5192
- argmax agreement: 1.000
- max |Δp|: 0.000
- status mismatches: 0
- missing in compare: 0, missing in primary: 0

## Improvement over baseline-foreground-hgb (fruit-level paired bootstrap)

- baseline strict macro recall: 0.737
- Δ strict macro recall: -0.034 (CI95 -0.050 – -0.018), one-sided p = 1.000, 1000 resamples

## Release gate: FAIL

Thresholds are proposals in `ml/configs/release_gate.toml`, not performance claims.

| Criterion | Value | Threshold | Pass |
| --- | --- | --- | --- |
| real (non-synthetic) data | True | True | ✅ |
| min test fruits per class | 176 | 30 | ✅ |
| macro recall CI95 low (strict) | 0.687 | 0.7 | ❌ |
| ECE (covered) | 0.089 | 0.08 | ❌ |
| coverage | 0.906 | 0.6 | ✅ |
| severe error rate (covered) | 0.000 | 0.05 | ✅ |
| browser↔python argmax agreement | 1.000 | 0.99 | ✅ |
| browser↔python max prob diff | 0.000 | 0.02 | ✅ |
| strongest simple baseline frozen on train+val | baseline-foreground-hgb | validated baseline selection | ✅ |
| Δ strict macro recall vs baseline-foreground-hgb (CI95 low) | -0.050 | > 0.0 | ❌ |
| test has an unseen capture session | ['Tam'] | ≥1 | ✅ |

</details>
