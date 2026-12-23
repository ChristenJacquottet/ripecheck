"""Orchestrator: resumable stages and the test-look guard (tiny synthetic data, CPU)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

pytest.importorskip("torch")

from ripecheck_ml.run import RunError, ledger_entries, run_plan  # noqa: E402
from ripecheck_ml.synthetic import generate  # noqa: E402

PLAN = """
name = "{name}"
description = "test plan"
require_approvals = {require}

[data]
dataset = "synth"
holdout_sessions = ["synth-kitchen-3"]
split_ratios = [0.6, 0.2, 0.2]

[budget]
max_configs = 1
max_hours = 1.0
max_test_looks = {looks}

[defaults]
epochs = 1
batch_size = 16
patience = 1
input_size = 64
workers = 0

[[search]]
name = "tiny"

[evaluate]
browser = "skip"
"""


def _setup(tmp: Path, *, name="t", require="false", looks=3) -> dict:
    ext = tmp / "ext"
    generate(ext / "synth", fruits=16, shots=3, width=96, height=72, seed=3)
    raw = ext / "synth" / "raw"
    raw.mkdir(parents=True)
    (raw / "FETCHED.json").write_text("{}", encoding="utf-8")
    approvals = tmp / "approvals.toml"
    approvals.write_text(
        "hass_license_accepted = false\nready_stage_mapping_approved = false\ngate_thresholds_approved = false\n",
        encoding="utf-8",
    )
    plan = tmp / f"{name}.toml"
    plan.write_text(PLAN.format(name=name, require=require, looks=looks), encoding="utf-8")
    return {"plan": plan, "runs_root": tmp / "runs", "datasets_root": ext, "approvals_path": approvals}


@pytest.mark.slow
def test_plan_runs_resumes_and_guards_the_test_set(tmp_path):
    cfg = _setup(tmp_path, looks=1)
    plan = cfg.pop("plan")
    summary = run_plan(plan, log=lambda *a: None, **cfg)
    text = summary.read_text(encoding="utf-8")
    assert "Run summary: t" in text and "Gate: FAIL" in text and "Strongest simple baseline" in text
    looks = [e for e in ledger_entries(cfg["runs_root"]) if e["kind"] == "test_look"]
    assert len(looks) == 1
    report = json.loads((cfg["runs_root"] / "t" / "eval" / "report.json").read_text(encoding="utf-8"))
    assert report["synthetic"] and report["significance"]["baseline"] == report["baseline_selection"]["selected"]

    # resumable: nothing re-runs, no extra test look
    run_plan(plan, log=lambda *a: None, **cfg)
    assert len([e for e in ledger_entries(cfg["runs_root"]) if e["kind"] == "test_look"]) == 1

    # --redo browser re-runs browser → evaluate → summary but never predict (no new look)
    stamps = cfg["runs_root"] / "t" / "stages"
    before = (stamps / "predict.json").read_text(encoding="utf-8")
    run_plan(plan, redo=["browser"], log=lambda *a: None, **cfg)
    assert (stamps / "predict.json").read_text(encoding="utf-8") == before
    assert len([e for e in ledger_entries(cfg["runs_root"]) if e["kind"] == "test_look"]) == 1

    # a second look at the same test set exceeds max_test_looks = 1
    with pytest.raises(RunError, match="already been evaluated"):
        run_plan(plan, restart=True, log=lambda *a: None, **cfg)
    run_plan(plan, restart=True, reuse_test=True, log=lambda *a: None, **cfg)
    looks = [e for e in ledger_entries(cfg["runs_root"]) if e["kind"] == "test_look"]
    assert len(looks) == 2 and looks[-1]["override"] is True


def test_unapproved_real_plan_refuses(tmp_path):
    cfg = _setup(tmp_path, name="real", require="true")
    plan = cfg.pop("plan")
    with pytest.raises(RunError, match="owner approvals missing"):
        run_plan(plan, log=lambda *a: None, **cfg)
