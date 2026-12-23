# Hass studio candidate model card

Status: **candidate, release gate FAIL; unvalidated for phone use**. This card describes
the tested `hass-v1` candidate. All 12 validation trials left this checkpoint selected.
Two continuation rounds gained less than 0.01 and training stopped; see the [training report](2026-11-04-hass-v1.md).
The original one-look test evaluation remains its evidence.

## Identity and artifacts

- Model: `ripecheck-stage@0.1.0`, task `ripeness-stage-v1/hass-ri5`.
- EfficientNet-B0, ImageNet pretrained, selected epoch 6 of `effb0-lr3e-4-long` by
  validation macro-F1 `0.818732294219667` before test prediction.
- Local directory: `ml/runs/hass-v1/model/`.
- ONNX opset 17, `16040683` bytes, SHA-256
  `dc10c00dc987bdb1c1f1e8360567b3aa859921f741e5e62119f172ba5fe363bb`.
- Input: 224 by 224 RGB, NCHW, `ripecheck-preprocess-v1`, mean
  `[0.485, 0.456, 0.406]`, standard deviation `[0.229, 0.224, 0.225]`.
- Output order: `firm`, `breaking`, `ready`, `overripe`; temperature
  `0.7949842482283117`, confidence threshold `0.6`. Lower-confidence output abstains.
- Training source: `94cfef7195983f25ce161f3ae3982d517e844aea`.
  Windows, Python 3.13.12, PyTorch 2.15.0+cu132, RTX 3060, CUDA AMP.

Weights and images remain local; neither is committed or uploaded. No active-model
slot is written.

## Data, labels and attribution

Xavier, P., Rodrigues, P., Silva, C. L. M. (2024), *'Hass' Avocado Ripening Photographic
Dataset*, Mendeley Data V1,
[doi:10.17632/3xd9n945v8.1](https://data.mendeley.com/datasets/3xd9n945v8/1),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Modifications: fruit crops, resizing and training augmentation. See the
[data card](2026-11-04-hass-v1-data-card.md) for provenance and importer limitations.

The source visual/tactile ripening index maps 1 to firm, 2 to breaking, 3+4 to ready,
and 5 to overripe. These are not measured days-to-ready or food-safety labels.
Inherited class descriptions containing days do not establish day forecasts.

Fruit-level split: 7,808 training photos / 230 fruits; 1,710 validation photos / 47
fruits; 5,192 test photos / 201 fruits. Ambient-storage session `Tam` is held out from
train and validation. All images of each fruit stay in one split. Manifest SHA-256:
`b8e801cda68bb98fbd21d2fd891e524562a870e4d0bcd6561566e70ed5e16b04`.

## Observed studio performance

Values below are copied from `ml/runs/hass-v1/eval/report.json`. Uncertain predictions
count as wrong in strict metrics. Confidence intervals use fruit-level bootstrap;
the baseline comparison uses 1,000 paired fruit resamples. One test look was used.

| Metric | Value |
| --- | --- |
| Strict macro recall | 0.7025260289942151 |
| Strict macro recall 95% CI | [0.6873878898361198, 0.7171476250673448] |
| Strict accuracy | 0.7072419106317411 |
| Strict accuracy 95% CI | [0.6913414770170608, 0.7230430856534178] |
| Coverage | 0.9062018489984591 (487 uncertain, 4,705 covered) |
| Covered accuracy | 0.7804463336875664 |
| Covered macro-F1 | 0.7674757355941346 |
| Covered ECE | 0.08862310207202428 |
| Covered severe error rate | 0.0 |
| Colour baseline strict macro recall | 0.7176898334767999 |
| Delta versus colour baseline | -0.015163804482584808 |
| Delta 95% CI | [-0.029513892127716195, 0.00024719320369018683] |
| One-sided p | 0.973026973026973 |
| Browser/Python argmax agreement | 1.0 (5,192/5,192 photos) |
| Maximum absolute probability difference | 1.6482840314913094e-05 |
| Browser/Python status mismatches | 0 |

The gate fails strict recall CI lower bound (required at least 0.70), covered ECE
(required at most 0.08), and significance versus colour (delta CI lower bound must
exceed zero). All other gate rows pass. Thresholds and label mapping were not changed.
Zero observed severe errors is not a safety guarantee.

## Intended use and missing coverage

Local research and evaluation of studio Hass stage classification only. Candidate mode
labels output as unvalidated. There is no evidence for food safety, readiness by a
specific day, internal defects, unfamiliar cultivars, negative objects or retail scenes.
Inference assumes an avocado fills the crop. There is no trained avocado-presence gate,
bounding-box detector or segmentation model; the app uses the reticle/manual crop.

The source is one cultivar/batch photographed with a DSLR and controlled background.
Unseen studio storage is not an unseen phone domain. The phone field set, physical
iPhone/Safari and Android/Chrome camera checks, phone latency, memory, battery and thermal
performance remain **unverified**. Browser parity on desktop Chromium establishes
implementation agreement on these photos only.

For a local phone trial, copy this directory's files into
`web/public/models/candidate/`, run `npm --prefix web run phone -- --mode evaluation`,
and open the printed HTTPS LAN URL with `?mode=evaluation`. Follow
[PHONE_TESTING.md](../PHONE_TESTING.md); retain the unvalidated-output label. Field
captures need measured ground truth under [DATA_PROTOCOL.md](../DATA_PROTOCOL.md).
