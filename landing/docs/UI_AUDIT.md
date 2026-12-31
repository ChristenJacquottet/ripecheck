# UI audit and rework: landing page, and how it fits the scanner

25 December 2026. Baseline is commit `e9e33f9`. This covers `landing/`, plus the places where a
visitor crosses into `web/`. `ios/` was read for consistency and not changed.

**Updated 31 December 2026:** a fifth pass changed "How it checks", the release bar, `/evidence` and the
copy. It is described in [its own section](#fifth-pass-31-december-2026). Where the two differ, that section is current.

## Verdict on the baseline

The writing was honest and the engineering was careful, but the page looked like a sticker kit and
sold a product that does not look like that. A visitor saw a bright yellow app in the hero, tapped
"Scan an avocado", and landed in a calm black-and-cream scanner with different type, different
colours and a different screen. For a product whose promise is "we won't show you anything we
can't stand behind", that was the most expensive flaw on the page.

| Before | After |
| --- | --- |
| ![Baseline home page](screenshots/before-home-desktop.jpg) | ![Reworked home page](screenshots/after-home-desktop.jpg) |

## What was wrong

### P0: broke trust or the brand

1. **The hero phone showed an interface that does not exist.** It was a yellow mock-up, not the scanner.
2. **Landing and product were two brands.** Landing used Bricolage Grotesque, Outfit and Geist Mono
   on yellow. The scanner and the iOS app use Fraunces on black chrome and warm paper.
3. **The Check-Pit was a 30 px glyph.** The chosen mark appeared small in the header and footer and
   carried no meaning anywhere else.
4. **Every element shouted.** 2 px outlines, hard offset shadows, tilted cards, slanted section cuts,
   a yellow-to-green gradient, a bending marquee, fanned photo decks, a click-through card stack and
   floating pills behind the phone. Nothing was allowed to be the main thing.
5. **Heavy for what it did.** 3,305 KB of images on every device, including phones, because image
   optimisation was switched off.
6. **Content depended on JavaScript.** 54 elements were sent at `opacity: 0`, and the phone screen was
   missing from the server HTML.

### P1: made it feel like a template

1. An eyebrow pill above every section, mono uppercase labels, and arrows on most links.
2. Four nearly identical avocado pictures as four separate cards, which hid the one interesting
   thing about them: they share a camera angle.
3. The same facts repeated: "Research preview" three times, the editorial label up to seven times.
4. Filler and unsupported copy: "Built like it matters.", "How it checks in seconds" (no timing
   evidence), and a "coming soon" case-study chip that led nowhere.
5. Dimmed step text at 55 to 60% opacity, and a tall sticky section that was mostly empty.
6. In `web/`: browser theme colours left over from an older palette, a lime that was not the brand
   lime, and Antic, a single-weight font, so every bold label was faked by the browser.

## What worked and stayed

- "Ripe yet? We'll only say when we actually know." and "Go meet an avocado."
- `lib/facts.ts`: every claim has a source, and the site URL and TestFlight link still fail closed.
- `/get` as a plain chooser, `/evidence` as the full record, and the QR handoff for laptops.
- Clean basics: no sideways scrolling, console errors or outside requests before the rework either.

## What changed

This is the fourth pass, shaped by three rounds of owner review. The first pass was flat and quiet. The
owner kept its stage slider and closing section, and asked for the glow, "How it checks", the privacy
section and the animated questions back, with the real React Bits Pro phone in the hero. The second
round asked for a hero in the header's green, sections that fit a MacBook window, and a results
section that makes sense at a glance. The third asked for a generated picture of an avocado in use on
the hero phone.

1. **The page opens and closes on the same green.** The hero shares the header's Sunlit Green and the
   closing section's lime edge. The avocado glow now lights "How it checks", with softer steps between
   its colours, and the diagonal cuts between sections are back.
2. **The hero phone shows the scanner in use.** It is the React Bits Pro Device: it tilts toward the
   pointer and can be dragged. On its screen is the scanner's camera view, redrawn from
   `web/src/ui/CameraView.tsx` with the exact strings, over a picture of a hand holding an avocado.
   The brackets sit where the real scanner put them when it was given that picture as its camera feed.
3. **"How it checks" plays in one window.** On a laptop the section holds still while scrolling moves
   through the three steps and swaps the card. Every step stays at full contrast. "In seconds" is gone
   from the title because no phone timing exists yet.
4. **Privacy has its marker pen and chips back**, beside a card showing the one policy line that
   enforces the promise.
5. **Questions spring open as cards**, one at a time. Closed answers stay in the HTML.
6. **One stage slider replaces four cards.** Drag it and one avocado ripens, while the answer beside
   it stays "No ripeness model yet".
7. **The results read as a score.** "Our model passed 7 of 10 tests. It needs all 10." Ten marks show
   it, and three short cards say what is missing in plain words. A pass is a Check-Pit and a miss is a
   dashed, uncut fruit. Dashed always means "not earned yet", including the iPhone app on `/get`.
8. **One family of type and colour.** Fraunces and Geist on both landing and web, with the four
   Check-Pit colours as shared tokens. Outlined cards and buttons now follow one style.
9. **`/evidence` reads as a document.** Hairline tables, the source under each, and a layout that
   restacks on phones instead of clipping.
10. **React Bits, used where it earns its place.** Device stays. The marquee, fan decks, click-stack
    and staggered text are gone, with four unused packages: `@base-ui/react`, `shadcn`,
    `tw-animate-css` and `class-variance-authority`.
11. **Every section fits a laptop window.** Type, the phone and the pictures scale with the window's
    height as well as its width. The "trust your thumb" section was cut.
12. **In `web/`, only the seams.** Brand paper and lime tokens, theme colours, Geist in place of
    Antic, and a desktop handoff page with the same green header. Capture, inference and the security
    policy were not touched.

### Fewer fake avocados

The owner prefers real photographs to fakes, so renders are gone from the steps and the closing
section. The steps use the brand mark's plain silhouette instead. Two kinds remain because the
repository holds no real photographs, and both say what they are:

- The four stage pictures are labelled "Editorial studio render, not a real photo".
- The hero phone's picture was generated at the owner's request (Codex, GPT-6.3-Astra). The caption
  under the phone and the footer say it is AI-generated.

## Measured

| | Before | After |
| --- | --- | --- |
| Images on `/`, fully scrolled, 1440 px at 1x | 3,305 KB | 61 KB |
| Images on `/`, fully scrolled, 390 px at 2x | 3,305 KB | 99 KB |
| JavaScript per page, transferred | 231 KB | 212 to 216 KB |
| Fonts per page | 95 KB | 65 KB |
| Elements on `/` | 1,028 | 656 |
| Height of `/` at 390 px | 10,474 px | 8,798 px |

Weights come from a local `next start` in Chrome. They are transfer sizes, not field speed data.

Checked on the production build:

- **Chrome** at 320, 390, 768, 1024 and 1440 px, all three pages: 0 px overflow, 0 console errors,
  0 outside requests, no canvas element on the page and no WebGL.
- **MacBook windows** of 1440 by 680, 700 and 765, 1280 by 700, and 1512 by 830: every home section fits
  the space under the header. "How it checks" is taller to scroll, but always shows as one window.
- **WebKit 26.6** at 320, 390 and 1440 px, all three pages: 0 px overflow, 0 console errors,
  0 outside requests.
- In Chrome: AA contrast for visible text against its background colour on all three pages (at
  1440 px). On the home page, the slider works by drag, label and keyboard, including quick double presses, touch targets are at
  least 44 px at 390 px, the sticky panel follows the steps, the questions work by keyboard, and
  the phone holds still under reduced motion. Text renders without JavaScript; the hero phone needs it.
- **`web/`:** contract, lint, types, 226 unit tests and the build pass. The end-to-end suite passed in
  system Chrome (52 passed, 1 skipped), because Playwright's own Chromium was not installed.
- The QR code decodes to the `/get` address.
- **Not run:** a physical phone, VoiceOver or another screen reader, and Firefox.

## Fifth pass, 31 December 2026

1. **The copy leads with the work.** v1 missed the bar, and v2 goes after real phone photos next. The site
   does not say v2 is training, because no phone photos have been collected and no v2 run exists.
2. **"How it checks" shows all three steps at once.** The section no longer holds still while you scroll.
   Each picture is something to try: move the avocado, switch the light on, ask for an answer. On a phone the
   section went from 852 to 722 px tall.
3. **The release bar is a data card.** Average, low end and bar are printed as numbers above the plot, and the
   verdict fills its own panel. The control is still a native slider. Labels move out of the bar's way.
4. **`/evidence` is a dashboard.** It opens with the verdict, both test looks, and the photo counts, then one
   chart per missed test, every criterion for both looks side by side, the road to v2, and the lighting result
   as a chart. Each figure links to its report.
5. **The iPhone app is described as what it is:** open source, built with SwiftUI, Apple Vision and Core ML,
   and headed for TestFlight. The TestFlight button still appears only when `NEXT_PUBLIC_TESTFLIGHT_URL` is set.
6. **Smaller things.** "Straight answers" has a line under it, GitHub is in the header at every size, and the
   Check-Pit tips over and is cut again when its link is hovered or focused, unless reduced motion is on.

Dashed still means "not earned yet". It is no longer used for the iPhone app on `/get`.

Checked on the production build:

- **Chromium** at eight window sizes from 320 by 568 to 1920 by 1080, on `/`, `/evidence`, `/get` and
  `/privacy`: 0 px overflow. Every home section still fits a 1440 by 680 window.
- The release bar works by mouse, touch and keyboard, and no label touches the bar or another label at any of
  its 41 positions, at five widths. The moving square in step 1 stays clear of its labels at six sizes.
- AA contrast for visible text on `/`, `/evidence` and `/get` at 1440 px. No console errors on any
  page, and no outside requests from `/` or `/evidence`.
- The logo animates on hover in Chromium and WebKit, on keyboard focus in Chromium, and stays still under
  reduced motion.
- The TestFlight button appears with a valid link and stays hidden with a wrong one or none.
- **Not run:** a physical phone, a screen reader, and Firefox.

## Deferred (P2)

1. **Real avocado photographs. This is the big one.** Replace the four stage renders, the hero
   phone's picture, and the drawn samples inside the scanner. The slider needs one fruit, or four matched ones, shot from the same
   angle in the same light. The source is the owner's decision:
   - the owner's own phone photos, already planned in `TODO.md`; or
   - the CC BY 4.0 Hass dataset. It is approved for training only, so publishing its photos on the
     site needs a separate approval and visible attribution.
2. **Delete what the photos replace.** `public/editorial/hero-avocado-duo.jpg`, `public/samples/` and
   `scripts/generate-samples.mjs` are no longer used by any page. They were left in place for the
   owner to confirm.
3. **iOS colours.** `RipeCheckTheme.swift` still uses `#2F5D34`, `#D7E893` and `#F8F7EE` instead of the
   Check-Pit palette.
4. **Social card.** Done on 2026-12-30: `public/og.png`, type and the Check-Pit mark only, drawn by
   `scripts/og-card.html`. A real photograph can replace it later.
5. **README pictures.** Done on 2026-12-30: `docs/screenshots/` was regenerated from the current scanner.
6. **Which test record the site should cite.** Done on 2026-12-31: `/evidence` shows both looks side by side,
   and the home page keeps look 1. The home page quotes
   `2026-11-04-hass-v1-evaluation.json`: 7 of 10. The later strong-baseline report judges the same model
   against a tougher comparison and an extra rule: 8 of 11. Both fail for the same three reasons.
7. **Auto-framing and hands.** Three generated pictures were shown to the scanner as a camera feed. With
   an avocado held over a crate, it framed the bright hand and cut off the top of the avocado. In a full
   crate it did not lock at all. Worth testing with real phone photos before changing `autoFrame.ts`.
8. **A chart for the lighting result** on `/evidence`. Done on 2026-12-31, still marked as simulated light.

`screenshots/archive/` keeps the previous captures, which predate the Check-Pit mark.
