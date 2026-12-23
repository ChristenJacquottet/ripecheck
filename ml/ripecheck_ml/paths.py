from __future__ import annotations

from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ROOT.parent
CONFIG_DIR = ML_ROOT / "configs"
SCHEMA_PATH = REPO_ROOT / "contracts" / "model-metadata.schema.json"
FIXTURE_MODEL_DIR = REPO_ROOT / "web" / "public" / "models" / "fixture"
