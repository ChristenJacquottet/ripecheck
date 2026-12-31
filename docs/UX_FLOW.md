# User flow and experience

**Goal:** a shopper holds up one avocado, and within a few seconds gets a plain, honest answer they can act on, or a concrete reason why the app can't tell.

**Two audiences, one app:**
- **Shoppers** see the plain answer.
- **Testers** (Settings → *Tester details*, *Debug overlay*, *Field test mode*) see the raw model scores, crop numbers and quality metrics, and can log ground truth.

This document is the spec. Status markers:
- ✅ built and tested in a browser (Chromium with a fake camera; not yet on real phones);
- 🟡 built, but its thresholds or behaviour still need measuring on field data;
- ⏳ not built.

## The flow

```mermaid
flowchart TD
    A["Start screen<br/>Point at one avocado"] -->|Scan an avocado| B["Permission prompt"]
    B -->|denied / no camera| U["Camera unavailable → Upload photo"]
    B --> C["Full-screen scanner<br/>square = analysed area"]
    C --> Q{"Photo quality OK?"}
    Q -->|no| H["Live hint: more light / avoid glare /<br/>hold still / point at one avocado"]
    H --> C
    Q -->|yes| S{"Same confident reading<br/>3 times in a row?"}
    S -->|not yet| C
    S -->|yes, auto-capture on| R["Answer card"]
    C -->|tap shutter| R
    R -->|Check the other side| C2["Scanner, view 2 of 2"] --> R2["Combined answer<br/>'Based on 2 views'"]
    R -->|New scan| A
```

| Step | What the user sees | Status |
| --- | --- | --- |
| **Start** | "Point at one avocado" inside a dark viewfinder, with *On-device · never uploaded* above it. *Scan an avocado* sits at the bottom, between upload and camera-flip buttons. On a laptop, a QR code for the phone comes first, with *Continue on desktop anyway*; sample links skip it. No blocking first-run modal. When no validated model is available (default mode), a note says so **before** the first scan, so "No ripeness model yet" is never a surprise. | ✅ |
| **Permission** | "Waiting for camera permission…" with *Cancel* / *Upload*. Denial leads to *Camera unavailable* with *Upload a photo instead* / *Start over*. A camera that fails to start shows "The camera didn't start" with *Try the camera again* / *Upload photo*. | ✅ |
| **Scanner** | Rear camera, full screen on phones. Rounded square with corner brackets; only the pixels inside it are analysed. Torch where supported, front/rear switch, upload, settings. | ✅ |
| **Live reading** | Chip under the square: stage + %, always tagged *Simulated*, *Unvalidated* or *Estimate*. Brackets turn green when steady. | ✅ |
| **Quality hints** | Too dark → "Too dark — find more light". Glare → "Too bright — avoid glare". Blur → "Hold still". Nothing in the square → "Point the square at one avocado". | 🟡 heuristics |
| **Auto-capture** | A "Hold steady" progress bar fills; once the same confident class is read 3 times in a row with good quality, it captures, vibrates (Android) and analyses. Off switch in Settings. | ✅ 🟡 untuned |
| **Answer card** | One headline, one next step and the provenance tag (copy below). Hass note. *Show details* opens the raw scores, colour readout and quality metrics (open by default in tester mode). On phones the card comes first, above the photo. Next step after an answer: *New scan* (primary) or *Analyse again* (secondary). Details explain the confidence threshold (a tick on each score bar) and that a score is not a measured chance of being right. | ✅ |
| **Second view** | *Check the other side* reopens the scanner labelled "Other side · view 2 of 2". The answer card then averages both views and says "Based on 2 views". | ✅ 🟡 unvalidated |
| **Adjust** | Drag the square, keyboard arrows, or exact numbers, then *Analyse*. *Start over* discards the photo. Editing the crop clears the shown answer. | ✅ |
| **Field test** | Fruit ID, then an optional "does it yield to gentle pressure?" answer (*Not checked* by default; logged only), then *Log + save photo*. Inputs lock once saved, so what is on screen is what was logged. A chip shows the view number. Export from Settings. | ✅ |
| **Upload error** | "Couldn't read that photo" with the specific reason, *Choose another photo* / *Start over*. Nothing was analysed or uploaded. | ✅ |

## Answer copy

Presentation only. The model's outcome (status, scores) is never changed, so evaluation and the field log always see the raw result. See `web/src/inference/plain.ts`.

| Situation | Headline | Next step |
| --- | --- | --- |
| `firm` | Not ready yet | Give it 3 or more days at room temperature. |
| `breaking` | Almost there | Likely ready in about 1–2 days. Check again tomorrow. |
| `ready` | Ready to eat | Enjoy it today, or put it in the fridge to slow ripening. |
| `overripe` | Past its best | Use it soon, and check the flesh when you cut it. |
| Below the model's confidence threshold | Hard to tell | Try the other side or better light. A gentle press near the stem also helps: a slight give usually means ready. |
| Confident, but the photo was dark/glary/blurry | Hard to tell | The specific quality guidance, which overrides the stage |
| No validated model | No ripeness model yet | RipeCheck won't guess without a validated model. Your photo stayed on this device. Plus the generic hand check (press gently near the stem; a slight give usually means ready), labelled as such, not as a result. |
| Error | Couldn't analyse this photo | Analyse again, or adjust the square around the fruit. |
| Non-ripeness model (synthetic fixture) | The model's own label | Output of a test model — not an assessment of this fruit. |

Every answer from a model carries its tag (*Simulated*, *Unvalidated* or *Estimate*) and "not food-safety advice". The day ranges in the copy restate the stage definitions in `ml/configs/labels.toml`; they are not a days-to-ready prediction.

## Accessibility and responsive rules

- Every primary action is at least 44 px tall on phones; paired actions stack full width below `sm` and sit side by side above it (guarded by an e2e test on desktop and Pixel 7 sizes).
- Keyboard focus is always visible: a solid ring in the theme's `--ring` colour on buttons, switches, links, disclosures and the crop frame.
- Choice chips (scan rate, firmness) are native radio groups: Tab enters once, arrow keys change the choice.
- On phones (below `md`) the full-screen scanner is a modal dialog:
  - focus moves into it on open;
  - the page behind is `inert` and does not scroll;
  - Escape cancels the scan, unless the settings sheet is open.
- When a step change removes the focused control, focus goes to the next step's main control: *Scan an avocado*, *Analyse*, the answer headline, or the error's primary action. Focus the user placed elsewhere is never moved. These rules are guarded by e2e tests at 320 × 568.
- The live scanner announces changes of meaning (hint, stage, status) through one polite status region, never the percentage that updates several times a second.

## Heuristics that need field data

All of these are visible in the debug overlay and result details so they can be tuned from field-log captures. Change them only with evidence.

- **Photo quality** (`web/src/capture/quality.ts`). The crop is reduced to a 96×96 grey grid, then:
  - too dark if mean luma < 45;
  - too bright if mean luma > 215, or more than 25% of the grid is near white;
  - nothing to analyse if contrast (σ) < 6;
  - blurry if Laplacian variance < 12.

  These are first guesses checked only on synthetic images. They may misjudge smooth dark Hass skin under store lighting.
- **Steadiness:** 3 consecutive readings with the same confident class and no quality issue. At the *Balanced* rate that is about 1.2 s.
- **Two views:** an unweighted average of probabilities, with the confidence threshold re-applied. To validate it, compare single-view and combined accuracy per fruit on the field set (records carry `view_index`).
- **Firmness answer:** logged in the field log (`firmness_answer`) and **not used** in the answer, until an evaluation shows it helps.

## Phases

- **Phase A: now, no new model** ✅
  - quality hints;
  - plain answers;
  - auto-capture;
  - two-view scans;
  - shopper and tester presentation;
  - inline onboarding;
  - Hass note;
  - firmness question in field mode.
- **Phase B: needs the avocado detector** ⏳ ([TRAINING_PLAN.md](TRAINING_PLAN.md) phase 2):
  - an outline that finds the avocado and follows it;
  - lock-on to the fruit nearest the centre, stable across frames, with tap to choose when several are visible;
  - auto-crop to the detected fruit instead of the fixed square;
  - "lost it" → back to searching rather than switching fruit.
- **Phase C: needs the phone field set** ⏳:
  - calibrated wording thresholds;
  - days-until-ready ("ready in about 2 days, 1–3") once a regression model passes evaluation;
  - a measured second-view and firmness fusion;
  - a variety picker if non-Hass data exists.
- **Not planned without evidence:** internal browning or "safe to eat" claims, exact day counts, varieties other than Hass.

## Measures of a good experience (to collect on real phones)

- Time from *Scan an avocado* to answer, and how often it ends in "Hard to tell".
- Auto-captures on a poor frame (false locks), and manual captures because auto never fired.
- Abandonment at the permission prompt.
- Live-scan latency and the phone's temperature after 2 minutes (debug overlay).
- The headline claim to test: **do people pick better avocados with RipeCheck than without it?** Run a blinded comparison once a model passes the gate on phone data ([EVALUATION.md](EVALUATION.md), L5–L6).
