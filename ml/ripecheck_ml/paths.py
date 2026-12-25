from __future__ import annotations

from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ROOT.parent
CONFIG_DIR = ML_ROOT / "configs"
SCHEMA_PATH = REPO_ROOT / "contracts" / "model-metadata.schema.json"
DETECTOR_SCHEMA_PATH = REPO_ROOT / "contracts" / "detector-metadata.schema.json"
DETECTOR_GOLDEN_PATH = REPO_ROOT / "contracts" / "golden" / "detector-geometry-v1.json"
FIXTURE_MODEL_DIR = REPO_ROOT / "web" / "public" / "models" / "fixture"
