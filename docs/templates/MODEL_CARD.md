# Model card: <modelId> <version>

> Numbers in this card must be copied from `report.md`, with its CI and test-set hash. If any field is unknown, write "unknown".

| Field | Value |
| --- | --- |
| Kind | candidate / released |
| Task / classes (ordered) | |
| Architecture, input size, ONNX size | |
| Pretrained weights | e.g. torchvision ImageNet, or none |
| Training data | Link to data card; manifest sha256 |
| Preprocessing | ripecheck-preprocess-v1, mean/std |
| Calibration | temperature T = ; validation ECE |
| Decision threshold | `minConfidence` = (chosen on validation) |
| Evaluation report | path, date, test-set sha256 |
| Strict macro recall (95% CI, fruit bootstrap) | |
| Coverage / severe error rate / ECE | |
| Browser ↔ Python parity | |
| Field sessions (L5) | devices, n fruits, result, or "not run" |
| Intended use | Educational estimate of ripeness stage from one photo of one fruit |
| Out of scope | Food safety, spoilage or mould detection, cultivars not in training data, multiple fruits per photo |
| Known failure modes | |
