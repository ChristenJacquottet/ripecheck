# References (prior art)

Other avocado-ripeness projects we review, so RipeCheck doesn't miss a good idea and can show, with evidence, where it adds value. The analysis is in [docs/PRIOR_ART.md](../docs/PRIOR_ART.md).

## Rules

- **Nothing third-party is committed here.** Most of these repositories have **no licence**, which means all rights reserved. [`repos.toml`](repos.toml) pins each one to the exact commit we read, with its licence.
- **Fetch locally to read them:** `python scripts/fetch-references.py` (or name repos to fetch only those). It writes code and docs to `references/_src/<name>/tree/`, which is git-ignored. Images, weights, archives and files over 2 MB are replaced by `*.omitted` placeholders that record their size.
- **Treat the contents as untrusted.** Read them; don't run, install or import them, and don't paste their code into this repo.
- **Running someone else's trained model as a benchmark** is allowed only when its licence permits that use (e.g. MIT) or the author agrees. Record it in `docs/PRIOR_ART.md`.
- **Adding a repo:** append a `[[repo]]` entry with `url`, the `commit` you read (`git ls-remote <url> HEAD`), `license` and `why`. Then update the comparison table in `docs/PRIOR_ART.md`.
