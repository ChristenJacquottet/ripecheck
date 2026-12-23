# RipeCheck research log

**The question:** can a phone camera tell how ripe a Hass avocado is, well enough that a shopper should trust the answer?

**Short answer so far:** on studio photos, a ripeness model reaches about 0.76–0.78 macro recall across four stages. But a simple colour-and-texture model does about as well as the neural network. On real phones, accuracy is **unmeasured**.

Training augmentation is a material part of the lighting comparison. Giving the simple models the CNN's augmentation greatly reduces their lighting degradation, but this fixed recipe also lowers their clean recall. The CNN still has higher absolute recall on clean and mixed-lighting photos than the augmented baselines. This does not isolate architecture from pretraining and representation. No model has passed the release gate, so the app still says *Model unavailable* by default.

This page is the readable summary. Every number here is copied from a full report (linked in each section), where the exact values, confidence intervals and provenance live.

![Studio versus synthetic mixed lighting, including augmentation-matched baselines](research/headline-lighting.png)

<sub>Each row is one model. Blue: studio photos as captured. Orange: the same photos with a warm colour cast, half a stop darker and JPEG quality 60. The two K=8 baselines use the CNN's augmentation/cache/geometry package: they lose much less under lighting changes, while starting from lower clean recall. Bars are fruit CI95; CNN remains higher in absolute clean/mixed recall. This is synthetic studio evidence, not phone evidence or an architecture-only comparison. Drawn by `scripts/research_figures.py` from the committed aggregate report JSON.</sub>

## Contents

- [How the research is run](#how-the-research-is-run)
- [Data](#data)
- [Study 1: train a CNN and test it on studio photos](#study-1-train-a-cnn-and-test-it-on-studio-photos)
- [Study 2: is the CNN better than a strong simple baseline?](#study-2-is-the-cnn-better-than-a-strong-simple-baseline)
- [Study 3: what happens under bad lighting, blur and compression?](#study-3-what-happens-under-bad-lighting-blur-and-compression)
- [Study 4: is the lighting advantage augmentation or architecture?](#study-4-is-the-lighting-advantage-augmentation-or-architecture)
- [What we know, and what we don't](#what-we-know-and-what-we-dont)
- [Open caveats](#open-caveats)
- [Future tests](#future-tests)
- [Report index](#report-index)

## How the research is run

These rules exist so that a good-looking number can't come from leakage, retries or tuning to the test set.

```mermaid
flowchart LR
    P["Write and commit the protocol<br/>(metrics, severities, decision rule)"] --> D["Run on development data only<br/>(fruit-grouped cross-validation)"]
    D --> R["Report every number with<br/>fruit-level 95% CIs"]
    R --> T{"Spend a test look?<br/>(max 3, logged)"}
    T -->|"only for a frozen model"| G["Release gate<br/>(incl. significance vs<br/>strongest simple baseline)"]
    G -->|PASS| A["App may show answers"]
    G -->|FAIL| X["Stays local, app says<br/>'Model unavailable'"]
```

- **Split by fruit, not by photo.** Each avocado was photographed many times as it ripened. If photos of one fruit sit in both training and test, the model can memorise that fruit, so splits and confidence intervals always resample whole fruit.
- **The test set is spent sparingly.** A ledger allows at most three looks at the studio test set. Two are used. The third is reserved, and the next real test is the phone field set, which gets its own ledger.
- **Protocols are frozen first.** Each study commits its plan (metrics, severity levels, decision rule) before any result exists. The commit history shows the order.
- **Always compare against simple models.** A colour-histogram model and a colour/texture feature model (gradient-boosted trees) are trained on the same splits. A neural network has to beat the strongest one by a statistically significant margin before it ships.
- **Browser = Python.** The app's preprocessing has a TypeScript and a Python implementation, checked against shared golden vectors. Test photos also run through the real app in Chromium, and its predictions match Python's exactly: argmax agreement 1.000 on 5,192 photos.
- **Abstaining is allowed and counted.** The CNN can answer *Hard to tell*. Strict metrics count that as wrong, all-scored metrics use its best guess anyway, and coverage-matched metrics make every model abstain equally often. Each comparison names which one it uses.

Full ladder: [EVALUATION.md](EVALUATION.md). Training procedure: [TRAINING_PLAN.md](TRAINING_PLAN.md).

## Data

| | |
| --- | --- |
| Source | Xavier, Rodrigues and Silva (2024), *'Hass' Avocado Ripening Photographic Dataset*, [Mendeley Data V1](https://data.mendeley.com/datasets/3xd9n945v8/1), CC BY 4.0 |
| Size | 478 fruits, 14,710 photos, taken daily as each fruit ripened in a studio with a white background |
| Labels | The source's 5-point visual/tactile ripening index, mapped to 4 stages: 1 → firm, 2 → breaking, 3–4 → ready, 5 → overripe |
| Storage conditions | T10 and T20 (two storage temperatures), plus *Tam* (ambient), which is held out entirely in the test split to measure an unseen condition |
| Split | 9,518 train+val photos (277 fruit) for development; 5,192 test photos (201 fruit) |
| Where it lives | Downloaded locally to `ml/data/` (git-ignored). Photos are never committed |

**Limits of this data:** one studio, one camera, a clean white background and controlled light, and Hass only. The labels are a visual/tactile index, not a measured "ready to eat" date. That's why phone field data is the deciding evidence ([DATA_PROTOCOL.md](DATA_PROTOCOL.md)).

## Study 1: train a CNN and test it on studio photos

*2026-11-03 to 04. Local RTX 3060. [Full report](reports/2026-11-04-hass-v1.md) · [model card](reports/2026-11-04-hass-v1-model-card.md) · [data card](reports/2026-11-04-hass-v1-data-card.md)*

**What was done:**
- searched 12 configurations on validation data only (8.4 GPU-hours), varying learning rate, background replacement, white-balance augmentation and class weighting;
- selected an ImageNet-pretrained EfficientNet-B0 at epoch 6;
- calibrated it, exported it to ONNX and ran it through the real browser app;
- spent **test look 1**.

**Result: gate FAIL**, on three criteria.

| Measure (studio test, 5,192 photos) | Value | Gate |
| --- | --- | --- |
| Strict accuracy | 0.707 (CI95 0.691–0.723) | – |
| Strict macro recall, lower CI bound | 0.687 | ≥ 0.70 ❌ |
| Calibration error (ECE) on answered photos | 0.089 | ≤ 0.08 ❌ |
| Improvement over colour baseline | −0.015 (CI95 −0.030 to 0.000) | lower bound > 0 ❌ |
| Coverage (answered rather than *Hard to tell*) | 0.906 | ≥ 0.60 ✅ |
| Severe errors (2+ stages off) | 0.000 | ≤ 0.05 ✅ |
| Browser ↔ Python argmax agreement | 1.000 | ≥ 0.99 ✅ |

**What it means:** the engineering path from training to browser is exact. On studio photos, the CNN is not yet clearly better than reading the fruit's colour. It never confused firm with ready-to-eat, or ready with overripe, by two or more stages.

## Study 2: is the CNN better than a strong simple baseline?

*2026-11-04. [Full report](reports/2026-11-04-strong-baseline-v1.md) · [protocol](STRONG_BASELINE_EVALUATION.md)*

**What was done:**
- built a stronger simple baseline from prior open-source avocado work: 89 colour, chromaticity, centre and texture features computed on a foreground mask, fed to gradient-boosted trees;
- compared the CNN, colour and feature models with 5-fold fruit-grouped cross-validation on development data;
- tested on the unseen T10/T20 storage conditions;
- spent **test look 2** on the frozen selection;
- tried a first days-until-ready regression.

**Development results** (out-of-fold, 277 fruit):

| Model | Macro recall | Ordinal error (MAE, stages) |
| --- | --- | --- |
| Colour histogram | 0.760 | 0.263 |
| Colour + texture features (HGB) | **0.784** | **0.194** |
| CNN, all-scored | 0.764 | 0.260 |
| CNN, strict (abstentions count as wrong; coverage 0.83) | 0.670 | – |

**Test look 2** (studio test, 201 fruit):
- **Under the approved strict rule, the CNN loses:** 0.703 vs HGB 0.737, Δ −0.034 (CI95 −0.050 to −0.018). That fails the gate.
- **Compared like-for-like, the CNN is slightly ahead.** These are exploratory comparisons, made after the result was seen:

  | Comparison | Δ CNN minus HGB (CI95) |
  | --- | --- |
  | Both answer every photo | +0.018 (+0.002 to +0.034) |
  | Both answer the same share of photos | +0.019 (+0.003 to +0.036) |
  | Only photos both answered | +0.013 (−0.003 to +0.031) |

- **Takeaway:** the strict deficit comes from the CNN's abstention policy, not from worse classification.

**Unseen storage conditions are hard for everyone.** Holding out a whole storage temperature drops every model's strict macro recall:

| Held-out storage | CNN | HGB |
| --- | --- | --- |
| T10 | 0.56 | 0.70 |
| T20 | 0.58 | 0.64 |

That's an early warning about domain shift.

**Days until ready.** The target was days until the fruit first reached stage 4. Fruits that never reached stage 4 had to be excluded, so the errors below are optimistic.

| Predictor | Mean absolute error, days (CI95) |
| --- | --- |
| Colour/texture regressor (HGB) | 1.90 (1.81–2.01) |
| Frozen ImageNet CNN embedding + linear head | 2.67 (2.56–2.78) |
| Always predict the training median | 3.99 (3.87–4.11) |

**What it means:** on studio photos, the simple feature model and the CNN are close. Studio accuracy alone can't decide between them.

## Study 3: what happens under bad lighting, blur and compression?

*2026-11-04. [Full report](reports/2026-11-04-robustness-v1.md) · [frozen protocol](ROBUSTNESS_EVALUATION.md) · [curve data](reports/2026-11-04-robustness-v1.json)*

**What was done:**
- took the same out-of-fold development predictions;
- re-ran all four models (the hybrid is new) on photos altered at full resolution, before cropping:
  - white balance: ±500/1000/1500 K;
  - exposure: ±0.5/1 stop;
  - Gaussian blur: σ 1/2/4;
  - motion blur: 5 and 11 px;
  - JPEG quality: 90/60/30;
  - one mixed "store-like" condition (warm, −0.5 stop, JPEG 60);
- tested a fourth model, the **hybrid**: the CNN's internal features combined with the foreground features. It used no test photos.

![Robustness curves: all-scored macro recall per condition](reports/2026-11-04-robustness-v1-recall.png)

**Results:**

| Condition family | Least affected | Notes |
| --- | --- | --- |
| White balance | CNN (loses 0.003) | Colour and feature models lose 0.27–0.28, the hybrid 0.39 |
| Exposure | CNN (0.003) | Others lose 0.26–0.33 |
| JPEG | CNN (0.012) | Feature model 0.041 |
| Mixed store-like | CNN: 0.764 → 0.738 | Feature model 0.784 → 0.323, colour 0.760 → 0.300 |
| Motion blur | Colour histogram (≈0) | CNN loses 0.021 |
| Gaussian blur | Colour or CNN, unresolved | All small (≤ 0.04) |

**A failure mechanism for foreground HGB and the hybrid:** their foreground mask is a fixed brightness/saturation rule that works on the white studio background. Under a warm cast or −1 stop, it labels almost the whole picture as fruit: about 35% of the crop is "fruit" on clean photos, 90–100% under those conditions. Study 4 confirms the threshold transitions directly. Colour LR has no foreground mask, so this is not its explanation.

**The hybrid:** it inherits that fragility. It met the predeclared "promising" criterion in **no** condition family.

**What it meant before matching augmentation:** CNN was the only tested model that held up under the lighting changes. But it had seen training augmentation and the simple models had not. Study 4 below tests that confound; Study 3 alone cannot establish an architecture advantage. These are synthetic changes to studio photos, not phone evidence.

## Study 4: is the lighting advantage augmentation or architecture?

*2026-11-04. [Full report with verbatim CIs](reports/2026-11-04-augmented-baselines-v1.md) · [protocol](AUGMENTED_BASELINES.md) · [aggregate JSON](reports/2026-11-04-augmented-baselines-v1.json)*

**What was done:** committed the protocol first (`906d575`), then fitted colour LR and foreground HGB on **eight augmented copies per fit photo**, with the CNN's exact hass-v1 Augmenter and cached crop/geometry defaults. The original five fit/inner/outer fruit assignments and baseline hyperparameters stayed fixed. Reused the saved CNN and clean-trained control predictions; evaluated the same 20 full-resolution conditions on original train+val only. **CPU only, zero test looks.**

**Results** (all-scored macro recall; rounded here, full precision in the report):

| Model | Clean (CI95) | Mixed warm/−0.5 EV/JPEG 60 (CI95) |
| --- | --- | --- |
| CNN, saved | 0.764 (0.751–0.776) | **0.738 (0.725–0.751)** |
| Colour LR, clean-trained | 0.760 (0.746–0.774) | 0.300 (0.288–0.312) |
| Colour LR, K=8 augmented | 0.668 (0.651–0.684) | 0.546 (0.528–0.563) |
| Foreground HGB, clean-trained | **0.784 (0.771–0.796)** | 0.323 (0.312–0.335) |
| Foreground HGB, K=8 augmented | 0.671 (0.655–0.685) | 0.634 (0.618–0.651) |

**Augmentation matters.** HGB's family-average recall loss drops from 0.266 to −0.002 under white balance, from 0.258 to 0.000 under exposure, and from 0.460 to 0.037 under the mixed condition. Its loss differences versus CNN in those three families are unresolved by the paired CIs; that is not equivalence. Both augmented baselines degrade less than CNN under motion/JPEG, but their lower clean starting points matter.

**There is a clean-performance tradeoff.** Augmented HGB's clean recall falls to 0.671 from 0.784. Its mixed recall remains below CNN: paired difference −0.104 (CI95 −0.123 to −0.083); at matched coverage, −0.126 (−0.146 to −0.104). CNN is still the stronger current field candidate on absolute performance. The fixed K=8 recipe was not retuned to recover clean performance.

**The mask did not learn to segment better.** Every evaluation mask statistic exactly matches Study 3. The classifiers learned from a different distribution of descriptors; no mask parameter was fitted. This package experiment does not isolate background replacement's individual contribution.

**The non-monotonic curves now have separate explanations:**

- For HGB/hybrid WB +500 → +1500 K, about **0.309 of crop pixels leave foreground** (CI95 0.307–0.311), almost entirely because V crosses the .95 brightness exclusion. The aligned pixel-frequency maps and numeric crossing examples are in the report. Stronger nominal cast can restore some mask selectivity, without proving those excluded pixels are background or fully explaining the classifier response.
- Colour LR has **no foreground mask**. From +0.5 → +1 EV, 1,911 photos change from wrong to correct, versus 171 in the other direction. An exact decomposition of its fixed linear scores identifies the saturation-weighted **hue histogram** as the dominant positive contribution on recovered photos, not a foreground threshold. Clipping/histogram changes can make a classifier's curve non-monotonic; brighter captures are not thereby better real-world evidence.

**What it means:** Study 3's augmentation confound was substantial. Architecture alone has not been identified as the cause of the remaining CNN advantage: pretraining, learned representation, input resolution, optimization, finite copies and exposure frequency still differ. There is no clean-trained CNN ablation, individual-augmentation ablation or clean-row-duplication control. The unchanged HGB minimum leaf size also counts augmented rows, not unique photos. These remain retrospective, synthetic development comparisons, not phone evidence.

Verification: **161 pytest tests**, ruff and unchanged original prediction/ledger hashes. The auxiliary histogram-bin diagnostic was corrected to the classifier's float32/NumPy edge semantics; all feature vectors, fitted heads and prediction files remained byte-identical. Cumulative GPU accounting stays **10.429770610916657 / 12 h**; this study adds none.

## What we know, and what we don't

| We know (studio data, with CIs) | We don't know yet |
| --- | --- |
| The browser runs the model exactly as Python does | Accuracy on real phone photos in real stores and kitchens |
| Studio macro recall is about 0.70–0.78, depending on the rule | Whether that survives real lighting, backgrounds, hands and bags |
| Matching augmentation greatly reduces the feature models' lighting degradation, with lower clean recall | The isolated effects of CNN architecture, pretraining and learned representation |
| Simple colour/texture features are about as good as a CNN on studio photos | Real-phone calibration (studio ECE 0.089 already misses 0.08) |
| Hand-tuned foreground masks break under lighting shifts | How well two views or the firmness question help |
| A days-until-ready regressor beats the median by about 2 days (optimistic) | Latency, heat and battery on mid-range phones |

## Open caveats

1. **Study 3 was not augmentation-matched.** [Study 4](#study-4-is-the-lighting-advantage-augmentation-or-architecture) addresses that with K=8 copies: HGB's relative lighting degradation is much smaller, but clean recall falls and CNN still has higher absolute clean/mixed recall. This is a fixed recipe comparison, not an isolated architecture estimate; pretraining, representation, resolution, optimizer/sampling and augmented-row leaf counts remain different.
2. **Non-monotonicity has different mechanisms.** Study 4 confirms V≥.95 foreground exits for the HGB/hybrid WB reversal. Colour LR has no foreground mask; its exposure recovery is dominated by weighted-hue changes in the fixed linear logits. Threshold maps are not segmentation ground truth, and these diagnostics do not prove a complete causal attribution of the HGB/hybrid scores.
3. **Selection happened on the same development pool.** The CNN recipe was chosen on the data these cross-validation results come from. The results are retrospective diagnostics, not nested cross-validation.
4. **The like-for-like test-look-2 comparisons were requested after seeing the test result.** They are exploratory. They don't replace the gate.
5. **Regression excludes 34 fruits that never reached stage 4.** Its errors are optimistic by an unmeasured amount.
6. **No correction for multiple comparisons** across the many conditions in Studies 3 and 4. Intervals condition on fitted models and fixed empirical coverage masks, not refitted models or a phone population.

## Future tests

Ordered by how much each one changes what we'd do next. "Cost" is rough. Every test follows the rules above: freeze the protocol first, development data only, no studio test look.

| # | Test | Question it answers | Cost | What would change |
| --- | --- | --- | --- | --- |
| 1 | **Completed: augmentation-matched baselines** ([Study 4](#study-4-is-the-lighting-advantage-augmentation-or-architecture)). K=8, exact augmentation/cache/geometry defaults, original folds and 20 conditions. | Matching augmentation greatly reduces the original feature-model fragility; architecture alone remains unidentified | CPU; 0 GPU h / 0 test looks | HGB recovers relative lighting robustness with a clean-recall tradeoff. CNN remains higher in absolute clean/mixed recall; prioritize the phone field comparison rather than declaring architecture superiority |
| 2 | **Phone field set** ([DATA_PROTOCOL](DATA_PROTOCOL.md), [PHONE_TESTING](PHONE_TESTING.md)). Buy about 30–60 avocados, scan them daily with field test mode, record the day each is ready by gentle-pressure and cut checks. | Does anything work on a real phone? | People, 1–2 weeks | **The decisive test.** It's the only evidence that can let a model ship |
| 3 | **Real-light studio check.** Photograph the same fruits under a warm bulb, store-style LEDs, daylight and a phone flash, against a few backgrounds. | Are the synthetic perturbations realistic? | People, a few hours | Validates or replaces Study 3's transforms |
| 4 | **Learned fruit mask or detector** (UX Phase B). Replace the threshold mask with segmentation or a small detector; test on cluttered backgrounds and hands. | Can feature models survive real backgrounds? Can the app find the fruit itself? | GPU, plus labelling | Unlocks auto-crop and makes features usable outside the studio |
| 5 | **Phone-domain calibration and abstention.** Refit the temperature and *Hard to tell* threshold on field data; measure calibration (ECE) and coverage. | Can "Ready to eat" be trusted at the confidence shown? | Needs test 2 | Sets the wording thresholds in [UX_FLOW](UX_FLOW.md) |
| 6 | **Two views and the firmness question.** Using `view_index` and `firmness_answer` in the field log, compare one-view vs two-view accuracy, and photo-only vs photo plus firmness. | Do the app's extra steps help? | Needs test 2 | Keep, drop or change those steps |
| 7 | **Days-until-ready, done properly.** Fine-tuned CNN regression vs HGB, plus a survival model that uses fruits that never reached stage 4; report prediction intervals. | Can the app say "ready in about 2 days (1–3)"? | GPU, hours | UX Phase C's day-range answer |
| 8 | **Storage and domain shift.** Leave one storage condition out with augmentation-matched training; check whether any other licensed avocado datasets are available. | Does it generalise beyond one studio? | GPU, hours | How much field data is needed |
| 9 | **On-device performance.** Latency, temperature after 2 minutes and memory on a mid-range Android and an iPhone; compare WASM vs WebGPU; check an int8-quantised model against the float model. | Is live scan smooth and cool enough? | People, an hour per phone | Model size and runtime choice |
| 10 | **Blinded shopper study** ([EVALUATION](EVALUATION.md) L5–L6). | Do people pick better avocados with RipeCheck than without? | People, weeks | The headline claim, once a model passes the gate on phone data |

## Report index

| Date | Report | Test looks used |
| --- | --- | --- |
| 2026-11-04 | [Local GPU run (hass-v1)](reports/2026-11-04-hass-v1.md) | 1 |
| 2026-11-04 | [Strongest simple baseline + days regression](reports/2026-11-04-strong-baseline-v1.md) | 1 (total 2 of 3) |
| 2026-11-04 | [Capture robustness + hybrid](reports/2026-11-04-robustness-v1.md) | 0 |
| 2026-11-04 | [Augmentation-matched baselines + pixel diagnostics](reports/2026-11-04-augmented-baselines-v1.md) | 0 |

Trained weights, predictions and caches stay on the training machine (`ml/runs/`). They are not committed. Third-party data and methods keep their licences and credit, recorded in each report.
