#!/usr/bin/env bash
# Run a RipeCheck training plan (resumable). Usage: scripts/train.sh [plan] [extra run args…]
set -euo pipefail
PLAN="${1:-hass-v1}"; shift || true
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/ml" && exec uv run ripecheck-ml run --plan "configs/plans/$PLAN.toml" "$@"
