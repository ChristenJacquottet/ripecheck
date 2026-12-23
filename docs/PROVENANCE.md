# Provenance

Prepared 2026-10-29 from portfolio commit `b7b84b3f3ff11abb35ca3214d99d236e038e11a5`:
- `content/projects/avocado-ripeness-detector.mdx`
- The owner's private evidence-and-release research note of 2026-10-29 (evidence status only; not copied).

Historical context: Christen's March 2023 experiment combined React camera capture, canvas white-balance/hue calculations and attempted TensorFlow.js integration. The historic screenshot shows a camera prototype. A saved training transcript records 336 training images and 96 validation images in two classes, ten epochs and final logged validation accuracy 0.9583. This number describes that old log only; dataset provenance, independence of splits, class mapping, weights and field performance are not established here.

The browser integration remained unfinished. Different source snapshots interpret predictions differently. The model export and class mapping were not recovered. The historical Windows directory named in the transcript was absent at the checked path on 2026-10-29; the bounded search does not prove no archive exists elsewhere.

No historical code, model, training images, screenshot or raw source document is part of the released project on `main`. The proposed implementation is new work dated separately. Synthetic test cases below are software-interface examples and are never training/evaluation evidence. Do not transfer the historic 0.9583 figure into badges, benchmark results or the new app's marketing.
