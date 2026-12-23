import numpy as np
import pytest

from ripecheck_ml.coverage import match_coverage, paired_recall, prediction_arrays


def test_matching_uses_confidence_then_stable_ids():
    # Exact count even when a confidence threshold would retain too many tied rows.
    assert match_coverage([0.5, 0.9, 0.5, 0.5], ["d", "b", "c", "a"], 2).tolist() == [False, True, False, True]
    assert match_coverage([0.8], ["a"], 0).sum() == 0
    with pytest.raises(ValueError):
        match_coverage([float("nan")], ["a"], 1)
    with pytest.raises(ValueError):
        match_coverage([0.8], ["a"], 2)


def test_selective_denominator_and_paired_fruit_resampling():
    # Each fruit has one example per class; own selective sets differ.
    fruit = np.repeat(["a", "b", "c"], 2)
    truth = np.tile([0, 1], 3)
    cnn = truth.copy()
    baseline = np.tile([0, 0], 3)
    full = np.ones(6, bool)
    selected = truth == 0
    all_scored = paired_recall(fruit, truth, cnn, full, baseline, full, 2, n_boot=50)
    assert all_scored["delta_cnn_minus_baseline"] == 0.5
    assert all_scored["delta_ci95"] == [0.5, 0.5]
    selective = paired_recall(fruit, truth, cnn, selected, baseline, selected, 2, n_boot=50)
    assert selective["cnn_macro_recall"] == selective["baseline_macro_recall"] == 1
    assert selective["delta_ci95"] == [0, 0]
    assert selective["common_covered"] == 3


def test_masked_predictions_do_not_enter_selective_score():
    r = paired_recall(["a", "a"], [0, 1], [1, 1], [False, True], [0, 1], [True, False], 2, n_boot=10)
    assert r["delta_cnn_minus_baseline"] == 0
    assert r["common_covered"] == 0
    with pytest.raises(ValueError, match="empty covered"):
        paired_recall(["a"], [0], [0], [False], [0], [True], 2, n_boot=10)


def test_prediction_arrays_require_complete_scores_and_argmax():
    from types import SimpleNamespace

    samples = [SimpleNamespace(sample_id="a")]
    record = {"a": {"top_class": "x", "probabilities": {"x": 0.7, "y": 0.3}, "status": "uncertain"}}
    pred, conf, mask = prediction_arrays(record, samples, ["x", "y"])
    assert pred.tolist() == [0] and conf.tolist() == [0.7] and mask.tolist() == [False]
    record["a"]["top_class"] = "y"
    with pytest.raises(ValueError, match="argmax"):
        prediction_arrays(record, samples, ["x", "y"])
    with pytest.raises(ValueError, match="exactly"):
        prediction_arrays({}, samples, ["x", "y"])


def test_saved_analysis_is_bound_to_look_two_without_images_or_ledger_writes(tmp_path, monkeypatch):
    import hashlib
    import json
    from types import SimpleNamespace

    from ripecheck_ml import coverage

    samples = [SimpleNamespace(sample_id=str(i), fruit_id=str(i // 2), label=["x", "y"][i % 2]) for i in range(8)]
    manifest = SimpleNamespace(
        sha256=lambda: "manifest-hash", by_split=lambda split: samples, labels=SimpleNamespace(ids=["x", "y"])
    )

    def load(path, *, check_files):
        assert not check_files
        return manifest

    monkeypatch.setattr(coverage, "load_manifest", load)
    freeze = tmp_path / "freeze.json"
    freeze.write_text(json.dumps({"manifest": "no-images", "manifest_sha256": "manifest-hash"}), encoding="utf-8")
    reservation = {
        "look": 2,
        "test_key": "manifest-hash:test",
        "freeze_sha256": hashlib.sha256(freeze.read_bytes()).hexdigest(),
    }
    (tmp_path / "test-look.json").write_text(json.dumps(reservation), encoding="utf-8")
    records = [
        {
            "sample_id": s.sample_id,
            "top_class": s.label,
            "status": "evaluation-result",
            "probabilities": {c: 0.8 if c == s.label else 0.2 for c in ["x", "y"]},
        }
        for s in samples
    ]
    baseline = tmp_path / "predictions.baseline-foreground-hgb.jsonl"
    baseline.write_text("\n".join(json.dumps(r) for r in records), encoding="utf-8")
    records[0]["status"] = "uncertain"
    cnn = tmp_path / "predictions.python.jsonl"
    cnn.write_text("\n".join(json.dumps(r) for r in records), encoding="utf-8")
    (tmp_path / "test-predictions.json").write_text(
        json.dumps(
            {
                "python_sha256": hashlib.sha256(cnn.read_bytes()).hexdigest(),
                "baselines": {"baseline-foreground-hgb": {"sha256": hashlib.sha256(baseline.read_bytes()).hexdigest()}},
            }
        ),
        encoding="utf-8",
    )
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    result = coverage.saved_diagnostics(tmp_path)
    assert result["n"] == 8
    assert result["coverage"] == 7 / 8
    assert result["all_scored_argmax"]["delta_cnn_minus_baseline"] == 0
    assert before == {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    cnn.write_text(cnn.read_text(encoding="utf-8") + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="provenance changed"):
        coverage.saved_diagnostics(tmp_path)
