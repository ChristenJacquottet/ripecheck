# RipeCheck — one entry point for humans, CI and agents.
# Web: Node >= 22.12 + npm.  ML: Python >= 3.12 + uv.  Run `make help`.
.PHONY: help setup setup-web setup-ml check check-web check-ml e2e screenshots smoke-pipeline doctor data train-quick train clean

help:
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-16s %s\n", $$1, $$2}'

setup: setup-web setup-ml ## Install everything (pinned)
setup-web: ## npm ci + Playwright's Chromium (skip browser download if preinstalled)
	cd web && npm ci && (npx playwright install chromium || true)
TORCH ?= cpu
setup-ml: ## uv sync with a torch flavour: make setup-ml TORCH=cu132 (NVIDIA) | cu126 | cpu
	cd ml && uv sync --locked --group dev --extra $(TORCH)

check: check-web check-ml ## All fast checks (no browser)
check-web: ## contract freshness, lint, typecheck, unit tests, production build
	cd web && npm run check
check-ml: ## ruff + pytest (includes a ~5 s CPU training smoke test)
	cd ml && uv run ruff check . && uv run ruff format --check . && uv run pytest -q

e2e: ## Playwright against the production build (fake camera, real ONNX Runtime Web)
	cd web && npm run build && npm run e2e
screenshots: ## Re-render docs/screenshots from the real app
	cd web && npm run build && npm run e2e:screenshots

# Full pipeline on SYNTHETIC data: proves plumbing only, gate must FAIL.
SMOKE := ml/runs/smoke-demo
smoke-pipeline: ## synth data → train → calibrate → export → python + browser predictions → evaluate
	cd ml && uv run ripecheck-ml synth-data --out data/synthetic-smoke
	cd ml && uv run ripecheck-ml split data/synthetic-smoke/manifest.csv --holdout-session synth-kitchen-3
	cd ml && uv run ripecheck-ml baselines --manifest data/synthetic-smoke/manifest.split.csv --out runs/smoke-demo/baselines
	cd ml && uv run ripecheck-ml train --manifest data/synthetic-smoke/manifest.split.csv --out runs/smoke-demo/train --epochs 15 --batch-size 16 --device auto
	cd ml && uv run ripecheck-ml calibrate --run runs/smoke-demo/train
	cd ml && uv run ripecheck-ml export --run runs/smoke-demo/train --out runs/smoke-demo/model --kind smoke
	cd ml && uv run ripecheck-ml predict --model runs/smoke-demo/model --manifest data/synthetic-smoke/manifest.split.csv --out runs/smoke-demo/predictions.python.jsonl
	cd web && npm run build && npm run eval:browser -- --model ../$(SMOKE)/model --manifest ../ml/data/synthetic-smoke/manifest.split.csv --split test --out ../$(SMOKE)/predictions.browser.jsonl
	cd ml && uv run ripecheck-ml evaluate --manifest data/synthetic-smoke/manifest.split.csv --predictions runs/smoke-demo/predictions.browser.jsonl --compare runs/smoke-demo/predictions.python.jsonl --model runs/smoke-demo/model --baseline runs/smoke-demo/baselines --out runs/smoke-demo/eval
	@echo "Report: $(SMOKE)/eval/report.md (expected: gate FAIL — synthetic data)"

doctor: ## Check this machine for training (torch/CUDA, node, chromium, data, approvals)
	cd ml && uv run ripecheck-ml doctor

data: ## Download + import the Hass dataset (you accept its CC BY 4.0 licence)
	cd ml && uv run ripecheck-ml datasets fetch hass-mendeley --accept-license && uv run ripecheck-ml datasets import hass-mendeley

train-quick: ## Real-data sanity run (CPU OK, unapproved, ~20 min): plan hass-v1-quick
	cd ml && uv run ripecheck-ml run --plan configs/plans/hass-v1-quick.toml --allow-unapproved

train: ## Full plan on a GPU (needs owner approvals): plan hass-v1
	cd ml && uv run ripecheck-ml run --plan configs/plans/hass-v1.toml

clean: ## Remove build outputs and pipeline runs
	rm -rf web/dist web/test-results web/playwright-report web/e2e/.generated ml/runs
