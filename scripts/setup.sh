#!/usr/bin/env bash
# RipeCheck — one-time setup on Linux/macOS. Usage: scripts/setup.sh [cu132|cu126|cpu]
set -euo pipefail
TORCH="${1:-$( (command -v nvidia-smi >/dev/null && echo cu132) || echo cpu)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
command -v uv >/dev/null || { echo "install uv: curl -LsSf https://astral.sh/uv/install.sh | sh"; exit 1; }
command -v node >/dev/null || { echo "install Node 22 LTS (https://nodejs.org)"; exit 1; }
(cd "$ROOT/ml" && uv sync --extra "$TORCH" --group dev)
(cd "$ROOT/web" && npm ci && npx playwright install chromium && npm run build)
GPU_FLAG=""; [ "$TORCH" != "cpu" ] && GPU_FLAG="--gpu"
(cd "$ROOT/ml" && uv run ripecheck-ml doctor $GPU_FLAG)
echo "Next: scripts/train.sh   (or tell your agent: Train RipeCheck.)"
