"""Fixture-only comparison flow: both baselines, frozen choice, one counted look."""

import json
import subprocess

import pytest

from ripecheck_ml import comparison, evaluate, predict
from ripecheck_ml.baselines import select_baseline
from ripecheck_ml.grouped import save, sha
from ripecheck_ml.manifest import assign_splits, load_manifest, write_manifest
from ripecheck_ml.run import ledger_append
from ripecheck_ml.run import test_key as manifest_test_key
from ripecheck_ml.run import test_looks as count_test_looks
from ripecheck_ml.synthetic import generate


def test_frozen_comparison_reports_both_methods_and_storage_with_one_look(tmp_path, monkeypatch):
    data = tmp_path / "data"
    generate(data, fruits=24, shots=3, width=48, height=48, seed=5)
    m = assign_splits(load_manifest(data / "manifest.csv"), (0.5, 0.2, 0.3), "compare")
    test_fruit = sorted({s.fruit_id for s in m.by_split("test")})
    assert len(test_fruit) >= 3
    for s in m.samples:
        s.session_id = ("T10", "T20", "Tam")[test_fruit.index(s.fruit_id) % 3] if s.split == "test" else "T10"
    path = write_manifest(m, data / "split.csv")
    m = load_manifest(path)
    out = tmp_path / "experiment"
    out.mkdir()
    save(out / "development.json", {"manifest_sha256": m.sha256()})
    selection = select_baseline({"baseline-color": 0.6, "baseline-foreground-hgb": 0.8}, m.sha256(), protocol="fixture")
    save(out / "selection.json", selection)
    model = tmp_path / "model"
    model.mkdir()
    (model / "model.onnx").write_bytes(b"fixture model; native inference is stubbed in this test")
    meta = {"classes": [{"id": c} for c in m.labels.ids], "file": {"sha256": sha(model / "model.onnx")}}
    save(model / "model.json", meta)
    monkeypatch.setattr(comparison, "load_model_dir", lambda _: (meta, model / "model.onnx"))
    monkeypatch.setattr(evaluate, "load_model_dir", lambda _: (meta, model / "model.onnx"))
    reference = tmp_path / "reference"
    save(
        reference / "eval/report.json",
        {"model": {"sha256": meta["file"]["sha256"]}, "test_set": f"fixture sha256:{m.sha256()} split=test"},
    )
    save(reference / "stages/select.json", {"selected": {"name": "fixture"}})
    source = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, encoding="utf-8").strip()
    save(reference / "search/fixture/run.json", {"git_sha": source})
    records = [
        {
            "sample_id": s.sample_id,
            "status": "evaluation-result",
            "top_class": s.label,
            "probabilities": {c: float(c == s.label) for c in m.labels.ids},
            "source": "fixture",
        }
        for s in m.by_split("test")
    ]
    browser = reference / "predictions.browser.jsonl"
    browser.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")

    def fixture_predict(model_dir, manifest_path, output, **kwargs):
        output.write_bytes(browser.read_bytes())
        return output

    monkeypatch.setattr(predict, "predict", fixture_predict)
    monkeypatch.setattr(comparison, "ML_ROOT", tmp_path)
    key = manifest_test_key(path, "test")
    ledger_append(tmp_path / "runs", {"kind": "test_look", "test_key": key, "look": 1, "override": False})
    frozen = comparison.freeze(path, out, model, reference)
    assert set(frozen["baseline_artifacts"]) == {"baseline-color", "baseline-foreground-hgb"}
    result = comparison.compare_frozen(out)
    assert result["look"] == result["total_test_looks"] == 2
    assert result["cnn"]["significance"]["baseline"] == selection["selected"]
    assert set(result["baselines"]) == {"baseline-color", "baseline-foreground-hgb"}
    assert all(
        set(row) == {"cnn", "baseline-color", "baseline-foreground-hgb"}
        for row in result["storage_test_strata"].values()
    )
    assert count_test_looks(tmp_path / "runs", key) == 2
    artifact = frozen["baseline_artifacts"]["baseline-color"]["path"]
    with open(artifact, "ab") as stream:
        stream.write(b"changed")
    with pytest.raises(ValueError, match="frozen"):
        comparison.compare_frozen(out)
    assert count_test_looks(tmp_path / "runs", key) == 2
