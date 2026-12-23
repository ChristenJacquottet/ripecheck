from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from ripecheck_ml import augmented
from ripecheck_ml import mask_diagnostics as diagnostic
from ripecheck_ml.perturb import masks


def test_frozen_config_and_seeds():
    cfg = augmented.configuration(Path(__file__).resolve().parents[2])
    expected = {
        "brightness": 0.2,
        "contrast": 0.2,
        "saturation": 0.1,
        "hue": 0.02,
        "white_balance": 0.12,
        "blur_p": 0.25,
        "jpeg_p": 0.4,
        "noise_p": 0.25,
        "bg_replace_p": 0.6,
        "rotation_deg": 15,
        "crop_jitter": 0.12,
        "crop_scale": 0.15,
        "cache_size": 256,
        "cache_context": 1.15,
    }
    assert all(getattr(cfg, k) == v for k, v in expected.items())
    assert cfg.device == "cpu" and augmented.K == 8
    assert augmented.copy_seed("a", 0) == augmented.copy_seed("a", 0)
    assert len({augmented.copy_seed(s, i) for s in ("a", "b") for i in range(8)}) == 16
    with pytest.raises(ValueError):
        augmented.copy_seed("a", 8)


def test_real_augmentation_reproducible_across_order_preserves_cpu_rng_input_and_shape(monkeypatch):
    import torch

    monkeypatch.setattr(torch.cuda, "_lazy_init", lambda: pytest.fail("CUDA must never initialize"))
    cfg = augmented.configuration(Path(__file__).resolve().parents[2])
    rgb = np.random.default_rng(2).integers(0, 256, (64, 64, 3), dtype=np.uint8)
    original = rgb.copy()
    crop = {"x": 4, "y": 4, "width": 56, "height": 56}
    state = torch.get_rng_state().clone()
    first = {i: augmented.augmented_copy(rgb, crop, cfg, "s", i) for i in range(3)}
    for i in reversed(range(3)):
        image, rect = augmented.augmented_copy(rgb, crop, cfg, "s", i)
        assert np.array_equal(image, first[i][0]) and rect == first[i][1]
        assert image.shape == rgb.shape and image.dtype == np.uint8
    assert not np.array_equal(first[0][0], first[1][0])
    assert np.array_equal(rgb, original) and torch.equal(state, torch.get_rng_state())


def test_test_split_is_rejected_before_any_image_access():
    augmented.require_development([SimpleNamespace(split="train"), SimpleNamespace(split="val")])
    for split in ("test", "", "unknown"):
        with pytest.raises(ValueError, match="forbidden"):
            augmented.require_development([SimpleNamespace(split=split)])


def test_colour_normalization_uses_only_provided_fit_rows(monkeypatch):
    x = np.arange(4 * 33).reshape(4, 33).astype(float)
    seen = {}

    def fit(z, y, k, l2):
        seen.update(z=z, y=y, k=k, l2=l2)
        return np.zeros((33, 4)), np.zeros(4)

    monkeypatch.setattr(augmented.baselines, "fit_logreg", fit)
    result = augmented.fit_colour(x[:2], np.array([0, 1]), 0.01)
    assert np.array_equal(result["mu"], x[:2].mean(0))
    assert np.allclose(seen["z"].mean(0), 0)
    assert seen["z"].shape == (2, 33) and seen["l2"] == 0.01
    assert not np.array_equal(result["mu"], x.mean(0))


def test_mask_state_transitions_identify_upper_v_crossing_and_match_feature_mask():
    # Saturated foreground becomes too bright: V passes .95, so the raw mask excludes it.
    before = np.array([[[0.94, 0.5]], [[0.4, 0.5]], [[0.4, 0.5]]])
    after = np.array([[[0.96, 0.5]], [[0.4, 0.5]], [[0.4, 0.5]]])
    values, maps, matrix = diagnostic.threshold_transition(before, after)
    assert values[diagnostic.CROSSINGS.index("foreground_exit")] == 0.5
    assert values[diagnostic.CROSSINGS.index("V95_up")] == 0.5
    assert values[diagnostic.CROSSINGS.index("S08_down")] == 0
    assert matrix.sum() == 1 and maps.shape == (8, 1, 2)
    assert np.array_equal(diagnostic.foreground_state(diagnostic.states(before)), masks(before)[0])
    points = diagnostic.crossing_examples(before, after)
    assert points[0]["y"] == 0 and points[0]["x"] == 0


def test_saturation_and_darkness_thresholds_are_separate():
    before = np.array([[[0.8, 0.71]], [[0.8, 0.71]], [[0.8, 0.71]]])
    after = np.array([[[0.8, 0.69]], [[0.7, 0.69]], [[0.7, 0.69]]])
    values, _, _ = diagnostic.threshold_transition(before, after)
    assert values[diagnostic.CROSSINGS.index("S08_up")] == 0.5
    assert values[diagnostic.CROSSINGS.index("V70_down")] == 0.5
    assert values[diagnostic.CROSSINGS.index("foreground_entry")] == 1


def test_colour_bin_transitions_have_no_foreground_mask_and_include_endpoint_one():
    before, after = np.full((3, 2, 2), 0.5), np.ones((3, 2, 2))
    transition = diagnostic.histogram_transitions(before, after)
    assert transition["value"][4, 8] == 1
    assert transition["saturation"][0, 0] == 1
    assert all(np.isclose(m.sum(), 1) for m in transition.values())


def test_logit_parts_exactly_reconstruct_fixed_margin_change():
    rng = np.random.default_rng(3)
    a, b = rng.normal(size=(2, 33)), rng.normal(size=(2, 33))
    sd, w = rng.uniform(0.1, 1, 33), rng.normal(size=(33, 4))
    truth, wrong = np.array([0, 2]), np.array([1, 3])
    pieces = diagnostic.logit_margin_parts(a, b, sd, w, truth, wrong)
    delta = (b - a) / sd @ w
    expected = delta[np.arange(2), truth] - delta[np.arange(2), wrong]
    assert np.allclose(sum(pieces.values()), expected, rtol=1e-12, atol=1e-12)
    assert set(pieces) == set(diagnostic.GROUPS)
    with pytest.raises(ValueError):
        diagnostic.logit_margin_parts(a[:, :2], b[:, :2], sd, w, truth, wrong)


def test_new_oof_reader_reuses_controls_and_rejects_misaligned_predictions(tmp_path):
    from ripecheck_ml.augmented_report import METHODS, load_oof
    from ripecheck_ml.perturb import CONDITIONS, key

    old, new = tmp_path / "old", tmp_path / "new"
    samples = [SimpleNamespace(sample_id=f"s{i}") for i in range(5)]
    expected = np.array([[0.1, 0.2, 0.3, 0.4]])
    for i in range(5):
        for folder in (old, new):
            (folder / f"cv-{i + 1}").mkdir(parents=True)
        for condition in CONDITIONS:
            common = {"ids": np.array([f"s{i}"]), "indices": np.array([i])}
            name = key(condition) + ".npz"
            np.savez(old / f"cv-{i + 1}" / name, **common, mask=np.zeros((1, 4)), **{m: expected for m in METHODS[:4]})
            np.savez(new / f"cv-{i + 1}" / name, **common, color_augmented=expected, foreground_augmented=expected)
    predictions, _ = load_oof(samples, new, old)
    assert set(predictions["clean-0"]) == set(METHODS)
    assert np.array_equal(predictions["clean-0"]["cnn"], np.repeat(expected, 5, axis=0))
    np.savez(new / "cv-1/clean-0.npz", ids=np.array(["wrong-photo"]), indices=np.array([0]))
    with pytest.raises(ValueError, match="sample IDs"):
        load_oof(samples, new, old)


def test_family_loss_differences_have_frozen_sign_and_paired_intervals():
    from ripecheck_ml.augmented_report import METHODS, family_results
    from ripecheck_ml.perturb import CONDITIONS, key

    losses = dict(zip(METHODS, (0.05, 0.1, 0.2, 0.3, 0.04, 0.03), strict=True))
    values = {
        key(c): {
            m: {"macro_recall_all_scored": np.full(4, 0.8 - (0 if c[0] == "clean" else losses[m]))} for m in METHODS
        }
        for c in CONDITIONS
    }
    result = family_results(values)
    for family in result.values():
        assert family["descriptive_least_degradation"] == "foreground-augmented"
        paired = family["paired_loss_differences"]
        assert paired["foreground-augmented"]["cnn"]["value"] == pytest.approx(-0.02)
        assert paired["foreground-augmented"]["foreground-hgb"]["ci95"][1] == pytest.approx(-0.17)
        assert paired["cnn"]["foreground-augmented"]["value"] == pytest.approx(0.02)


def test_mask_exit_attribution_separates_brightness_from_losing_darkness_branch():
    from ripecheck_ml.augmented_report import mask_exit_attribution

    matrix = np.zeros((1, 8, 8))
    matrix[0, 6, 2] = 0.6  # selected saturated pixel crosses V=.95
    matrix[0, 5, 4] = 0.3  # selected achromatic pixel crosses V=.70
    matrix[0, 6, 6] = 0.1  # no membership change
    bright, other = mask_exit_attribution(matrix)
    assert bright[0] == 0.6 and other[0] == 0.3
