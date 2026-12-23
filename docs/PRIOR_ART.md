# Prior art: avocado ripeness from photos (reviewed 2026-11-04)

**Why this exists:** so RipeCheck doesn't miss a good idea, and so any claim that it adds value rests on evidence. We reviewed 13 open-source projects at pinned commits (see [references/](../references/)). We read their code, notebooks and outputs; nothing was run. Commercial apps are listed separately as **product claims we have not tested**.

## Bottom line

1. **Nobody has solved the grocery-store problem in the open.** Not one project evaluates on phone photos of fruit with measured ground truth. Not one finds the avocado in a cluttered scene: the best is a fixed region or a white-background mask.
2. **Most headline accuracies (81–96%) are inflated.** They split photos randomly, so the same avocado, photographed again on another day or from the other side, lands in both training and test. Others drop the hardest stages or quote validation accuracy that was also used to pick the model.
3. **One project is rigorous and directly comparable: [AvocadoRipenessResearch](https://github.com/Arshyi/AvocadoRipenessResearch)** (MIT code, CC BY 4.0 content). It uses the same Hass dataset, 5-fold cross-validation grouped by fruit with logged zero overlap, and fruit-cluster bootstrap CIs.
   - **Hand-crafted colour/texture features + gradient boosting:** balanced accuracy **0.731 (CI95 0.719–0.743)** on 5 stages.
   - **Holding out a whole storage condition** drops it to 0.497 (T10), 0.688 (T20) and 0.632 (ambient).
4. **RipeCheck's current numbers are in that same range, not above it.** Our studio GPU run ([report](reports/2026-11-04-hass-v1.md) on branch `codex/hass-gpu-training`) reached strict macro recall 0.703 (CI95 0.687–0.717) on 4 stages, with abstentions counted as wrong. Our colour-histogram baseline reached 0.718. The two studies are **not directly comparable**: 5 vs 4 classes, abstention vs none, different folds. But a stronger hand-crafted baseline than ours clearly exists, and RipeCheck must be compared against it (action 1 below).
5. **What RipeCheck has that none of them do** is the engineering and evaluation discipline around the model:
   - on-device browser inference with refusals and evaluated abstention;
   - training↔browser parity checks;
   - a capped number of test looks and validation-only selection;
   - a significance test against a baseline;
   - a release gate;
   - a field-data path for phone photos.

   That is the base on which a genuinely better product can be **proven**, but it is not yet a better ripeness model.

## Open-source projects

Paths and metrics come from the pinned commits in [`references/repos.toml`](../references/repos.toml).

| Project | What it is | Data / split | Headline (as reported) | Comparable? | Detector | On device | Licence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [AvocadoRipenessResearch](https://github.com/Arshyi/AvocadoRipenessResearch) | Research study + proposal | Hass, 478 fruits, 5 stages; **fruit-grouped 5-fold** | Balanced acc 0.731 [0.719, 0.743]; storage holdout 0.497–0.688; days-to-stage-4 MAE 1.85 d | **Yes** (closest) | Brightness mask | No | MIT + CC BY 4.0 |
| [avocado-ripeness](https://github.com/ZOE-YO618/avocado-ripeness) | Course project | Hass subset, 42 fruits, side a; fruit-grouped 5-fold | Macro recall 0.593; hue-threshold baseline 0.548; within ±1 stage 0.99 | Roughly (small, no CIs) | White-bg segmentation | No | MIT (LICENSE file) |
| [Avocado_ripe_detector](https://github.com/Tongtong828/Avocado_ripe_detector) | Flutter app + TFLite (96×96 CNN) | Hass regrouped to "1 / 3 / 5", likely dropping stages 2 and 4; split undocumented | "Test accuracy 81.3%" (prose) | No | No | **Yes** (TFLite) | None |
| [avocado-vision](https://github.com/RachaCodez/avocado-vision) | PyTorch EfficientNetV2-M | Hass, 5 stages; **photo-level** random split | "84.50%" = best validation accuracy (also the selection metric) | No (leakage) | No | No | MIT (no weights) |
| [avocado-ripening](https://github.com/lepcodes/avocado-ripening) (+ [UI](https://github.com/lepcodes/avocado-ripening-ui)) | FastAPI shelf-life regression, ResNet50 | Hass; dataset reshuffled every epoch, so train and test mix | val MAE ~1.0 d | No (severe leakage) | No | Server | None |
| [Hass-Avocado-RIpeness-detection](https://github.com/SamuelGaPat/Hass-Avocado-RIpeness-detection) | YOLO classifier, desktop UI | Hass; photo-level 80/10/10 | None reported | No | Fixed 800×800 region | Desktop | None |
| [Ripeness-Level-Detection…](https://github.com/Kuma2438/Ripeness-Level-Detection-of-Avocado-Fruit-Using-Image-Processing-Technology) | Thesis, webcam bursts + synthetic ellipses | Own data; photo-level 70/30 | "96.2%" (README only) | No | No | Desktop | None (badge only) |
| [Avocado_Research](https://github.com/adico103/Avocado_Research) | Hyperspectral ripening-day estimation | ~120 fruits, by fruit and by plantation | Figures only | Different sensor | NDVI segmentation | No | None |
| [avocado-ripening-classification](https://github.com/SivakumarEekalpa/avocado-ripening-classification) | Well-tested scaffold | No data, no results | — | — | No | No | None |
| [avocados_ripeness](https://github.com/miguelestradam3/avocados_ripeness) | Tabular (firmness, hue…) | 250 rows | "Accuracy 0.95" on 63 rows | Different task | — | No | MIT |
| [Avocado_Ripening_Classification](https://github.com/Electron910/Avocado_Ripening_Classification) | Disease classes, not ripeness | Supplier split | 94.95% (≈94/99 images) | Different task | No | No | None |
| [Avocado-Ripening-Stage-Detection-Classification](https://github.com/Abinayanatraj/Avocado-Ripening-Stage-Detection-Classification) | Report template only | — | — | — | — | — | None |

**Red flag worth knowing:** the avocado-ripening UI shows a random "confidence" between 0.85 and 0.99 for every prediction (`src/utils/api.ts`, line 71, in live code after the real API call). This is the failure mode RipeCheck's contract is designed to make impossible.

## Commercial products (claims, not tested by us)

- **[AvoCadabra](https://apps.apple.com/app/id6758505201)** (iOS/Android, paid): photo scan giving a 1–10 ripeness level, days to peak, and reminders. [Product site](https://avocadabra.pages.dev/).
- **ÉVO HASS AR scanner:** scan a QR code on the fruit to open an AR ripeness scanner, no app needed ([FreshPlaza](https://www.freshplaza.com/europe/article/9771103/consumers-can-point-their-phone-at-the-avocado-and-receive-a-ripeness-reading-in-seconds/)).
- **Apeel consumer ripeness scanner** ([Eurofresh Distribution](https://eurofresh-distribution.com/?p=51808)).
- **Research: Oregon State University smartphone tool**, with no consumer release announced ([Axios](https://www.axios.com/local/portland/2025/10/17/oregon-team-develops-ai-tool-for-perfect-avocados), [Farm Progress](https://www.farmprogress.com/technology/smartphone-powered-ai-predicts-avocado-ripeness)).
- **Hort Innovation (Australia):** request for proposals for an AR + AI avocado ripeness app ([GrowAg](https://www.growag.com/listings/opportunity/hort-augmented-reality-for-australian-avocados-rfp)).

None of these publishes an independent, fruit-level, phone-photo evaluation that we found. **A scanner by itself is therefore not unique.** The differentiator RipeCheck can credibly claim is *measured* performance on real phones with honest abstention, once that measurement exists.

## Detection: what exists (verified 2026-11-04)

- **Open Images V7** has no avocado class among its 600 boxable classes, only generic *Fruit*. Checked against [the boxable class list](https://storage.googleapis.com/openimages/v7/oidv7-class-descriptions-boxable.csv). **COCO** has none either. So no off-the-shelf detector recognises avocados specifically.
- **Roboflow Universe** has small avocado detection datasets under **CC BY 4.0**: [avocado detector](https://universe.roboflow.com/ai-rkhxv/avocado-detector), [Avocados Detection](https://universe.roboflow.com/avocados/avocados-detection), [avocado (IITI)](https://universe.roboflow.com/iiti/avocado-ielzs). Their hosted models are not confirmed downloadable as ONNX. Treat them as **training data** for our own detector, with attribution, not as drop-in models.
- **Open-vocabulary detectors** (YOLO-World, OWLv2, Grounding DINO) can pseudo-label "avocado" boxes on a GPU. Running YOLO-World in the browser is unproven: its ONNX export needs a non-einsum config, and prompts are fixed at export time. This is the teacher in the detector plan ([TRAINING_PLAN.md](TRAINING_PLAN.md), phase 2).

## What we adopt (ranked), and why

1. **Compare against the strongest simple baseline.** Add a foreground-masked colour/texture feature set (RGB/HSV/chromaticity statistics, circular hue mean) with gradient boosting, fitted on **our** fruit-level folds and 4-stage task. The significance test must use the stronger of it and our histogram baseline. Credit: method from AvocadoRipenessResearch (MIT code; re-implemented, not copied) and avocado-ripeness (circular hue). This is the only way to say "better" honestly.
2. **Report ordinal metrics:** ordinal MAE and within-±1-stage accuracy next to strict macro recall, because adjacent-stage confusions (ready vs overripe) dominate.
3. **Run storage-condition holdouts for every candidate.** Hold out T10, T20 and ambient in turn. Their 0.497 on T10 shows how much ripening speed alone shifts appearance. A model that holds up better there is a real result.
4. **Foreground mask and a "no fruit / not centred" check before staging.** A cheap step towards the detector, so a banana or an empty shelf gets *uncertain*, not a stage.
5. **Avocado detector** (phase 2): CC BY 4.0 Roboflow boxes + Hass studio boxes + our own field photos, with an open-vocabulary teacher for pseudo-labels. Distil into a small in-browser model, then add lock-and-track UX on top (centre-most, stable across frames, tap to choose).
6. **Days-until-ready estimate:** a grouped days-to-stage-4 regression (their MAE 1.85 d is the yardstick) and per-storage-temperature ripening curves.
7. **Robustness sweeps** (brightness, white balance, resolution) on the test split. **Exposure lock** while scanning, where browsers allow it.
8. **Already have:** temperature calibration before the abstention threshold (`ml/ripecheck_ml/calibrate.py`). Ensemble disagreement (avocado-vision) is an optional extra.

## What would make RipeCheck clearly better

- **Phone-domain benchmark:** a private test set of real fruit photographed on phones in stores and kitchens, with measured eating windows ([DATA_PROTOCOL.md](DATA_PROTOCOL.md)), kept out of all training and tuning. Every model, ours and any licence-permitted external one, is scored on it.
- **A blinded user comparison:** do people pick better avocados with RipeCheck than with their usual squeeze-and-look? That is the claim worth making, and no project or product above has published it.

## Re-running this review

```bash
python scripts/fetch-references.py      # code/docs into git-ignored references/_src/
```

Update `references/repos.toml` (pinned commit, licence) and this file together.
