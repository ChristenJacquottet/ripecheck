# 'Hass' Avocado Ripening Photographic Dataset (Mendeley Data, 2024)

**Registry:** [`ml/datasets/hass-mendeley.toml`](../../ml/datasets/hass-mendeley.toml).
**Importer:** `ripecheck-ml datasets fetch|import hass-mendeley`.

## Source and licence

- **Title:** 'Hass' Avocado Ripening Photographic Dataset, version 1. Published
  2024-02-27. DOI [10.17632/3xd9n945v8.1](https://doi.org/10.17632/3xd9n945v8.1).
- **Authors:** Pedro Xavier, Pedro Rodrigues, Cristina L. M. Silva (Centro de Biotecnologia e
  Química Fina, Porto). Funded by FCT, UID/Multi/50016/2020.
- **Licence:** **CC BY 4.0**, according to the dataset's licence field in the Mendeley API
  (`data_licence.short_name`). Credit is required; the authors ask to be cited.
- **Owner check:** the Mendeley website footer says "All rights are reserved, including those
  for text and data mining, AI training". That is site-wide boilerplate and conflicts with the
  dataset's CC BY 4.0 field. The owner records the decision in
  `ml/configs/owner-approvals.toml` (`hass_license_accepted`).
- **Attribution carried into every model trained on it** (`model.json` → `provenance.notes`):
  "Images: 'Hass' Avocado Ripening Photographic Dataset, Xavier, Rodrigues & Silva (CBQF
  Porto), Mendeley Data V1, doi:10.17632/3xd9n945v8.1, CC BY 4.0. Cropped and resized for
  training."

## What was observed (sandbox, 2026-11-04)

- **API:** `GET https://data.mendeley.com/public-api/datasets/3xd9n945v8?version=1` returned
  200. The file listing is paginated (`content-range: items 0-999/14710`). The full archive
  comes from `https://data.mendeley.com/public-api/zip/3xd9n945v8/download/1`, which
  redirects to S3. Plain Python requests need a descriptive User-Agent: the default one got
  403.
- **Archive:** 418,384,370 bytes, sha256
  `fb14c3d8c6fb59a20bffb579a5fe97c7eba7030f4420882e8a75b575ff0c5bb6`, 14,711 entries:
  - `Hass Avocado Ripening Photographic Dataset/Avocado Ripening Dataset.xlsx`, sha256
    `f8abeaba…69b51a7`, matching the API's per-file hash;
  - `Hass Avocado Ripening Photographic Dataset/Avocado Ripening Dataset/*.jpg`: 14,710
    images, 800×800 RGB, no ICC profile, no EXIF orientation.
- **Filenames:** `<group>_d<day>_<sample>_<side>_<stage>.jpg`, e.g. `T20_d03_001_a_2.jpg`.
  Groups are `T10`, `T20` and `Tam` (ambient).
- **Spreadsheet:** one sheet, `DATABASE`, with 14,722 data rows and columns `File Name`,
  `Time Stamp` (local, `YYYY-MM-DD HH:MM:SS`), `Storage Group`, `Sample`,
  `Day of Experiment` and `Ripening Index Classification`.
  - 12 rows have no image file and are skipped by the importer: `Tam_d02_052_a/b`,
    `T10_d04_065_a/b`, `T10_d02_072_a/b`, `T20_d02_141_a/b`, `T20_d03_192_a/b`,
    `T20_d03_212_a/b`.
  - The filename stage, day and sample agree with the columns in every row.
- **Fruit and photo counts:** 478 fruits, sample numbers unique across groups. Photos per group:
  T10 8,870, T20 2,926, Tam 2,926 (of the 14,722 spreadsheet rows).
- **Stage counts (spreadsheet rows):** 1: 3,572; 2: 2,234; 3: 2,758; 4: 3,294; 5: 2,864.
- **Capture:** a lightbox studio on a uniform light grey/white background, with the fruit
  centred at about 60–70% of the frame height.

## How the importer maps it

| Manifest column | Value |
| --- | --- |
| `fruit_id` | `hass-<sample>`. All photos of a fruit stay in one split. |
| `session_id` | Storage group (`T10`, `T20`, `Tam`). `hass-v1` holds out `Tam` as the unseen test session. |
| `captured_at` | Spreadsheet time stamp (local wall clock) |
| `crop_*` | Automatic square box around the fruit: border-median background subtraction, 12% margin. All 14,710 images got a box; none fell back to the default. |
| `provided_stage` → `label` | 1→firm, 2→breaking, 3→ready, 4→ready, 5→overripe. This is an **owner decision**; the alternative is 3→breaking. |
| `days_to_ready` | Informational: day − first day the fruit reached stage ≥ 3. Empty for the 204 photos of fruit that never reached stage 3. |

## Limits

- **Ground truth is a human visual/tactile index.** No firmness instrument or cut test is
  reported, and labeller count and agreement aren't published.
- **Studio domain.** One DSLR, controlled 5500 K light, plain background. Results on its test
  split say nothing about phones in shops. Training adds background replacement and
  photometric augmentation to narrow the gap. The phone field set measures it.
- **One cultivar (Hass) and one origin.** The fruit came from a single batch, 3 days
  post-harvest.
