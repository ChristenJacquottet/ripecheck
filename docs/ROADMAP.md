# Roadmap and recommendations

Opinionated, ordered by impact. "Owner" items are decisions only Christen can make.

## 1. What blocks real usefulness (do first)

1. **Test on real phones** (owner + agent). Training on the Mendeley *'Hass' Avocado Ripening Photographic Dataset* is done, and the best model failed the gate ([RESEARCH.md](RESEARCH.md)). The remaining bottleneck is a **phone-domain test set** with ground truth: capture it with the app's field test mode ([PHONE_TESTING.md](PHONE_TESTING.md)). Studio-to-phone transfer is the main risk.
2. **Keep the thresholds fixed** (owner). The release gate and the Hass stage mapping were approved on 2026-11-03, before the first test look (`ml/configs/owner-approvals.toml`). Review the field-data stage boundaries in `ml/configs/labels.toml` before collecting phone data, so nobody can say they were tuned to the results.
3. **Publish the demo** (owner). Enable Pages and run the `Deploy demo to GitHub Pages` workflow by hand (pushes to `main` only build and check the site). Even the "Model unavailable" build, with its sample gallery, is a credible, privacy-respecting camera tool people can try in 5 seconds. A Pages site can be public even while the repository is private, so this is a deliberate step.
4. **License a dataset you publish** (owner). The code is MIT ([LICENSE](../LICENSE)); CC BY 4.0 suits any avocado photo set you release.

Research results so far and the prioritised list of future experiments: [RESEARCH.md](RESEARCH.md#future-tests).

## 2. Product and engineering improvements

- ✅ **Done (2026-11):**
  - full-screen live scanner with a reticle crop, live smoothed results, torch and auto-analyse;
  - settings sheet and debug overlay;
  - field test mode with a local JSONL log and photo save;
  - installable web-app manifest and icons;
  - `npm run phone` HTTPS LAN server.
- ✅ **Done (2026-12):**
  - sample gallery: five procedurally drawn avocados through the real pipeline, with a step-by-step walkthrough;
  - inference in a Web Worker (booted from a `blob:` module so the page's CSP binds it), with a main-thread fallback;
  - offline service worker: precached shell, runtime and model cached after first use;
  - no production sourcemaps; 320 px layout without sideways scrolling (Chromium and WebKit);
  - MIT licence.
- **Avocado detection.** Today the user aims the square; the model doesn't find the fruit. See the detector phase in [TRAINING_PLAN.md](TRAINING_PLAN.md).
- **"One avocado?" gate.** A small object or out-of-distribution check before staging, so a banana gets *uncertain*.
- **Days-to-ready output** (ordinal regression with an interval). "Ready in about 2 days (1–3)" is more useful than "breaking".
- **Bundle size.** Switch zod to `zod/mini` (the main chunk is about 147 kB gzip), and consider WebGPU or WebNN execution providers with WASM fallback.
- **Camera UX.** Tap-to-focus where supported (`applyConstraints`), a blur/exposure warning before capture, multi-shot averaging, haptics on iOS (not exposed to the web).
- **Automated capture-path evaluation.** Feed held-out images through the fake camera (Y4M) at scale.
- **i18n.** Spanish first: Mexico is the world's largest avocado producer.

## 3. Making it easy to try and to share

What makes ML repos get starred and shared is **a demo link that works on a phone in under 10 seconds, plus one striking, honest visual.** Concretely:

1. **Live demo link** at the top of the README (Pages, above).
2. **A 15-second screen recording or GIF** of camera → crop → result on a real phone, with a real avocado, once a real model exists. Until then, use the simulation mode with its label visible. Never cut the label out.
3. **Lead with the angle that is rare: honest ML.** This repo shows:
   - a model that refuses to answer without evidence;
   - a release gate;
   - browser↔Python parity;
   - fruit-level bootstrap CIs;
   - a ground-truth protocol.
4. **Open the data effort.** A "photograph avocados for science" kit (protocol, sheet, licence) turns readers into contributors. A small, well-documented, permissively licensed **avocado ripeness time-series dataset** with measured firmness would be useful in its own right, and cited.
5. **Repository basics.** A social preview image built from `docs/screenshots`, a few `good first issue` labels (i18n strings, a torch toggle, a Firefox e2e project), and a CONTRIBUTING.md once contributions are accepted.

## 4. Where to look in the code

| Topic | Where |
| --- | --- |
| Product and UX engineering for messy hardware | `web/src/capture/`, `docs/screenshots/` |
| Typed contracts across languages | `web/src/inference/metadata.ts` → `contracts/` → `ml/ripecheck_ml/contract.py` |
| ML engineering and MLOps | `ml/` pipeline, `Makefile smoke-pipeline`, CI pipeline job |
| Evaluation rigour | `docs/EVALUATION.md`, `ml/ripecheck_ml/evaluate.py`, release gate |
| Privacy by design | CSP `connect-src 'self'` that also binds the inference worker, network e2e tests, no-model build makes zero model requests |
| Testing strategy | 214 unit, 47 browser (Chromium) and 167 Python tests; golden vectors; fake camera; WebKit run |
| Research honesty and provenance | `docs/PROVENANCE.md`, refusal states, synthetic banners |
