"""Deterministic full-resolution capture perturbations, frozen in ROBUSTNESS_EVALUATION.md."""

from __future__ import annotations

import io
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy.ndimage import uniform_filter1d

CONDITIONS = [("clean", 0)] + [("wb", x) for x in (-1500, -1000, -500, 500, 1000, 1500)]
CONDITIONS += [("exposure", x) for x in (-1, -0.5, 0.5, 1)]
CONDITIONS += [("gaussian", x) for x in (1, 2, 4)] + [("motion", x) for x in (5, 11)]
CONDITIONS += [("jpeg", x) for x in (90, 60, 30)] + [("mixed", 1)]
RGB_XYZ = np.array(
    [
        [0.4123907993, 0.3575843394, 0.1804807884],
        [0.2126390059, 0.7151686788, 0.0721923154],
        [0.0193308187, 0.1191947798, 0.9505321522],
    ]
)
BRADFORD = np.array([[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]])


def key(condition):
    return f"{condition[0]}-{condition[1]:g}"


def linear(rgb):
    x = rgb.astype(np.float64) / 255
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def encode(x):
    x = np.clip(x, 0, 1)
    return np.rint(255 * np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)).astype(np.uint8)


def daylight(t):
    if not 4000 <= t <= 25000:
        raise ValueError("daylight approximation requires 4000–25000 K")
    x = (
        -4.607e9 / t**3 + 2.9678e6 / t**2 + 99.11 / t + 0.244063
        if t <= 7000
        else -2.0064e9 / t**3 + 1.9018e6 / t**2 + 247.48 / t + 0.237040
    )
    y = -3 * x * x + 2.87 * x - 0.275
    return np.array([x / y, 1, (1 - x - y) / y])


@lru_cache
def wb_matrix(delta):
    ratio = (BRADFORD @ daylight(6500 + delta)) / (BRADFORD @ daylight(6500))
    return np.linalg.inv(RGB_XYZ) @ np.linalg.inv(BRADFORD) @ np.diag(ratio) @ BRADFORD @ RGB_XYZ


def prepare_lut(delta, directory):
    """Cache the exact rendered transform for all 2**24 uint8 RGB colours.

    This is image-independent math, not fitted data. Build on CPU, in bounded chunks,
    before workers or a CUDA model start. Cross-check a different image row width.
    """
    path = Path(directory) / f"bradford-daylight-v1-{delta:g}.npy"
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp.npy")
    table = np.lib.format.open_memmap(temporary, mode="w+", dtype=np.uint8, shape=(2**24, 3))
    for start in range(0, 2**24, 2**16):
        indices = np.arange(start, start + 2**16, dtype=np.uint32)
        rgb = np.stack([(indices >> 16) & 255, (indices >> 8) & 255, indices & 255], axis=-1).astype(np.uint8)
        a = encode(linear(rgb.reshape(256, 256, 3)) @ wb_matrix(delta).T).reshape(-1, 3)
        b = encode(linear(rgb.reshape(128, 512, 3)) @ wb_matrix(delta).T).reshape(-1, 3)
        if not np.array_equal(a, b):
            raise ValueError("white-balance lookup differs from direct transform")
        table[start : start + len(indices)] = a
    table.flush()
    del table
    temporary.replace(path)
    return path


@lru_cache(maxsize=6)
def load_lut(path):
    table = np.load(path, mmap_mode="r")
    if table.dtype != np.uint8 or table.shape != (2**24, 3):
        raise ValueError("invalid white-balance lookup")
    return table


@lru_cache
def exposure_lut(severity):
    return encode(linear(np.arange(256, dtype=np.uint8)) * 2**severity)


def perturb(rgb, family, severity, *, lut_dir=None):
    if rgb.dtype != np.uint8 or rgb.ndim != 3 or rgb.shape[-1] != 3:
        raise ValueError("expected full-resolution uint8 HWC RGB")
    if family not in {c[0] for c in CONDITIONS}:
        raise ValueError("unknown perturbation")
    if not np.isfinite(severity):
        raise ValueError("finite severity required")
    if severity == 0:
        return rgb.copy()
    if family == "wb":
        if lut_dir is not None:
            table = load_lut(prepare_lut(severity, lut_dir))
            index = (rgb[..., 0].astype(np.uint32) << 16) | (rgb[..., 1].astype(np.uint32) << 8) | rgb[..., 2]
            return np.asarray(table[index]).copy()
        return encode(linear(rgb) @ wb_matrix(severity).T)
    if family == "exposure":
        return exposure_lut(severity)[rgb]
    if family == "gaussian":
        if severity < 0:
            raise ValueError("sigma must be positive")
        return np.asarray(Image.fromarray(rgb).filter(ImageFilter.GaussianBlur(severity))).copy()
    if family == "motion":
        if severity < 1 or severity % 2 != 1:
            raise ValueError("motion length must be a positive odd integer")
        return np.rint(uniform_filter1d(rgb.astype(float), int(severity), axis=1, mode="reflect")).astype(np.uint8)
    if family == "jpeg":
        if not 1 <= severity <= 100 or int(severity) != severity:
            raise ValueError("JPEG quality must be an integer 1–100")
        stream = io.BytesIO()
        Image.fromarray(rgb).save(
            stream, format="JPEG", quality=int(severity), subsampling=2, optimize=False, progressive=False
        )
        stream.seek(0)
        with Image.open(stream) as image:
            return np.asarray(image.convert("RGB")).copy()
    if family == "mixed":
        return perturb(perturb(perturb(rgb, "wb", -1500, lut_dir=lut_dir), "exposure", -0.5), "jpeg", 60)
    raise ValueError("clean severity must be zero")


def masks(chw):
    from .baselines import _rgb_to_hsv

    # Match foreground_features, including comparisons at threshold boundaries.
    rgb = np.clip(chw.transpose(1, 2, 0), 0, 1).astype(np.float64)
    hsv = _rgb_to_hsv(rgb)
    raw = (hsv[..., 2] < 0.95) & ((hsv[..., 1] > 0.08) | (hsv[..., 2] < 0.70))
    effective = raw.copy()
    fallback = raw.mean() < 0.01
    if fallback:
        yy, xx = np.ogrid[: raw.shape[0], : raw.shape[1]]
        effective = ((yy + 0.5) / raw.shape[0] - 0.5) ** 2 + ((xx + 0.5) / raw.shape[1] - 0.5) ** 2 < 0.35**2
    return raw, effective, fallback
