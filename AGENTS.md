# Contributor and agent guide

This file is for anyone changing RipeCheck: people, and coding agents such as Claude Code,
Codex or Gemini CLI. `CLAUDE.md` and `GEMINI.md` import it; Codex reads it directly.
Start with [README.md](README.md), then the docs it links for the area you touch.

## What this project promises

RipeCheck is an on-device avocado camera that refuses to guess. Every change has to keep
these promises intact:

- **Pixels stay on the device.** Decoding, cropping, quality checks, preprocessing and
  inference run in the browser. The production build ships `connect-src 'self'`; do not
  add analytics, CDNs, remote fonts, uploads or any other cross-origin request.
- **No model, no answer.** A missing, invalid or unreleased model ends in *unavailable* or
  *error*, never in a ripeness class. Simulated output is always labelled *Simulated*;
  evaluation-mode output is always labelled *Unvalidated*.
- **Honest evidence only.** Do not invent accuracy, field results, device checks or test
  output. Synthetic data, procedural sample images and the fixture model prove software
  behaviour, not ripeness. Report checks you could not run as not run.
- **Browser = training.** Preprocessing is implemented in TypeScript and Python and must
  keep matching the shared golden vectors in `contracts/golden/`.
- Only a model whose release-gate report passed on real data may enter
  `web/public/models/active/` ([docs/EVALUATION.md](docs/EVALUATION.md)).

## Layout and commands

- `web/`: React/TypeScript capture app and inference boundary.
  `npm run check` (contract, lint, typecheck, unit tests, build) and `npm run e2e`
  (Playwright against the production build).
- `ml/`: Python training and evaluation pipeline. `uv run ruff check .`, `uv run pytest`,
  `uv run ripecheck-ml --help`. All text I/O passes `encoding="utf-8"` so it works on
  Windows without `PYTHONUTF8=1`; `tests/test_text_encoding.py` enforces this.
- `ios/`: SwiftUI app and Swift package. The Xcode project has two app targets, the public `RipeCheck` and
  the private, owner-only `RipeCheckFieldCollector`. `swift test` in `ios/` and **⌘U** in Xcode need a
  Mac, and CI does not run them. Each app target bundles its own `PrivacyInfo.xcprivacy`
  ([ios/README.md](ios/README.md), [ios/TESTFLIGHT.md](ios/TESTFLIGHT.md)).
- `landing/`: Next.js landing page, `/evidence` and `/privacy`. `npm run lint` and
  `NEXT_PUBLIC_SITE_URL=https://ripecheck-landing.vercel.app npm run build`. Every number and claim on
  the site lives in `landing/lib/facts.ts` with its source.
- `supabase/`: database migrations for the Field Collector's optional owner sync. The public web and iOS
  apps never use it ([supabase/README.md](supabase/README.md)).
- `contracts/`: shared metadata schema and golden vectors. Regenerate the schema from
  `web/src/inference/metadata.ts` with `npm run contract:schema`, and the golden vectors
  with `ripecheck-ml golden`. Never edit them by hand.
- `make check`, `make e2e` and `make smoke-pipeline` run everything.

Use maintained dependencies, pin them, and check their current documentation and
installed types before using an API. Keys belong in environment variables; nothing secret
is committed.

## Data, models and money

- Data downloads go to `ml/data/` and runs to `ml/runs/`. Both are git-ignored and must
  never be committed. Third-party data keeps its licence and attribution, recorded in
  `ml/datasets/*.toml` and copied into each model's metadata.
- Do not copy unapproved source, images, datasets or personal records into the repository.
  Sample images in the app are procedurally generated in-repo.
- Do not publish, deploy, change repository visibility or make paid provider calls unless
  the owner has authorised it for that task.
- Owner decisions live in `ml/configs/owner-approvals.toml`. Ask; never flip them yourself.

## Training

The owner's one-line prompt is **"Train RipeCheck."** It means: execute
[`.claude/skills/train-ripecheck/SKILL.md`](.claude/skills/train-ripecheck/SKILL.md) step by
step (plain Markdown; agents without skills support read it directly). In short:

1. `cd ml && uv sync --extra cu132 --group dev` (or `cu126` / `cpu`), then
   `uv run ripecheck-ml doctor --gpu`; fix every FAIL.
2. Check `ml/configs/owner-approvals.toml`. If any approval is false, stop and ask the
   owner.
3. `uv run ripecheck-ml run --plan configs/plans/hass-v1.toml`. The run is resumable and
   enforces validation-only selection and at most 3 test looks.
4. Iterate only on validation evidence, within the budget, until the significance criterion
   passes. The ladder is in [docs/TRAINING_PLAN.md](docs/TRAINING_PLAN.md) and
   [docs/AGENT_TASK_ML.md](docs/AGENT_TASK_ML.md).
5. Report verbatim numbers with CIs, open a draft PR, and never release or merge.

## Commits, PRs and branches

- Name branches `claude/<topic>` (Claude Code), `codex/<topic>` (Codex), `gemini/<topic>`
  (Gemini CLI) or `feature/<topic>` (people).
- **AI assistance is disclosed, not hidden.** Co-author trailers and "Generated with"
  footers from coding agents are welcome in commits and PRs. Nothing strips or rejects them.
- Attribution never replaces review: whoever merges a change owns it, whichever tool wrote it.
- Leave private session links out of commits and PRs; readers cannot open them.
- Open PRs as drafts for review. Never auto-merge, and never push to `main` directly.
