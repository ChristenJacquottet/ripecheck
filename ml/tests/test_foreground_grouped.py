from dataclasses import replace

import numpy as np
import pytest

from ripecheck_ml.baselines import select_baseline, valid_selection
from ripecheck_ml.foreground import circular_hue, fit_hgb, foreground_features, probabilities
from ripecheck_ml.grouped import days_to_stage4, development_samples, grouped_folds, storage_folds
from ripecheck_ml.manifest import Manifest, Sample
from ripecheck_ml.metrics import ordinal_metrics


def sample(fruit, stage="1", day=1, session="T10", split="train"):
    return Sample(
        f"{fruit}-{day}-{stage}",
        "unused.jpg",
        fruit,
        session,
        f"2026-01-{day:02d}T00:00:00Z",
        999,
        {"1": "firm", "2": "breaking", "3": "ready", "4": "ready", "5": "overripe"}[stage],
        "fixture",
        "CC0",
        split=split,
        extra={"provided_stage": stage},
    )


def test_circular_hue_handles_wrap_and_achromatic_pixels():
    mean, co, si, r = circular_hue(np.array([0.99, 0.01]), np.ones(2))
    assert min(mean, 1 - mean) < 1e-12 and co > 0.99 and abs(si) < 1e-12 and r > 0.99
    assert circular_hue(np.array([0.1, 0.8]), np.zeros(2)) == (0, 0, 0, 0)


@pytest.mark.parametrize("value", [0.0, 0.9, 1.0])
def test_foreground_features_are_finite_on_uniform_images(value):
    f = foreground_features(np.full((3, 32, 32), value))
    assert np.isfinite(list(f.values())).all()
    assert f["edge_abs_mean"] == 0
    assert not any(name.startswith(("fruit", "day", "stage", "storage", "session", "filename")) for name in f)


def test_foreground_statistics_exclude_white_padding_and_measure_texture():
    image = np.ones((3, 40, 40))
    image[:, 8:32, 8:32] = np.array([0.2, 0.5, 0.1])[:, None, None]
    f = foreground_features(image)
    assert f["rgb_g_fg_mean"] == 0.5
    assert sum(f[f"chromatic_{c}"] for c in "rgb") == pytest.approx(1)
    image[:, 10:30:2, 10:30:2] *= 0.5
    assert foreground_features(image)["edge_abs_mean"] > f["edge_abs_mean"]


def test_histogram_boosting_learns_and_aligns_missing_class_columns():
    x = np.repeat([[0.0, 0.1], [0.9, 1.0]], 70, axis=0)
    y = np.repeat([1, 3], 70)
    model = fit_hgb(x, y)
    p = probabilities(model, x, 4)
    assert np.array_equal(p.argmax(1), y)
    assert (p[:, [0, 2]] == 0).all() and np.allclose(p.sum(1), 1)


def test_strongest_baseline_choice_is_bound_to_development_scores_and_manifest():
    scores = {"baseline-color": 0.6, "baseline-foreground-hgb": 0.8}
    selection = select_baseline(scores, "digest", protocol="fruit-grouped CV")
    assert valid_selection(selection, "baseline-foreground-hgb", "digest")
    assert not valid_selection(selection, "baseline-color", "digest")
    assert not valid_selection(selection, "baseline-foreground-hgb", "other")
    assert not valid_selection({**selection, "scope": "test"}, "baseline-foreground-hgb", "digest")
    with pytest.raises(ValueError):
        select_baseline({"baseline-color": 0.8}, "digest", protocol="incomplete")


def test_grouped_folds_never_share_fruit_and_storage_folds_keep_whole_fruit():
    rows = [
        sample(str(i), stage=str(j + 1), day=j + 1, session="T10" if i % 2 else "T20")
        for i in range(20)
        for j in range(4)
    ]
    seen = []
    for train, val in grouped_folds(rows, ["firm", "breaking", "ready", "overripe"]):
        assert not ({rows[i].fruit_id for i in train} & {rows[i].fruit_id for i in val})
        seen.extend(val)
    assert sorted(seen) == list(range(len(rows)))
    folds = storage_folds(rows)
    assert folds["Tam"] is None
    rows.append(replace(rows[0], sample_id="different-session", session_id="T10"))
    tr, ev = storage_folds(rows)["T10"]
    assert not ({rows[i].fruit_id for i in tr} & {rows[i].fruit_id for i in ev})


def test_development_rejects_any_original_test_fruit_overlap(tmp_path):
    rows = [sample("a"), sample("a", day=2, split="test")]
    m = Manifest(tmp_path, tmp_path / "m.csv", rows, None)
    with pytest.raises(ValueError, match="overlaps"):
        development_samples(m)


def test_days_target_uses_observed_stage4_not_stage3_or_existing_ready_days():
    rows = [
        sample("a", "1", 1),
        sample("a", "3", 3),
        sample("a", "4", 5),
        sample("a", "5", 7),
        sample("censored", "3", 3),
    ]
    idx, y = days_to_stage4(rows)
    assert idx.tolist() == [0, 1, 2] and y.tolist() == [4, 2, 0]


def test_ordinal_distances_respect_class_order_and_empty_denominators():
    assert ordinal_metrics([0, 1, 2, 3], [3, 2, 2, 3]) == {"ordinal_mae": 1, "within_one_stage_accuracy": 0.75}
    assert np.isnan(ordinal_metrics([], [])["ordinal_mae"])
    with pytest.raises(ValueError):
        ordinal_metrics([0], [0, 1])
