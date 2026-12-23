# Data card: 'Hass' Avocado Ripening Photographic Dataset

This card preserves the import snapshot from
`ml/data/external/hass-mendeley/DATASET_CARD.md`. The owner accepted CC BY 4.0 use with attribution,
the 3+4 to ready mapping, and unchanged research gate thresholds before training. The
landing page identifies CC BY 4.0 and states that Creative Commons terms apply to open
access content. The historical "Owner check" prompt below is preserved from the importer;
it is resolved for this run, not a pending approval. This training additionally uses
augmentation; originals remain local and unmodified. These permissions do not establish
food safety or phone-domain performance.

synthetic: false

| Field | Value |
| --- | --- |
| Source | https://data.mendeley.com/datasets/3xd9n945v8/1 (DOI 10.17632/3xd9n945v8.1) |
| Licence | CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/ |
| Citation | Xavier, P., Rodrigues, P., Silva, C. L. M. (2024). 'Hass' Avocado Ripening Photographic Dataset. Mendeley Data, V1. https://doi.org/10.17632/3xd9n945v8.1 |
| Attribution (use in models/apps) | Images: 'Hass' Avocado Ripening Photographic Dataset, Xavier, Rodrigues & Silva (CBQF Porto), Mendeley Data V1, doi:10.17632/3xd9n945v8.1, CC BY 4.0. Cropped and resized for training. |
| Fetched | 2026-11-04T01:34:35+00:00 · zip sha256 `fb14c3d8c6fb59a20bffb579a5fe97c7eba7030f4420882e8a75b575ff0c5bb6` |
| Cultivar | Hass only |
| Capture | Canon EOS 60D studio; studio lightbox 5500K; matte white background; 800×800 JPEG |
| Views | two photos per fruit per day (sides a/b) |
| Storage groups (session_id) | T10: 8866 photos / 192 fruits, T20: 2920 photos / 143 fruits, Tam: 2924 photos / 143 fruits |
| Rows imported | 14710 photos, 478 fruits |
| Provided stage counts | 1: 3568, 2: 2228, 3: 2756, 4: 3294, 5: 2864 |
| Label mapping (owner decision) | {'1': 'firm', '2': 'breaking', '3': 'ready', '4': 'ready', '5': 'overripe'} |
| Ground truth | **Visual/tactile Ripening Index assigned by the dataset authors.** No firmness instrument or cut test. |
| days_to_ready | informational: ready day = first day at stage ≥ 3 |
| Crops | automatic square box around the fruit (border-median background subtraction, 12% margin) |

## Known limits

- Studio domain: uniform light background, controlled 5500 K light, one DSLR. Phone photos in a
  store look different; results on this dataset are **not** evidence about phone use.
- Labels are categorical and human-assigned (labeller count/agreement not published).
- `session_id` is the storage group (T10 = 10 °C, T20 = 20 °C, Tam = ambient). Holding one out
  tests a different ripening regime, not a different camera.
- 12 spreadsheet rows have no image file and were skipped; 0 images fell back to the default centre crop (no clean bounding box); 204 rows belong to fruits that never reached stage >= 3 (days_to_ready left empty).

## Owner check

The Mendeley site footer says 'All rights are reserved, including those for text and data mining, AI training'. That is site-wide boilerplate; the dataset's own licence field is CC BY 4.0 (permits any use with attribution). Owner: confirm you are comfortable relying on the dataset licence (ml/configs/owner-approvals.toml: hass_license_accepted).

Skipped rows (no image file): Tam_d02_052_a_2, Tam_d02_052_b_2, T10_d04_065_a_3, T10_d04_065_b_3, T10_d02_072_a_1, T10_d02_072_b_1, T20_d02_141_a_2, T20_d02_141_b_2, T20_d03_192_a_1, T20_d03_192_b_1, T20_d03_212_a_2, T20_d03_212_b_2
