import numpy as np
import pytest

from ripecheck_ml.perturb import CONDITIONS, daylight, masks, perturb


@pytest.mark.parametrize("family,severity", CONDITIONS)
def test_full_resolution_transforms_deterministic_preserve_input(family, severity):
    rgb = np.random.default_rng(1234).integers(0, 256, (39, 57, 3), dtype=np.uint8)
    original = rgb.copy()
    a, b = perturb(rgb, family, severity), perturb(rgb, family, severity)
    assert a.shape == rgb.shape and a.dtype == np.uint8
    assert np.array_equal(a, b) and np.array_equal(rgb, original)
    assert np.array_equal(perturb(rgb, family, 0), rgb)


def test_physical_direction_clipping_and_spatial_blur():
    gray = np.full((21, 21, 3), 128, np.uint8)
    warm, cool = perturb(gray, "wb", -1500), perturb(gray, "wb", 1500)
    assert warm[0, 0, 0] > warm[0, 0, 2] and cool[0, 0, 2] > cool[0, 0, 0]
    assert np.array_equal(perturb(np.full_like(gray, 255), "exposure", 1), np.full_like(gray, 255))
    assert perturb(gray, "exposure", -1).max() < 128
    dot = np.zeros_like(gray)
    dot[10, 10] = 255
    motion = perturb(dot, "motion", 5)
    assert motion[10, 8, 0] > 0 and motion[9, 10, 0] == 0
    assert perturb(dot, "gaussian", 2)[9, 10, 0] > 0
    with pytest.raises(ValueError):
        perturb(gray, "motion", 4)
    with pytest.raises(ValueError):
        daylight(3000)


def test_raw_mask_can_include_background_after_darkening_and_reports_fallback():
    white = np.ones((3, 128, 128), np.float32)
    raw, effective, fallback = masks(white)
    assert raw.sum() == 0 and 0 < effective.mean() < 1 and fallback
    dark = white * 0.6
    raw, effective, fallback = masks(dark)
    assert raw.all() and effective.all() and not fallback
    boundary = np.full((3, 128, 128), 0.1, np.float32)
    boundary[0] = 0.95
    # float32(.95) < float64(.95): features admit these pixels before any fallback.
    raw, effective, fallback = masks(boundary)
    assert raw.all() and effective.all() and not fallback


def test_colour_lookup_is_byte_identical_to_direct_math(tmp_path):
    from ripecheck_ml.perturb import encode, linear, prepare_lut, wb_matrix

    rgb = np.random.default_rng(18).integers(0, 256, (257, 301, 3), dtype=np.uint8)
    for ev in (-1, -0.5, 0.5, 1):
        assert np.array_equal(perturb(rgb, "exposure", ev), encode(linear(rgb) * 2**ev))
    prepare_lut(-1500, tmp_path)
    reference = encode(linear(rgb) @ wb_matrix(-1500).T)
    assert np.array_equal(perturb(rgb, "wb", -1500, lut_dir=tmp_path), reference)
    from ripecheck_ml.preprocess import PreprocessSpec, preprocess

    spec = PreprocessSpec(224, 224, (0.485, 0.456, 0.406), (0.229, 0.224, 0.225))
    crop = {"x": 7, "y": 3, "width": 242, "height": 241}
    assert np.array_equal(
        preprocess(reference, crop, spec), preprocess(perturb(rgb, "wb", -1500, lut_dir=tmp_path), crop, spec)
    )
    assert np.array_equal(perturb(rgb, "mixed", 1, lut_dir=tmp_path), perturb(rgb, "mixed", 1))
