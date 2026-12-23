import json

import numpy as np
import pytest
from PIL import Image

from ripecheck_ml import golden
from ripecheck_ml.preprocess import (
    PreprocessError,
    default_crop,
    golden_pattern,
    load_image_srgb,
    preprocess,
)

SPEC = {"width": 224, "height": 224, "mean": [0.5, 0.5, 0.5], "std": [0.25, 0.25, 0.25]}


def test_committed_golden_file_matches_implementation():
    committed = json.loads(golden.GOLDEN_PATH.read_text(encoding="utf-8"))
    fresh = golden.build()
    assert committed["preprocessing"] == "ripecheck-preprocess-v1"
    assert len(committed["cases"]) >= 4
    for c, f in zip(committed["cases"], fresh["cases"], strict=True):
        assert c["name"] == f["name"]
        assert c["expected"]["length"] == f["expected"]["length"]
        np.testing.assert_allclose(c["expected"]["sum_per_channel"], f["expected"]["sum_per_channel"], atol=1e-4)
        for a, b in zip(c["expected"]["samples"], f["expected"]["samples"], strict=True):
            assert a["index"] == b["index"]
            assert a["value"] == pytest.approx(b["value"], abs=committed["tolerance"])


def test_identity_is_pure_normalisation():
    img = golden_pattern(224, 224)
    out = preprocess(img, {"x": 0, "y": 0, "width": 224, "height": 224}, SPEC)
    expected = ((img[..., :3].transpose(2, 0, 1) / 255 - 0.5) / 0.25).astype(np.float32)
    np.testing.assert_array_equal(out, expected)


def test_uniform_image_stays_uniform_through_box_and_bilinear():
    img = np.full((900, 1200, 4), (200, 100, 50, 255), dtype=np.uint8)
    out = preprocess(img, {"x": 100, "y": 0, "width": 900, "height": 900}, SPEC)
    for c, v in enumerate((200, 100, 50)):
        np.testing.assert_allclose(out[c], (v / 255 - 0.5) / 0.25, atol=1e-6)


def test_rgb_and_rgba_inputs_agree():
    img = golden_pattern(300, 200)
    crop = {"x": 10, "y": 10, "width": 150, "height": 150}
    np.testing.assert_array_equal(preprocess(img, crop, SPEC), preprocess(img[..., :3].copy(), crop, SPEC))


@pytest.mark.parametrize(
    "crop",
    [
        {"x": -1, "y": 0, "width": 10, "height": 10},
        {"x": 0, "y": 0, "width": 0, "height": 10},
        {"x": 95, "y": 0, "width": 10, "height": 10},
        {"x": 0.5, "y": 0, "width": 10, "height": 10},
    ],
)
def test_invalid_crops_rejected(crop):
    with pytest.raises(PreprocessError):
        preprocess(golden_pattern(100, 100), crop, SPEC)


def test_default_crop_matches_web_rounding():
    # JS Math.round rounds half up; the port uses floor(x + 0.5) rather than banker's round().
    assert default_crop(640, 480) == {"x": 128, "y": 48, "width": 384, "height": 384}
    assert default_crop(1000, 1000) == {"x": 100, "y": 100, "width": 800, "height": 800}
    assert default_crop(20, 10) == {"x": 5, "y": 0, "width": 10, "height": 10}
    assert default_crop(10000, 1251)["width"] == 1001  # 1000.8 → 1001


def test_exif_orientation_applied(tmp_path):
    img = Image.new("RGB", (300, 200), (255, 0, 0))
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90° CW on display
    path = tmp_path / "rotated.jpg"
    img.save(path, exif=exif)
    arr = load_image_srgb(path)
    assert arr.shape == (300, 200, 3)
