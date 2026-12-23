"""ripecheck-preprocess-v1 — canonical image → tensor transform.

A float64 port of ``web/src/inference/preprocess.ts``. Both implementations are checked
against ``contracts/golden/preprocess-v1.json`` so training, offline evaluation and the
browser feed the model identical pixels. See ``docs/MODEL_CONTRACT.md``.
"""

from __future__ import annotations

import io
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps

PREPROCESSING_ID = "ripecheck-preprocess-v1"


class PreprocessError(ValueError):
    pass


@dataclass(frozen=True)
class PreprocessSpec:
    width: int
    height: int
    mean: tuple[float, float, float]
    std: tuple[float, float, float]

    @classmethod
    def from_mapping(cls, m: Mapping) -> PreprocessSpec:
        return cls(int(m["width"]), int(m["height"]), tuple(m["mean"]), tuple(m["std"]))


def golden_pattern(width: int, height: int) -> np.ndarray:
    """Deterministic synthetic RGBA test image (same formula as TS ``goldenPattern``)."""
    y, x = np.mgrid[0:height, 0:width].astype(np.int64)
    img = np.empty((height, width, 4), dtype=np.uint8)
    img[..., 0] = (x * 7 + y * 3) % 256
    img[..., 1] = (x * y) % 256
    img[..., 2] = (x + 2 * y) % 256
    img[..., 3] = 255
    return img


def _crop_tuple(crop: Mapping | Sequence[int]) -> tuple[int, int, int, int]:
    vals = (crop["x"], crop["y"], crop["width"], crop["height"]) if isinstance(crop, Mapping) else tuple(crop)
    if not all(isinstance(v, (int, np.integer)) and not isinstance(v, bool) for v in vals):
        raise PreprocessError("crop must be a positive integer rectangle")
    x, y, w, h = (int(v) for v in vals)
    if w <= 0 or h <= 0:
        raise PreprocessError("crop must be a positive integer rectangle")
    return x, y, w, h


def crop_rgb(img: np.ndarray, crop: Mapping | Sequence[int]) -> np.ndarray:
    """Step 1: crop to float64 planes ``[3, h, w]`` with values 0..255."""
    if img.ndim != 3 or img.shape[2] not in (3, 4) or img.dtype != np.uint8:
        raise PreprocessError("image must be uint8 HxWx3 or HxWx4")
    x, y, w, h = _crop_tuple(crop)
    ih, iw = img.shape[:2]
    if x < 0 or y < 0 or x + w > iw or y + h > ih:
        raise PreprocessError("crop lies outside the image")
    region = img[y : y + h, x : x + w, :3]
    return np.ascontiguousarray(region.transpose(2, 0, 1), dtype=np.float64)


def box_downsample(planes: np.ndarray, out_w: int, out_h: int) -> np.ndarray:
    """Step 2: integer box pre-filter, k = max(1, floor(min(w/outW, h/outH)))."""
    _, h, w = planes.shape
    k = max(1, int(np.floor(min(w / out_w, h / out_h))))
    if k == 1:
        return planes
    nw, nh = w // k, h // k
    blocks = planes[:, : nh * k, : nw * k].reshape(3, nh, k, nw, k)
    # TS sums row by row (dy outer, dx inner) then multiplies by 1/k². Summation order
    # changes float64 results only at ~1e-13, far below the golden tolerance.
    return blocks.sum(axis=(2, 4)) * (1.0 / (k * k))


def bilinear_resize(planes: np.ndarray, out_w: int, out_h: int) -> np.ndarray:
    """Step 3: bilinear, half-pixel centres, edge clamping, no antialiasing."""
    _, h, w = planes.shape
    sx = w / out_w
    sy = h / out_h
    fx = np.clip((np.arange(out_w, dtype=np.float64) + 0.5) * sx - 0.5, 0, w - 1)
    x0 = np.floor(fx).astype(np.int64)
    x1 = np.minimum(x0 + 1, w - 1)
    wx = fx - x0
    fy = np.clip((np.arange(out_h, dtype=np.float64) + 0.5) * sy - 0.5, 0, h - 1)
    y0 = np.floor(fy).astype(np.int64)
    y1 = np.minimum(y0 + 1, h - 1)
    wy = (fy - y0)[:, None]

    r0 = planes[:, y0, :]
    r1 = planes[:, y1, :]
    a, b = r0[:, :, x0], r0[:, :, x1]
    c, d = r1[:, :, x0], r1[:, :, x1]
    top = a + (b - a) * wx
    bottom = c + (d - c) * wx
    return top + (bottom - top) * wy


def preprocess(img: np.ndarray, crop: Mapping | Sequence[int], spec: PreprocessSpec | Mapping) -> np.ndarray:
    """Full pipeline → float32 ``[3, H, W]`` (add a batch axis for NCHW models)."""
    if not isinstance(spec, PreprocessSpec):
        spec = PreprocessSpec.from_mapping(spec)
    planes = crop_rgb(img, crop)
    filtered = box_downsample(planes, spec.width, spec.height)
    resized = bilinear_resize(filtered, spec.width, spec.height)
    mean = np.asarray(spec.mean, dtype=np.float64)[:, None, None]
    std = np.asarray(spec.std, dtype=np.float64)[:, None, None]
    out = ((resized / 255 - mean) / std).astype(np.float32)
    if not np.all(np.isfinite(out)):
        raise PreprocessError("preprocessing produced non-finite values")
    return out


_SRGB_PROFILE = ImageCms.createProfile("sRGB")


def load_image_srgb(path: str | Path) -> np.ndarray:
    """Decode an image file as uint8 RGB ``HxWx3`` matching what the browser sees.

    * EXIF orientation is applied (browsers do this for ``<img>`` and
      ``createImageBitmap(..., {imageOrientation: 'from-image'})``).
    * An embedded ICC profile (e.g. iPhone Display P3) is converted to sRGB, as browsers
      do when drawing to a default sRGB canvas. PIL does neither by default, which is a
      classic source of train/serve skew.
    """
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        icc = im.info.get("icc_profile")
        if icc:
            try:
                src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                im = ImageCms.profileToProfile(im.convert("RGB"), src, _SRGB_PROFILE, outputMode="RGB")
            except (ImageCms.PyCMSError, OSError):
                im = im.convert("RGB")
        else:
            im = im.convert("RGB")
        return np.asarray(im, dtype=np.uint8).copy()


def default_crop(width: int, height: int, fraction: float = 0.8) -> dict[str, int]:
    """Mirror of web ``defaultCrop``: largest centred square scaled by ``fraction``.

    JS ``Math.round`` rounds .5 up; Python's ``round`` is banker's rounding, so use floor(x+0.5).
    """
    if width <= 0 or height <= 0:
        raise PreprocessError("size must be positive")
    short = min(width, height)
    side = max(min(32, width, height), int(np.floor(short * fraction + 0.5)))
    return {"x": (width - side) // 2, "y": (height - side) // 2, "width": side, "height": side}
