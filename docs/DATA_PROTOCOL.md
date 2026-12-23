# Data protocol: ground truth for avocado ripeness photos

Status: **proposed, not yet executed.** No real images have been collected for this repository. This protocol is new work (2026-11); it does not reuse or describe the 2023 dataset (see [PROVENANCE](PROVENANCE.md)).

## The core problem

Ripeness is not a property you can label by looking at a photo. A human labelling photos by eye only teaches a model to copy that human's guess. Ground truth has to come from a **measurement taken after the photo**.

The cheapest honest way to get it is **backward labelling from a time series**:

1. Buy a batch of firm avocados and give each one an ID.
2. Photograph every fruit every day under the capture protocol below.
3. Measure firmness every day with a **non-destructive** method (see *Firmness* below). A penetrometer punctures the flesh, so it is **not** a daily method.
4. Record each fruit's **eating window** as two separate observations:
   - **`ready_date`:** the first day its firmness reaches the owner's documented *ready* threshold.
   - **`ready_end_date`:** the last day it is still good to eat, i.e. before it passes the documented *too soft* threshold or shows external decay.
   A fruit can stay ready for several days. Don't assume "overripe" begins the day after `ready_date`.
5. **Cut each fruit once**, at or after the end of its window. Record internal quality separately in `cut_check`: flesh colour, browning, vascular streaking, bruising. Internal defects are a quality outcome of their own, not a ripeness stage. A ripe fruit can still be bad inside.
6. Label each photo from its measured days:
   - `days_to_ready = ready_date − photo_day`, negative once the window has started;
   - `days_past_window = photo_day − ready_end_date`, positive only after the window has ended.

One fruit yields roughly 5–10 labelled photos across all stages, and the labels come from measurement rather than opinion. `ml/configs/labels.toml` and `manifest.derive` map them to the four proposed stages:

| Stage | Rule |
| --- | --- |
| `firm` | `days_to_ready` ≥ 3 |
| `breaking` | 1 ≤ `days_to_ready` < 3 |
| `ready` | inside the measured eating window (`days_to_ready` ≤ 0 and `days_past_window` ≤ 0), or `days_to_ready` within 1 day before it |
| `overripe` | `days_past_window` > 0 |

If `days_past_window` is unknown (an older or third-party manifest), the code falls back to approximating the window as ±1 day around `ready_date`, so `overripe` = `days_to_ready` ≤ −1. That fallback is coarser; prefer measuring `ready_end_date`.

These thresholds are owner decisions; change them before collecting data, not after looking at results.

## Equipment and records

- **Firmness.** Use a **non-destructive** method for the daily readings, and write down the instrument, probe, measurement position and both thresholds (*ready* and *too soft*) before collection starts.
  - **Suitable daily methods:** a fruit durometer, or a flat-plunger compression test to a small fixed deformation. Confirm in the instrument's documentation that it does not damage the fruit at your settings. Measure at the same two marked-off positions (equator, opposite sides) each day.
  - **Penetrometer** (Magness–Taylor style plunger): punctures the flesh, so use it **only on the day you cut the fruit**, as a destructive reference reading.
  - Take thresholds from postharvest literature or a pilot batch, and record the source in the data card.
  - **No instrument:** a standardised hand-squeeze scale is a documented weaker fallback. Record `firmness_n` empty and note the scale in the session notes.
- **Identity without leakage.** Never mark the fruit itself; a sticker in the photo becomes a shortcut feature. Use tray positions, numbered cups outside the crop, or a photo of an ID card taken *before* each fruit's shots.
- **Metadata per photo.** Fill the manifest columns:
  - `sample_id`, `image_path`, `fruit_id`, `session_id`, `captured_at`
  - `device`, `lighting`, `cultivar`
  - `days_to_ready`, `days_past_window`, `firmness_n`, `cut_check`
  - `source`, `license`
- **Storage conditions.** Room temperature, refrigeration and ethylene exposure change ripening speed. Record them in the session notes.

## Capture protocol (per fruit, per day)

- **Shots.** Three shots, rotating the fruit about 120° between them, through the RipeCheck app (or the phone camera at default settings), with the fruit filling about 60–80% of the guide.
- **Lighting.** Vary lighting **within each day** (window daylight, warm LED, cool overhead) rather than across days. If lighting changes systematically with the day number, a model can learn the lighting instead of the fruit.
- **Devices.** Use at least two phone models from different manufacturers, and use every device on every stage.
- **Backgrounds.** Vary them, but independently of ripeness stage.
- **Colour reference.** Optionally include a grey card in some sessions. It is useful for later colour-constancy experiments; keep it out of the crop used for training.
- **Privacy.** Strip GPS EXIF before storing. No people or faces in the frame.

## Coverage targets

The release gate (`ml/configs/release_gate.toml`, proposed) asks for at least **30 distinct fruits per stage in the test split**, plus at least one capture session absent from training. Because every fruit passes through several stages, that implies on the order of 40–60 test fruits. With 70/15/15 splits, total collection is on the order of a few hundred fruits over several batches.

These are planning estimates, not requirements derived from a power analysis. The owner should revisit them after a pilot batch.

**Cultivar matters.** Hass skin darkens as it ripens; Fuerte, Reed and Bacon largely do not. Either restrict v1 to one cultivar and say so in the app, or record `cultivar` and evaluate each cultivar separately. Do not pool cultivars and report one number.

## Splits and leakage rules

- **Split by `fruit_id`.** `ripecheck-ml split` hashes fruit ids, so all photos of one avocado land in the same split. `ripecheck-ml validate` fails on leakage.
- **Hold out whole sessions.** Use `--holdout-session` for a whole device, kitchen or store batch, so the test set measures generalisation rather than memorised conditions.
- **Freeze the test split before training.** Record its sha256; the evaluation report repeats it. Never tune thresholds, temperature or augmentation on the test split.
- **Keep a separate external test set.** If test images are added later, add them as a new, separately reported set.

## Contributions from other people

Community photos multiply coverage, but only with consent and ground truth. Accept contributions only through a documented flow with:

- an explicit licence (for example CC BY 4.0) recorded per image in `license`;
- a statement that the contributor took the photo;
- a ground-truth method;
- EXIF GPS stripped.

Photos without measured ground truth can still be used for *unlabelled* purposes, such as out-of-distribution or "is this an avocado?" checks. They must never be labelled by eye and mixed into the stage labels.

**Do not scrape images.** The project brief excludes scraped datasets, and they carry unknown licences and no ground truth.

## Deliverables for each collected dataset

1. `manifest.csv` that passes `ripecheck-ml validate --check-sessions`.
2. A data card ([template](templates/DATA_CARD.md)) covering: who collected it, when and where; cultivars; devices; lighting; firmness method and threshold; storage; licences; known gaps.
3. The frozen test-split hash, stated in the data card before any model is trained on the data.

## Field captures with the app

This is how the phone-domain **test set** is built. It is the evidence that decides whether
a model may be released, because it is the domain users have. Train/val data can come from
the Hass studio dataset; the test should come from phones.

1. **Label fruit without marking it.** Number cups, tray slots or bags (`A01`, `A02`, …).
2. **Capture each fruit 1–3 times per session** in the app: Settings → Field log on, type the
   fruit id, shoot inside the square, save the photo when asked.
   - **Vary** stores, kitchens, lighting, phones and backgrounds across sessions, but not
     systematically with ripeness.
   - **In a store:** photograph fruit you then buy, so you can measure it later. Shelf photos
     of fruit you don't buy have no ground truth and cannot be test samples.
3. **Track the eating window.** Keep the fruit at home and measure firmness daily
   (non-destructively). Record `ready_date` (first day at the ready threshold) and
   `ready_end_date` (last day still good to eat). Cut it once at or after the end of the window,
   and record internal quality in `cut_check`.
4. **Export.** Export the field log (`ripecheck-field-log-<date>.jsonl`) and copy the saved
   photos into one folder.
5. **Write `ground-truth.csv`:**

   ```csv
   fruit_id,ready_date,ready_end_date,firmness_n,cut_check,cultivar
   A01,2026-11-09,2026-11-12,11.8,ok,Hass
   A02,2026-11-06,2026-11-07,9.5,brown-spots,Hass
   ```

   Both dates are calendar days in your local time; `firmness_n` is the destructive reading
   taken at the cut. `ready_end_date` is optional but recommended: without it, the import
   falls back to the ±1-day window. To override a single capture, add a row with `sample_id`,
   `days_to_ready` and optionally `days_past_window`.
6. **Import:**

   ```bash
   cd ml
   uv run ripecheck-ml datasets import-field --log ~/Downloads/ripecheck-field-log-*.jsonl \
     --images ~/Downloads/ripecheck-photos --ground-truth ground-truth.csv --tz -05:00 \
     --out data/field/phone-v1
   ```

   `--tz` is your UTC offset, used to turn capture timestamps into local calendar days.
7. **Run `hass-plus-field-v1`.** It trains on Hass and tests on `data/field/phone-v1`. The
   release gate's per-class fruit minimum applies to this set, so plan for at least 30
   fruits per stage over time.

Field photos are personal data of a sort (your kitchen, your shop). They stay in
`ml/data/` (git-ignored) and are never uploaded by the app or the pipeline.
