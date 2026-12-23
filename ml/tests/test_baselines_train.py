from __future__ import annotations

import json

import numpy as np
import pytest

from ripecheck_ml.baselines import color_features, fit_logreg, run_baselines
from ripecheck_ml.manifest import assign_splits, load_manifest, write_manifest
from ripecheck_ml.synthetic import generate


def _split_manifest(tmp_path):
    data = tmp_path / "d"
    generate(data, fruits=16, shots=3, width=96, height=72, seed=5)
    m = load_manifest(data / "manifest.csv")
    assign_splits(m, (0.6, 0.2, 0.2), "s", holdout_sessions=["synth-kitchen-3"])
    return write_manifest(m, data / "manifest.split.csv")


def test_color_features_shape_and_range():
    x = np.zeros((3, 8, 8))
    x[1] = 0.6  # green square
    f = color_features(x)
    assert f.shape == (33,) and np.isfinite(f).all()


def test_logreg_learns_separable_data():
    rng = np.random.default_rng(0)
    x = np.concatenate([rng.normal(-2, 0.3, (40, 2)), rng.normal(2, 0.3, (40, 2))])
    y = np.array([0] * 40 + [1] * 40)
    w, b = fit_logreg(x, y, 2, 1e-3)
    assert ((x @ w + b).argmax(1) == y).mean() == 1.0


def test_run_baselines_writes_prediction_records(tmp_path):
    manifest = _split_manifest(tmp_path)
    summary = run_baselines(manifest, tmp_path / "b")
    for name in ("majority", "color", "foreground-hgb"):
        recs = [
            json.loads(x)
            for x in (tmp_path / "b" / f"baseline-{name}.test.jsonl").read_text(encoding="utf-8").splitlines()
        ]
        assert recs and all(abs(sum(r["probabilities"].values()) - 1) < 1e-6 for r in recs)
        assert all(r["status"] == "evaluation-result" and r["source"] == f"baseline-{name}" for r in recs)
    assert summary["color"]["features"] == 33
    from ripecheck_ml.evaluate import run

    selected = summary["selection"]["selected"]
    report = run(manifest, tmp_path / "b" / f"{selected}.test.jsonl", tmp_path / "eval", baseline_path=tmp_path / "b")
    assert report["significance"]["baseline"] == selected
    criterion = next(c for c in report["gate"]["criteria"] if c["criterion"].startswith("strongest simple"))
    assert criterion["pass"] and not report["gate"]["pass"]


torch = pytest.importorskip("torch")


@pytest.mark.parametrize("backbone", ["mobilenet_v3_small", "mobilenet_v3_large", "efficientnet_b0"])
def test_backbones_build_and_run(backbone):
    from ripecheck_ml.train import build_model

    m = build_model(4, pretrained=False, backbone=backbone).eval()
    with torch.no_grad():
        assert m(torch.zeros(1, 3, 64, 64)).shape == (1, 4)


def test_background_replacement_keeps_the_fruit():
    from ripecheck_ml.train import replace_background

    img = np.full((64, 64, 3), 230, dtype=np.uint8)
    img[20:44, 20:44] = (40, 90, 40)
    out = replace_background(img, np.random.default_rng(1))
    assert np.abs(out[28:36, 28:36].astype(int) - (40, 90, 40)).max() <= 2  # fruit interior intact
    assert not np.array_equal(out[:4, :4], img[:4, :4])  # background changed


def test_image_cache_roundtrip(tmp_path):
    from ripecheck_ml.train import ImageCache

    m = load_manifest(_split_manifest(tmp_path))
    cache = ImageCache(tmp_path / "cache", 48, 1.15)
    a = cache.get(m, m.samples[0])
    b = cache.get(m, m.samples[0])
    assert a.shape == (48, 48, 3) and a.dtype == np.uint8 and np.array_equal(a, b)
    ic = cache.inner_crop()
    assert ic["width"] == round(48 / 1.15) and ic["x"] + ic["width"] <= 48
