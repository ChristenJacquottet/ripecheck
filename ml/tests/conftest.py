from __future__ import annotations

import copy
import json

import pytest

from ripecheck_ml.paths import FIXTURE_MODEL_DIR


@pytest.fixture
def fixture_meta() -> dict:
    return copy.deepcopy(json.loads((FIXTURE_MODEL_DIR / "model.json").read_text(encoding="utf-8")))
