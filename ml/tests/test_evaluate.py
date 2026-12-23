import csv
import json

import pytest

from ripecheck_ml.evaluate import evaluate, load_predictions, parity, to_markdown
from ripecheck_ml.manifest import COLUMNS, load_manifest

IDS = ["firm", "breaking", "ready", "overripe"]
TRUTH = {
    "p1": ("f1", 5),
    "p2": ("f2", 2),
    "p3": ("f3", 0),
    "p4": ("f4", -2),
    "p5": ("f5", 0),
    "p6": ("f6", 5),
}


def _probs(top, p):
    rest = (1 - p) / 3
    return {k: (p if k == top else rest) for k in IDS}


PRIMARY = {
    "p1": ("evaluation-result", "firm", _probs("firm", 0.9)),
    "p2": ("evaluation-result", "firm", _probs("firm", 0.8)),
    "p3": ("evaluation-result", "ready", {"firm": 0.0, "breaking": 0.3, "ready": 0.7, "overripe": 0.0}),
    "p4": ("evaluation-result", "firm", _probs("firm", 0.7)),
    "p5": ("uncertain", "ready", _probs("ready", 0.5)),
    "p6": ("error", None, None),
}


def _manifest(tmp_path, source="own-capture"):
    path = tmp_path / "manifest.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        for sid, (fruit, d) in TRUTH.items():
            w.writerow(
                {
                    "sample_id": sid,
                    "image_path": f"{sid}.jpg",
                    "fruit_id": fruit,
                    "session_id": "s1",
                    "captured_at": "2026-01-01T00:00:00Z",
                    "days_to_ready": d,
                    "source": source,
                    "license": "CC0",
                    "split": "test",
                }
            )
    return load_manifest(path, check_files=False)


def _records(spec):
    return {
        sid: {
            "sample_id": sid,
            "source": "x",
            "status": st,
            "top_class": top,
            "probabilities": pr,
            "model_id": "m",
            "model_version": "0.1.0",
        }
        for sid, (st, top, pr) in spec.items()
    }


def test_metrics_exact(tmp_path):
    r = evaluate(_manifest(tmp_path), _records(PRIMARY), n_boot=200)
    m = r["metrics"]
    assert m["n"] == 6
    assert m["coverage"] == pytest.approx(4 / 6)
    assert m["accuracy_covered"] == pytest.approx(0.5)
    assert m["accuracy_all_scored"] == pytest.approx(0.6)
    assert m["accuracy_strict"] == pytest.approx(1 / 3)
    assert m["macro_recall_strict"] == pytest.approx(0.25)
    assert m["adjacent_error_rate_covered"] == pytest.approx(0.25)
    assert m["severe_error_rate_covered"] == pytest.approx(0.25)
    assert m["ece_covered"] == pytest.approx(0.325)
    assert m["ordinal_mae_covered"] == 1.0
    assert m["ordinal_mae_all_scored"] == pytest.approx(0.8)
    assert m["within_one_stage_accuracy_strict"] == pytest.approx(0.5)
    assert m["per_class_covered"]["firm"] == {
        "precision": pytest.approx(1 / 3),
        "recall": 1.0,
        "f1": pytest.approx(0.5),
        "support": 1,
    }
    assert m["confusion_covered"]["rows_true_cols_pred"] == [
        [1, 0, 0, 0],
        [1, 0, 0, 0],
        [0, 0, 1, 0],
        [1, 0, 0, 0],
    ]
    assert m["status_counts"] == {"evaluation-result": 4, "uncertain": 1, "error": 1}
    lo, hi = m["macro_recall_strict_ci95"]
    assert 0 <= lo <= hi <= 1
    assert r["gate"]["pass"] is False
    assert r["synthetic"] is False
    assert "Release gate: FAIL" in to_markdown(r)


def test_parity(tmp_path):
    other = dict(PRIMARY)
    other["p1"] = ("evaluation-result", "firm", _probs("firm", 0.85))
    other["p3"] = (
        "evaluation-result",
        "breaking",
        {"firm": 0.0, "breaking": 0.7, "ready": 0.3, "overripe": 0.0},
    )
    del other["p6"]
    p = parity(_records(PRIMARY), _records(other))
    assert p["compared"] == 5
    assert p["with_scores_in_both"] == 5
    assert p["argmax_agreement"] == pytest.approx(0.8)
    assert p["max_abs_prob_diff"] == pytest.approx(0.4)
    assert p["missing_in_compare"] == ["p6"]
    r = evaluate(_manifest(tmp_path), _records(PRIMARY), compare=_records(other), n_boot=50)
    crit = {c["criterion"]: c for c in r["gate"]["criteria"]}
    assert crit["browser↔python argmax agreement"]["pass"] is False


def test_synthetic_can_never_pass(tmp_path):
    perfect = {
        sid: ("evaluation-result", lab, _probs(lab, 1.0))
        for sid, lab in zip(TRUTH, ["firm", "breaking", "ready", "overripe", "ready", "firm"], strict=True)
    }
    r = evaluate(
        _manifest(tmp_path, source="synthetic"),
        _records(perfect),
        compare=_records(perfect),
        gate={
            "min_test_fruits_per_class": 0,
            "min_macro_recall_ci_low": 0,
            "max_ece": 1,
            "min_coverage": 0,
            "max_severe_error_rate": 1,
            "min_parity_agreement": 0,
            "max_parity_prob_diff": 1,
            "require_unseen_session": False,
        },
        n_boot=50,
    )
    assert r["metrics"]["accuracy_strict"] == 1.0
    assert r["synthetic"] is True
    assert r["gate"]["pass"] is False
    assert "SYNTHETIC SMOKE" in to_markdown(r)


def test_load_predictions_rejects_duplicates(tmp_path):
    line = json.dumps({"sample_id": "a", "status": "error", "top_class": None, "probabilities": None})
    path = tmp_path / "p.jsonl"
    path.write_text(line + "\n" + line + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="duplicate"):
        load_predictions(path)
