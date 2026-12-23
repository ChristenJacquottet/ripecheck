import json

import numpy as np
import pytest

from ripecheck_ml.comparison import reserve_test_look
from ripecheck_ml.grouped import validate_budget
from ripecheck_ml.regression import fit_head
from ripecheck_ml.run import ledger_append
from ripecheck_ml.run import test_looks as count_test_looks


def test_comparison_reservation_counts_once_and_recovers_marker_write_interruption(tmp_path):
    out, runs = tmp_path / "experiment", tmp_path / "runs"
    out.mkdir()
    (out / "freeze.json").write_text(json.dumps({"frozen": True}), encoding="utf-8")
    ledger_append(runs, {"kind": "test_look", "test_key": "same:test", "look": 1, "override": False})
    first = reserve_test_look(out, "same:test", runs)
    assert first["look"] == 2 and first["override"] is False
    assert count_test_looks(runs, "same:test") == 2
    assert reserve_test_look(out, "same:test", runs) == first
    (out / "test-look.json").unlink()
    assert reserve_test_look(out, "same:test", runs) == first
    assert count_test_looks(runs, "same:test") == 2
    (out / "freeze.json").write_text(json.dumps({"changed": True}), encoding="utf-8")
    with pytest.raises(ValueError, match="resume"):
        reserve_test_look(out, "same:test", runs)


def test_comparison_refuses_unplanned_extra_look(tmp_path):
    (tmp_path / "freeze.json").write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="one prior"):
        reserve_test_look(tmp_path, "no-prior:test", tmp_path / "runs")


def test_experiment_budget_cannot_exceed_owner_limit_or_discard_prior_usage(monkeypatch):
    from ripecheck_ml import doctor

    monkeypatch.setattr(doctor, "load_approvals", lambda: {"max_gpu_hours_per_run": 12})
    validate_budget(30274.1, 12)
    with pytest.raises(ValueError, match="owner limit"):
        validate_budget(30274.1, 13)
    with pytest.raises(ValueError, match="prior"):
        validate_budget(-1, 12)


def test_regression_head_learns_a_days_signal_without_evaluation_targets():
    x = np.linspace(-1, 1, 80).reshape(-1, 1)
    y = 4 + 3 * x[:, 0]
    pred, fit = fit_head(x[:60], y[:60], x[60:])
    assert np.mean(np.abs(pred - y[60:])) < 0.1
    assert fit["x_mean"][0] == pytest.approx(x[:60].mean())
    assert fit["y_mean"] == pytest.approx(y[:60].mean())


def test_constant_training_channel_cannot_create_spurious_days_at_evaluation():
    x = np.column_stack((np.linspace(-1, 1, 60), np.zeros(60)))
    y = 4 + 3 * x[:, 0]
    normal, _ = fit_head(x, y, x)
    shifted = x.copy()
    shifted[:, 1] = 1e6
    unseen, _ = fit_head(x, y, shifted)
    assert np.allclose(normal, unseen)


def test_regression_experiment_excludes_original_test_and_writes_local_head(tmp_path, monkeypatch):
    import csv

    from ripecheck_ml import regression
    from ripecheck_ml.manifest import COLUMNS

    path = tmp_path / "manifest.csv"
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=COLUMNS)
        writer.writeheader()
        for fruit in range(11):
            for day, stage in ((1, 1), (2, 2), (4, 4)):
                writer.writerow(
                    {
                        "sample_id": f"f{fruit}-{day}",
                        "image_path": "not-decoded.jpg",
                        "fruit_id": f"f{fruit}",
                        "session_id": "fixture",
                        "captured_at": f"2026-01-{day:02d}T00:00:00Z",
                        "days_to_ready": 999,
                        "source": "synthetic",
                        "license": "CC0",
                        "provided_stage": stage,
                        "split": "test" if fruit == 10 else "train",
                    }
                )
    (tmp_path / "test-results.json").write_text("{}", encoding="utf-8")
    (tmp_path / "development.json").write_text('{"new_gpu_seconds": 0}', encoding="utf-8")

    def embeddings(manifest, samples, out, **kwargs):
        assert all(s.split != "test" for s in samples)
        return np.array([[float(s.captured_at[8:10])] for s in samples]), 0

    def features(manifest, samples, cache):
        assert all(s.split != "test" for s in samples)
        return np.array([[float(s.captured_at[8:10])] for s in samples]), ["fixture-only"]

    monkeypatch.setattr(regression, "imagenet_embeddings", embeddings)
    monkeypatch.setattr(regression.foreground, "features", features)
    metrics = regression.experiment(path, tmp_path, prior_gpu_seconds=0)
    result = json.loads((tmp_path / "regression.json").read_text(encoding="utf-8"))
    assert result["eligible_samples"] == 30 and result["eligible_fruits"] == 10
    assert len(result["folds"]) == 5 and result["test_looks_used_by_regression"] == 0
    assert metrics["cnn-regression-head"]["mae_days"] < 0.1
    assert (tmp_path / "days-to-stage4-head.npz").exists()
