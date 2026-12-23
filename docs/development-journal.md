# RipeCheck development journal

This journal records how the project changed and the evidence behind each decision. The changelog remains the place for release notes.

## How to add an entry

Add a dated entry after a material change, a meaningful failed experiment, or a verified delivery. Use the event date and include a time zone if a time matters. Record the problem and decision, the before and after, the tested revision or artifact checksum, the exact result and its limits. Link to existing images, GIFs, video or reproducible commands. For media, add a short caption, the scenario and relevant version, the original source or path, and who can share it. For a comparison, match the scenario, input and viewpoint where possible and say what differs when they cannot match. Prefer short captioned clips, GIF previews, annotated screenshots and small excerpts. Keep original datasets, model weights, raw logs and large captures in their existing evidence locations. Include only cleared excerpts in this repo.

For a documentation or first-use usability trial, use a fresh tester (a person or a new agent session with no project context). Give the tester only the materials a real user receives. Record the exact commands, exit statuses and outputs, the first blocker before workarounds, elapsed time, final artifacts and any hints. Record whether it ran on a clean OS, with warm dependencies, or in a modelled environment. Keep this evidence separate from ML quality, independent code review, human feedback and physical acceptance.

The screenshots here show the app itself, with drawn avocados and synthetic model output. Before reusing one elsewhere, keep its caption: the caption says what the image does and does not show.

## 2026-12-02 · A demo that works without an avocado, offline, and still refuses to guess

**Problem.** A first-time visitor without an avocado or a camera saw only *No ripeness model yet* and never saw the pipeline work. Other gaps:

- inference ran on the main thread;
- there was no offline support;
- production builds shipped sourcemaps;
- the 1 px overflow at 320 px from the 2026-11-19 sweep was still open;
- the repository had no licence;
- `ml/` tests failed on Windows without `PYTHONUTF8=1`, because text I/O used the cp1252 default.

**Decision.**

- **Sample gallery.** Five avocados drawn by deterministic in-repo code (firm, breaking, ripe, overripe, and a dim off-centre shot). Each goes through the upload path, and a walkthrough explains each step. Samples are labelled as drawings with their *drawn-as* label, and are never written to the field log. With no model the walkthrough ends in a refusal. Simulation shows the synthetic model's labelled output.
- **Inference in a Web Worker** booted from a `blob:` module, so the page's CSP binds it on static hosts too, with a main-thread fallback.
- **A service worker** that precaches only the shell (the runtime and model are cached on first use), with no `skipWaiting`.
- **Build and licence:** no production sourcemaps, and an MIT licence.
- **Encoding:** every text read and write in `ml/` passes `encoding="utf-8"`, with an AST guard test.

**Before and after.**

| | Before | After |
| --- | --- | --- |
| Overflow at 320 px | 1 px, on the result screen | 0 in Chromium and WebKit |
| Inference worker | none (main thread) | worker in Chromium and WebKit |
| `.map` files in `dist/` | present | 0 |
| ML tests on Windows without `PYTHONUTF8` | `UnicodeDecodeError` | 163 passed |

**Results.** On top of `a41f3fb`:

- 189 web unit tests;
- 45 Chromium browser tests;
- 28 WebKit browser tests passed, 2 skipped;
- 163 ML tests.

The synthetic pipeline ran through the worker: parity 1.000, max |Δp| 9.6e-7, gate FAIL as expected. Exact commands are in [VERIFICATION.md](VERIFICATION.md). None of this is evidence about ripeness. The samples are drawings, and offline and worker behaviour on physical phones is still unchecked.

## 2026-11-19 · The phone scanner becomes a real full-screen layer

**Problem.** After PR #13 the highest-impact reproducible phone-width issue was in the scanner itself. On phones it covered the screen visually, but not for keyboard, screen-reader or touch input. At 320 × 568 in Chromium's Pixel 7 emulation with the fake camera:

- Opening it left focus on the page body.
- Tab left the scanner after its five controls and focused links hidden behind the camera.
- A scroll gesture over the camera scrolled the page underneath by 365 px. Closing the scanner then left the start screen scrolled to its end (scrollY 999), with *Start scanning* off screen.
- Escape did nothing.
- Capture and cancel both dropped focus on the page body.
- After a capture started from a scrolled page, the answer headline sat above the screen.

The sweep found smaller issues too: a 1 px horizontal overflow on the result at 320 px in WebKit, and settings switches drawn at 32 × 18 px (their whole label is clickable). These were left for later.

**Decision.** Below the `md` breakpoint the scanner is now a modal dialog:

- everything outside it is `inert`, except the settings sheet and the file input;
- the page behind it does not scroll;
- focus moves into it, and Escape cancels the scan unless the settings sheet is open.

When a step change unmounts the focused control, focus moves to the next step's main control: *Start scanning*, *Analyse*, the answer headline, or the error/unavailable primary action. Focus the user placed elsewhere is never moved. The answer card now also scrolls into view when it is above the screen. The model status, provenance labels, local-only processing and release gate are unchanged.

| Scenario (same steps, 320 × 568) | Before (`f42e6ee`) | After (`cce1081`) |
| --- | --- | --- |
| Scanner open, then 7 × Tab | ![Before: focus starts on the page body; Tab reaches hidden links behind the camera](journal-media/2026-11-19-scanner-01-scanner-tab-before.png) | ![After: focus starts in the scanner and Tab stays inside it](journal-media/2026-11-19-scanner-01-scanner-tab-after.png) |
| Scroll over the camera, then Escape | ![Before: the page behind scrolled 365 px, Escape did nothing, and the start screen is left at its end](journal-media/2026-11-19-scanner-02-scanner-closed-before.png) | ![After: no scroll, Escape closes, and Start scanning is focused on screen](journal-media/2026-11-19-scanner-02-scanner-closed-after.png) |
| Shutter → answer | ![Before: focus on the page body and the headline scrolled off screen](journal-media/2026-11-19-scanner-03-result-focus-before.png) | ![After: focus on the answer headline, fully on screen](journal-media/2026-11-19-scanner-03-result-focus-after.png) |

*Project QA screenshots. The two columns ran the same scripted steps, viewport (320 × 568, Pixel 7 user agent, touch, DPR 2), fake camera (`illustration.y4m`), simulation mode and auto-capture off. The yellow captions were injected by the evidence script (in a CSP-bypassing test context only) and report values it measured. The frames are a drawn illustration, not a real avocado or camera, and the answers come from the synthetic fixture model.*

**Results at `cce1081`** (Windows 11, Node 24.14.1, npm 11.11.0, Playwright 1.63.0; logs kept outside the repo):

| Command | Result |
| --- | --- |
| `npm run check` | exit 0, 14 s: contract, lint, types, **160** unit tests (16 files), build |
| `npm run e2e` | exit 0: **31 passed** (10.1 s, Playwright's own preview server) |
| `npm run e2e:webkit` (new, opt-in) | exit 0: **20 passed** (7.6 s): camera-free journey at iPhone SE and iPhone 15 sizes |
| `PYTHONUTF8=1 make check-ml` | exit 0: ruff lint/format, **161 passed** (29.92 s); no ML change |

The two new scanner-layer e2e tests fail on `f42e6ee` with the same spec: the scanner is not a dialog and does not take focus, and the headline is not focused. Playwright's Windows WebKit has no media stack, so the scanner was exercised only in Chromium. Real iOS Safari and Android Chrome behaviour, and VoiceOver and TalkBack, remain unverified ([phone checklist](PHONE_TESTING.md#device-checklist-to-report-back)). [Verification](VERIFICATION.md)

## 2026-11-18 · A clearer scan journey

The previous scan flow exposed some camera and file errors as generic failures and made important phone actions too short. The revised flow exposes the next action, gives camera and upload errors specific copy, and says when no validated model is available. The primary result action now starts a new scan, and the field-test answer is recorded before a photo is saved.

| Earlier flow | Revised flow |
| --- | --- |
| ![Earlier camera-denied screen](journal-media/before-camera-denied.png) | ![Revised camera-denied screen](screenshots/ux-journey/03-phone-camera-denied.png) |
| ![Earlier field-test screen](journal-media/before-field-test.png) | ![Revised field-test screen](screenshots/ux-journey/05-phone-field-test.png) |

*Project QA screenshots. The left column is archived from base 46a9bae; the right column is from f42e6ee. The captures were made at different times.*

**Results.** PR #13 landed at `f42e6ee`. Exact-head local checks passed 150 web unit tests, 29 browser tests and 161 ML tests in UTF-8 mode. One browser test needed a retry. Ten Node 22 desktop smoke checks passed after delivery. Native iOS and Android camera behavior remains open. [PR #13](https://github.com/ChristenJacquottet/ripecheck/pull/13) · [Verification](VERIFICATION.md) · [Phone checklist](PHONE_TESTING.md)

## 2026-11-04 · Comparing the model with simpler signals

The research moved from a single model score to comparisons against color and texture features, then tested lighting and image degradation. That exposed where studio accuracy and phone behavior can diverge. The UX release therefore continues to distinguish a scan from a validated ripeness result. [Research log](RESEARCH.md) · [Evaluation](EVALUATION.md)
