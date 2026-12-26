# RipeCheck TODO

Prioritized next steps for moving from prototype to a real, field-tested product.

## 1. iOS TestFlight + Real Avocado Data Flywheel (Now)
- [ ] Configure signing team & bundle IDs in `ios/RipeCheck.xcodeproj` on MacBook Pro and upload `RipeCheckFieldCollector` to TestFlight.
- [ ] Apply `supabase/migrations/001_field_collector.sql` to the private Supabase project and verify owner-only auth + photo upload from iPhone.
- [ ] Collect real Hass avocado photos at home and in grocery stores (track Fruit IDs across days with perceived firmness and retrospective cut-check / ready date).
- [ ] Freeze the first held-out phone test cohort, measure zero-shot studio -> phone domain shift, fine-tune v2, and export validated ONNX + Core ML models.
- [ ] Reuse owner-captured real avocado photography (replacing drawn SVG samples and placeholder editorial renders) across the app and landing page.

## 2. On-Device Avocado Auto-Detection & Auto-Crop
- [ ] Replace the manual capture -> crop -> analyze flow with automatic on-device avocado detection and framing (Core ML / Apple Vision on iOS, ONNX on web).
- [ ] Auto-crop detected avocados and reject non-avocado frames cleanly before running ripeness staging.

## 3. Classic Logo & Brand Identity
- [x] Design an iconic, timeless geometric RipeCheck logo (`03 Check-Pit`, `references/logo/03-check-pit.svg`) and wire it into `ios/` (`AppIcon-1024.png`), `web/` (`brand.tsx`, `favicon.svg`, PWA icons), and `landing/` (`mark.tsx`, `app/icon.svg`).

## 4. Mobile-First Web Scanner & Landing Redesign
- [x] Simplify `web/` (`ripecheck-ashy.vercel.app`) into a ruthless, to-the-point mobile camera experience (desktop visitors get a clean phone-handoff QR instead).
- [ ] Revisit `landing/` once real owner-captured avocado photography and the iOS TestFlight link are ready.

## 5. Personal Portfolio Case Study (Later)
- [ ] Rewrite `content/projects/ripecheck.mdx` in `personal-portfolio` as the deeper Lab Notebook engineering case study (2023 `0.958` naive-split accuracy -> 2026 honest refusal at `0.687` lower CI bound, lighting collapse `0.784 -> 0.323`, 10-criterion release gate, `5e-15` preprocessing parity, CSP `blob:` worker sandbox, and real phone-domain transfer results).
