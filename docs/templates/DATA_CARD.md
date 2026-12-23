# Data card: <dataset name>

> Fill in every field before training. Write "unknown" rather than leaving a gap.

| Field | Value |
| --- | --- |
| Dataset id / version | |
| Collected by, dates, location (city level) | |
| Purpose | Ripeness-stage research for RipeCheck (not food-safety) |
| Cultivar(s) | |
| Fruit count / photo count | |
| Devices (model, OS, app or camera) | |
| Lighting conditions | |
| Storage conditions (temp, fridge, ethylene) | |
| Ground-truth method | Firmness instrument, probe, location; ready threshold (N) and its source; cut-check rubric |
| Label config | `ml/configs/labels.toml` sha256: |
| Splits | Method, hold-out sessions, **test-split sha256 (frozen before training)** |
| Licence(s) and consent | Per-image `license` column; contributor statement |
| Privacy | EXIF GPS stripped: yes/no; people in frame: none |
| Known gaps and biases | e.g. single store, single cultivar, winter only |
| Synthetic? | false |
