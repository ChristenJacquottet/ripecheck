from types import SimpleNamespace

import numpy as np
import pytest
from PIL import Image

from ripecheck_ml.robustness import CaptureDataset, assert_fold, gpu_job
from ripecheck_ml.robustness_report import FruitBootstrap, estimate


def test_fold_reuse_rejects_overlap_and_different_fruit():
    pool = [SimpleNamespace(fruit_id=str(i)) for i in range(4)]
    info = {"fit_fruits": ["0", "1"], "calibration_fruits": ["2"], "evaluation_fruits": ["3"]}
    fit, inner = assert_fold(pool, np.array([0, 1, 2]), np.array([3]), info)
    assert fit.tolist() == [0, 1] and inner.tolist() == [2]
    info["calibration_fruits"] = ["1", "2"]
    with pytest.raises(ValueError, match="assignment"):
        assert_fold(pool, np.array([0, 1, 2]), np.array([3]), info)


def test_capture_rejects_test_and_perturbs_full_image_before_cropping(tmp_path, monkeypatch):
    from ripecheck_ml import foreground, robustness

    path = tmp_path / "synthetic.png"
    Image.fromarray(np.full((87, 123, 3), 128, np.uint8)).save(path)
    sample = SimpleNamespace(split="test", crop={"x": 12, "y": 7, "width": 50, "height": 60})
    manifest = SimpleNamespace(resolve=lambda s: path)
    with pytest.raises(ValueError, match="test"):
        CaptureDataset(manifest, [sample], ("exposure", 1), [])
    sample.split = "val"
    seen = []
    original = robustness.perturb

    def transform(rgb, *condition, **kwargs):
        seen.append(rgb.shape)
        return original(rgb, *condition, **kwargs)

    monkeypatch.setattr(robustness, "perturb", transform)
    ds = CaptureDataset(manifest, [sample], ("exposure", 1), [], (np.zeros((1, 89)), np.zeros((1, 33))))
    image, fg, color, stats = ds[0]
    assert seen == [(87, 123, 3)] and image.shape == (3, 224, 224)
    assert fg.shape == (89,) and color.shape == (33,) and stats.shape == (4,)
    assert foreground.SPEC.width == 128


def test_bootstrap_pairs_clean_changes_and_whole_fruit():
    boot = FruitBootstrap(["a", "a", "b", "b"], [0, 1, 0, 1], n_boot=100)
    clean = boot.recall(np.array([0, 1, 0, 1]), np.ones(4, bool))
    changed = boot.recall(np.array([0, 0, 0, 0]), np.ones(4, bool))
    result = estimate(changed, clean)
    assert result["value"] == 0.5 and result["ci95"] == [0.5, 0.5]
    assert result["delta_vs_clean"] == -0.5 and result["delta_ci95"] == [-0.5, -0.5]
    assert estimate(boot.mean(np.array([1, 1, 0, 0])))["ci95"] == [0, 1]


def test_gpu_budget_counts_failed_jobs_and_prevents_over_reservation(tmp_path, monkeypatch):
    import json

    from ripecheck_ml import doctor, robustness

    monkeypatch.setattr(doctor, "load_approvals", lambda: {"max_gpu_hours_per_run": 12})
    monkeypatch.setattr(robustness, "resources", lambda: {"test": True})
    with pytest.raises(RuntimeError, match="failure"), gpu_job(tmp_path, "failed", reserve=100):
        raise RuntimeError("injected failure")
    saved = json.loads((tmp_path / "gpu-accounting.json").read_text(encoding="utf-8"))
    assert len(saved["jobs"]) == 1 and saved["jobs"][0]["state"] == "finished"
    assert saved["jobs"][0]["charged_seconds"] >= 0
    with pytest.raises(RuntimeError, match="budget"), gpu_job(tmp_path, "too-large", reserve=8000):
        pytest.fail("must refuse before CUDA work")


def test_cpu_staging_preserves_tensor_and_features_without_pinning_or_cuda(tmp_path, monkeypatch):
    import torch

    from ripecheck_ml import robustness, staging

    x = torch.arange(2 * 3 * 224 * 224, dtype=torch.float32).reshape(2, 3, 224, 224) / 1000
    fg = torch.arange(2 * 89, dtype=torch.float64).reshape(2, 89)
    color = torch.zeros(2, 33, dtype=torch.float64)
    mask = torch.zeros(2, 4, dtype=torch.float64)

    def loader(dataset, **kwargs):
        assert kwargs["num_workers"] == 2 and kwargs["pin_memory"] is False
        return [(x, fg, color, mask)]

    monkeypatch.setattr(robustness, "CaptureDataset", lambda *a, **kw: None)
    monkeypatch.setattr(torch.utils.data, "DataLoader", loader)
    monkeypatch.setattr(staging.shutil, "disk_usage", lambda p: SimpleNamespace(free=100 * 2**30))
    path, prepared = staging.prepare(None, [None, None], ("clean", 0), [], tmp_path)
    with path.open("rb") as stream:
        assert np.array_equal(np.load(stream), x.numpy())
    assert np.array_equal(prepared["fg"], fg.numpy())
    assert np.array_equal(prepared["color"], color.numpy())
    assert np.array_equal(prepared["mask"], mask.numpy())


def test_summary_serializes_underperforming_hybrid_as_false(tmp_path, monkeypatch):
    import json
    from types import SimpleNamespace

    from ripecheck_ml import robustness_report as report
    from ripecheck_ml.perturb import CONDITIONS, key

    classes = ["firm", "breaking", "ready", "overripe"]
    pool = [SimpleNamespace(sample_id=f"s{i}", fruit_id=f"f{i}", label=classes[i % 4]) for i in range(5)]
    monkeypatch.setattr(report, "load_manifest", lambda *a, **kw: SimpleNamespace(labels=SimpleNamespace(ids=classes)))
    monkeypatch.setattr(report, "development_samples", lambda m: pool)
    for i in range(5):
        folder = tmp_path / f"cv-{i + 1}"
        folder.mkdir()
        (folder / "fit.json").write_text("{}", encoding="utf-8")
        good = np.full((1, 4), 0.1 / 3)
        good[0, i % 4] = 0.9
        bad = np.roll(good, 1, axis=1)
        for condition in CONDITIONS:
            np.savez(
                folder / (key(condition) + ".npz"),
                cnn=good,
                color=good,
                **{"foreground-hgb": good},
                hybrid=bad,
                mask=np.zeros((1, 4)),
                indices=np.array([i]),
                ids=np.array([pool[i].sample_id]),
            )
    (tmp_path / "provenance.json").write_text("{}", encoding="utf-8")
    (tmp_path / "gpu-accounting.json").write_text("{}", encoding="utf-8")
    result = report.summarize("unused-fixture.csv", tmp_path)
    saved = json.loads((tmp_path / "summary.json").read_text(encoding="utf-8"))
    assert result["families"]["wb"]["hybrid_promising_by_frozen_rule"] is False
    assert saved["families"]["wb"]["hybrid_promising_by_frozen_rule"] is False
