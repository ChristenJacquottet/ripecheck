"""End-to-end SYNTHETIC smoke: proves the plumbing runs, says nothing about avocados."""

import json

import pytest

pytest.importorskip("torch")

from ripecheck_ml.cli import main  # noqa: E402
from ripecheck_ml.contract import ContractError, load_model_dir  # noqa: E402
from ripecheck_ml.export import release  # noqa: E402


@pytest.mark.slow
def test_synthetic_pipeline_end_to_end(tmp_path):
    data, run, model, ev = tmp_path / "data", tmp_path / "run", tmp_path / "model", tmp_path / "eval"
    assert (
        main(
            [
                "synth-data",
                "--out",
                str(data),
                "--fruits",
                "16",
                "--shots",
                "3",
                "--width",
                "160",
                "--height",
                "120",
            ]
        )
        == 0
    )
    assert main(["split", str(data / "manifest.csv"), "--holdout-session", "synth-kitchen-3"]) == 0
    manifest = data / "manifest.split.csv"
    assert main(["validate", str(manifest)]) == 0
    assert (
        main(
            [
                "train",
                "--manifest",
                str(manifest),
                "--out",
                str(run),
                "--epochs",
                "2",
                "--batch-size",
                "8",
                "--input-size",
                "64",
                "--device",
                "cpu",
            ]
        )
        == 0
    )
    for f in ("best.pt", "val_logits.npz", "config.json", "metrics.json", "run.json"):
        assert (run / f).is_file(), f
    assert main(["calibrate", "--run", str(run)]) == 0
    assert json.loads((run / "calibration.json").read_text(encoding="utf-8"))["temperature"] > 0

    # A synthetic dataset may only ever produce a "smoke" model.
    assert main(["export", "--run", str(run), "--out", str(tmp_path / "nope"), "--kind", "candidate"]) == 1
    assert main(["export", "--run", str(run), "--out", str(model), "--kind", "smoke"]) == 0
    meta, _ = load_model_dir(model)
    assert meta["kind"] == "smoke"
    assert meta["decision"]["calibrated"] is True
    assert meta["task"].startswith("synthetic-smoke/")
    assert json.loads((run / "export_parity.json").read_text(encoding="utf-8"))["pass"] is True

    preds = tmp_path / "python.jsonl"
    assert main(["predict", "--model", str(model), "--manifest", str(manifest), "--out", str(preds)]) == 0
    records = [json.loads(line) for line in preds.read_text(encoding="utf-8").splitlines()]
    assert records
    assert {r["status"] for r in records} <= {"evaluation-result", "uncertain"}
    assert all(r["source"] == "python" and r["model_id"] == "ripecheck-stage" for r in records)

    code = main(
        [
            "evaluate",
            "--manifest",
            str(manifest),
            "--predictions",
            str(preds),
            "--compare",
            str(preds),
            "--model",
            str(model),
            "--out",
            str(ev),
            "--strict",
        ]
    )
    assert code == 2  # gate fails: synthetic data can never pass
    report = json.loads((ev / "report.json").read_text(encoding="utf-8"))
    assert report["synthetic"] is True
    assert report["gate"]["pass"] is False
    assert report["parity"]["argmax_agreement"] == 1.0
    assert "SYNTHETIC SMOKE — NOT EVIDENCE OF RIPENESS ACCURACY" in (ev / "report.md").read_text(encoding="utf-8")

    with pytest.raises(ContractError):
        release(model, ev / "report.json", tmp_path / "active")
