"""Deterministic Stage-1 avocado detector geometry, NMS, and auto-crop decision boundary.

Shared algorithmic specification for Python, Web (TypeScript / ONNX Runtime Web), and
iOS (Swift / Core ML). Every geometric operation uses float64 arithmetic with half-up
rounding (``floor(x + 0.5)``) and reuses ``ripecheck-preprocess-v1``'s exact box
prefilter + half-pixel bilinear resize so training, offline evaluation, Web, and iOS
produce bit-identical crops and decisions.

Golden vectors live in ``contracts/golden/detector-geometry-v1.json`` and are generated
by ``ripecheck-ml detector golden``. See ``docs/DETECTOR.md``.
"""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .detector_contract import (
    DEFAULT_CONFIDENCE_THRESHOLD,
    DEFAULT_CROP_PADDING_FRACTION,
    DEFAULT_LETTERBOX_PAD_VALUE,
    DEFAULT_MAX_BOX_FRACTION,
    DEFAULT_MIN_BOX_FRACTION,
    DEFAULT_NMS_IOU_THRESHOLD,
)
from .paths import DETECTOR_GOLDEN_PATH
from .preprocess import bilinear_resize, box_downsample, golden_pattern

DETECTOR_GEOMETRY_VERSION = "ripecheck-detector-geometry-v1"
GOLDEN_TOLERANCE = 1e-5
DEFAULT_COMPETING_AREA_RATIO = 0.45
DEFAULT_COMPETING_OVERLAP_IOU = 0.10
MULTI_AVOCADO_POLICIES = ("reject", "largest-centered")


class DetectorError(ValueError):
    """Raised when detector inputs, outputs, or geometry parameters are invalid."""


def _round_half_up(value: float) -> int:
    """Round half-integers toward +infinity (matches JS Math.floor(x + 0.5) and Swift)."""
    if not math.isfinite(value):
        raise DetectorError(f"expected finite number, got {value!r}")
    return int(math.floor(value + 0.5))


def _require_pos_int(value: int, name: str) -> int:
    if not isinstance(value, (int, np.integer)) or isinstance(value, bool) or int(value) <= 0:
        raise DetectorError(f"{name} must be a positive integer, got {value!r}")
    return int(value)


@dataclass(frozen=True)
class LetterboxParams:
    image_w: int
    image_h: int
    input_size: int
    pad_value: int
    scale: float
    new_w: int
    new_h: int
    pad_left: int
    pad_right: int
    pad_top: int
    pad_bottom: int
    scale_x: float
    scale_y: float

    def to_dict(self) -> dict[str, int | float]:
        return {
            "image_w": self.image_w,
            "image_h": self.image_h,
            "input_size": self.input_size,
            "pad_value": self.pad_value,
            "scale": self.scale,
            "new_w": self.new_w,
            "new_h": self.new_h,
            "pad_left": self.pad_left,
            "pad_right": self.pad_right,
            "pad_top": self.pad_top,
            "pad_bottom": self.pad_bottom,
            "scale_x": self.scale_x,
            "scale_y": self.scale_y,
        }


def compute_letterbox_params(
    image_w: int,
    image_h: int,
    input_size: int,
    pad: int = DEFAULT_LETTERBOX_PAD_VALUE,
) -> LetterboxParams:
    """Compute exact integer letterbox resize & padding parameters in float64."""
    w = _require_pos_int(image_w, "image_w")
    h = _require_pos_int(image_h, "image_h")
    size = _require_pos_int(input_size, "input_size")
    if not isinstance(pad, (int, np.integer)) or isinstance(pad, bool) or not (0 <= int(pad) <= 255):
        raise DetectorError(f"pad must be an integer in [0, 255], got {pad!r}")
    pad_i = int(pad)

    scale = min(size / w, size / h)
    new_w = max(1, min(size, _round_half_up(w * scale)))
    new_h = max(1, min(size, _round_half_up(h * scale)))
    pad_w = size - new_w
    pad_h = size - new_h
    pad_left = pad_w // 2
    pad_right = pad_w - pad_left
    pad_top = pad_h // 2
    pad_bottom = pad_h - pad_top

    return LetterboxParams(
        image_w=w,
        image_h=h,
        input_size=size,
        pad_value=pad_i,
        scale=scale,
        new_w=new_w,
        new_h=new_h,
        pad_left=pad_left,
        pad_right=pad_right,
        pad_top=pad_top,
        pad_bottom=pad_bottom,
        scale_x=new_w / w,
        scale_y=new_h / h,
    )


def letterbox_preprocess(
    image: np.ndarray,
    input_size: int,
    pad: int = DEFAULT_LETTERBOX_PAD_VALUE,
) -> tuple[np.ndarray, LetterboxParams]:
    """Deterministically letterbox an sRGB uint8 ``HxWx3``/``HxWx4`` image to float32 ``[3, S, S]``.

    Uses ``ripecheck-preprocess-v1``'s exact float64 box prefilter + half-pixel bilinear
    resize, embeds the resized image inside a ``pad``-filled square canvas, and scales to
    ``[0.0, 1.0]`` as ``float32`` (NCHW channel order ``R, G, B``).
    """
    if not isinstance(image, np.ndarray) or image.ndim != 3 or image.shape[2] not in (3, 4) or image.dtype != np.uint8:
        raise DetectorError("image must be a uint8 numpy array with shape HxWx3 or HxWx4")
    h, w = int(image.shape[0]), int(image.shape[1])
    params = compute_letterbox_params(w, h, input_size, pad=pad)

    planes = np.ascontiguousarray(image[:, :, :3].transpose(2, 0, 1), dtype=np.float64)
    filtered = box_downsample(planes, params.new_w, params.new_h)
    resized = bilinear_resize(filtered, params.new_w, params.new_h)

    canvas = np.full((3, params.input_size, params.input_size), float(params.pad_value), dtype=np.float64)
    canvas[:, params.pad_top : params.pad_top + params.new_h, params.pad_left : params.pad_left + params.new_w] = (
        resized
    )
    tensor = (canvas / 255.0).astype(np.float32)
    if not np.all(np.isfinite(tensor)):
        raise DetectorError("letterbox preprocessing produced non-finite values")
    return tensor, params


def letterbox_box(bbox_xyxy: Sequence[float], params: LetterboxParams) -> tuple[float, float, float, float]:
    """Map source-image ``[x1, y1, x2, y2]`` into letterboxed input pixel coordinates."""
    if len(bbox_xyxy) != 4 or not all(math.isfinite(float(v)) for v in bbox_xyxy):
        raise DetectorError(f"bbox_xyxy must be 4 finite floats, got {bbox_xyxy!r}")
    x1, y1, x2, y2 = (float(v) for v in bbox_xyxy)
    return (
        x1 * params.scale_x + params.pad_left,
        y1 * params.scale_y + params.pad_top,
        x2 * params.scale_x + params.pad_left,
        y2 * params.scale_y + params.pad_top,
    )


def unletterbox_box(bbox_xyxy: Sequence[float], params: LetterboxParams) -> tuple[float, float, float, float]:
    """Map letterboxed ``[x1, y1, x2, y2]`` back to clamped source-image pixel coordinates."""
    if len(bbox_xyxy) != 4 or not all(math.isfinite(float(v)) for v in bbox_xyxy):
        raise DetectorError(f"bbox_xyxy must be 4 finite floats, got {bbox_xyxy!r}")
    x1, y1, x2, y2 = (float(v) for v in bbox_xyxy)
    sx1 = min(max((x1 - params.pad_left) / params.scale_x, 0.0), float(params.image_w))
    sy1 = min(max((y1 - params.pad_top) / params.scale_y, 0.0), float(params.image_h))
    sx2 = min(max((x2 - params.pad_left) / params.scale_x, 0.0), float(params.image_w))
    sy2 = min(max((y2 - params.pad_top) / params.scale_y, 0.0), float(params.image_h))
    return (sx1, sy1, sx2, sy2)


@dataclass(frozen=True)
class Detection:
    x1: float
    y1: float
    x2: float
    y2: float
    confidence: float
    class_id: int = 0
    source_index: int = 0

    @property
    def width(self) -> float:
        return max(0.0, self.x2 - self.x1)

    @property
    def height(self) -> float:
        return max(0.0, self.y2 - self.y1)

    @property
    def area(self) -> float:
        return self.width * self.height

    @property
    def cx(self) -> float:
        return (self.x1 + self.x2) * 0.5

    @property
    def cy(self) -> float:
        return (self.y1 + self.y2) * 0.5

    @property
    def bbox_xyxy(self) -> tuple[float, float, float, float]:
        return (self.x1, self.y1, self.x2, self.y2)

    def box_fraction(self, image_w: int, image_h: int) -> float:
        """Normalized linear span ``max(bw / image_w, bh / image_h)``, always in ``[0, 1]``."""
        return max(self.width / image_w, self.height / image_h)

    def to_dict(self) -> dict[str, int | float | list[float]]:
        return {
            "bbox_xyxy": [self.x1, self.y1, self.x2, self.y2],
            "confidence": self.confidence,
            "class_id": self.class_id,
            "source_index": self.source_index,
        }


def box_iou(
    a: Detection | Sequence[float],
    b: Detection | Sequence[float],
) -> float:
    """Compute exact float64 intersection-over-union for two ``xyxy`` boxes."""
    ax1, ay1, ax2, ay2 = (
        a.bbox_xyxy if isinstance(a, Detection) else (float(a[0]), float(a[1]), float(a[2]), float(a[3]))
    )
    bx1, by1, bx2, by2 = (
        b.bbox_xyxy if isinstance(b, Detection) else (float(b[0]), float(b[1]), float(b[2]), float(b[3]))
    )

    aw = max(0.0, ax2 - ax1)
    ah = max(0.0, ay2 - ay1)
    bw = max(0.0, bx2 - bx1)
    bh = max(0.0, by2 - by1)

    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    union = aw * ah + bw * bh - inter
    if union <= 0.0:
        return 0.0
    return inter / union


def _nms_sort_key(det: Detection) -> tuple[float, float, float, float, float, float, int]:
    """Total deterministic tie-breaking order for cross-language NMS parity."""
    return (-det.confidence, -det.area, det.x1, det.y1, det.x2, det.y2, det.source_index)


def deterministic_nms(
    detections: Sequence[Detection],
    iou_threshold: float = DEFAULT_NMS_IOU_THRESHOLD,
) -> list[Detection]:
    """Greedy single-class NMS with total deterministic tie-breaking.

    Suppresses a lower-ranked candidate iff ``IoU(kept, candidate) > iou_threshold``.
    """
    if not (math.isfinite(iou_threshold) and 0.0 < iou_threshold <= 1.0):
        raise DetectorError(f"iou_threshold must be in (0, 1], got {iou_threshold!r}")
    ordered = sorted(detections, key=_nms_sort_key)
    kept: list[Detection] = []
    for cand in ordered:
        if all(box_iou(prev, cand) <= iou_threshold for prev in kept):
            kept.append(cand)
    return kept


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return np.where(x >= 0, 1.0 / (1.0 + np.exp(-x)), np.exp(x) / (1.0 + np.exp(x)))


def _resolve_output_layout(arr: np.ndarray, output_layout: str) -> tuple[str, np.ndarray]:
    if arr.ndim == 3:
        if arr.shape[0] != 1:
            raise DetectorError(f"expected batch size 1, got shape {arr.shape}")
        mat = arr[0]
    elif arr.ndim == 2:
        mat = arr
    else:
        raise DetectorError(f"expected 2D or 3D raw detector output, got shape {arr.shape}")

    if output_layout == "cxcywh_conf_1x5xN":
        if mat.shape[0] != 5:
            raise DetectorError(f"cxcywh_conf_1x5xN expects shape [1, 5, N], got {arr.shape}")
        return output_layout, mat
    if output_layout == "xyxy_conf_cls_1xNx6":
        if mat.shape[1] != 6:
            raise DetectorError(f"xyxy_conf_cls_1xNx6 expects shape [1, N, 6], got {arr.shape}")
        return output_layout, mat
    if output_layout != "auto":
        raise DetectorError(f"unknown output_layout {output_layout!r}")

    is_5xn = mat.shape[0] == 5
    is_nx6 = mat.shape[1] == 6
    if is_5xn and is_nx6:
        raise DetectorError(
            f"ambiguous detector output shape {arr.shape}; pass explicit output_layout "
            "('cxcywh_conf_1x5xN' or 'xyxy_conf_cls_1xNx6')"
        )
    if is_5xn:
        return "cxcywh_conf_1x5xN", mat
    if is_nx6:
        return "xyxy_conf_cls_1xNx6", mat
    raise DetectorError(f"unsupported detector output shape {arr.shape}; expected [1, 5, N] or [1, N, 6]")


def decode_detections(
    raw_output: np.ndarray,
    *,
    confidence_threshold: float = DEFAULT_CONFIDENCE_THRESHOLD,
    nms_iou_threshold: float = DEFAULT_NMS_IOU_THRESHOLD,
    letterbox: LetterboxParams | None = None,
    output_layout: str = "auto",
    target_class_id: int = 0,
    apply_sigmoid: bool = False,
    max_detections: int = 32,
) -> list[Detection]:
    """Decode raw ``[1, 5, N]`` or ``[1, N, 6]`` detector head output into post-NMS detections.

    Rejects non-finite outputs (NaN/±Inf) rather than guessing.
    """
    if not (math.isfinite(confidence_threshold) and 0.0 < confidence_threshold <= 1.0):
        raise DetectorError(f"confidence_threshold must be in (0, 1], got {confidence_threshold!r}")
    if not (math.isfinite(nms_iou_threshold) and 0.0 < nms_iou_threshold <= 1.0):
        raise DetectorError(f"nms_iou_threshold must be in (0, 1], got {nms_iou_threshold!r}")
    if max_detections <= 0:
        raise DetectorError(f"max_detections must be > 0, got {max_detections!r}")

    arr = np.asarray(raw_output, dtype=np.float64)
    if not np.all(np.isfinite(arr)):
        raise DetectorError("raw detector output contains non-finite values (NaN or Inf)")

    layout, mat = _resolve_output_layout(arr, output_layout)
    candidates: list[Detection] = []

    if layout == "cxcywh_conf_1x5xN":
        confs = _sigmoid(mat[4]) if apply_sigmoid else mat[4]
        for idx in range(mat.shape[1]):
            conf = float(confs[idx])
            if conf < confidence_threshold:
                continue
            cx, cy, bw, bh = float(mat[0, idx]), float(mat[1, idx]), float(mat[2, idx]), float(mat[3, idx])
            if bw <= 0.0 or bh <= 0.0:
                continue
            x1, y1, x2, y2 = cx - bw * 0.5, cy - bh * 0.5, cx + bw * 0.5, cy + bh * 0.5
            if letterbox is not None:
                x1, y1, x2, y2 = unletterbox_box((x1, y1, x2, y2), letterbox)
            if x2 <= x1 or y2 <= y1:
                continue
            candidates.append(
                Detection(
                    x1=x1,
                    y1=y1,
                    x2=x2,
                    y2=y2,
                    confidence=conf,
                    class_id=target_class_id,
                    source_index=idx,
                )
            )
    else:
        confs = _sigmoid(mat[:, 4]) if apply_sigmoid else mat[:, 4]
        for idx in range(mat.shape[0]):
            cls_val = float(mat[idx, 5])
            cls_id = _round_half_up(cls_val) if cls_val >= 0 else -_round_half_up(-cls_val)
            if cls_id != target_class_id:
                continue
            conf = float(confs[idx])
            if conf < confidence_threshold:
                continue
            x1, y1, x2, y2 = float(mat[idx, 0]), float(mat[idx, 1]), float(mat[idx, 2]), float(mat[idx, 3])
            if letterbox is not None:
                x1, y1, x2, y2 = unletterbox_box((x1, y1, x2, y2), letterbox)
            if x2 <= x1 or y2 <= y1:
                continue
            candidates.append(
                Detection(
                    x1=x1,
                    y1=y1,
                    x2=x2,
                    y2=y2,
                    confidence=conf,
                    class_id=cls_id,
                    source_index=idx,
                )
            )

    kept = deterministic_nms(candidates, iou_threshold=nms_iou_threshold)
    return kept[:max_detections]


def bbox_to_square_crop(
    bbox_xyxy: Sequence[float],
    image_w: int,
    image_h: int,
    pad_fraction: float = DEFAULT_CROP_PADDING_FRACTION,
    *,
    min_side: int = 1,
) -> dict[str, int]:
    """Convert an ``[x1, y1, x2, y2]`` avocado box into an exact in-bounds integer square crop.

    Adds ``pad_fraction`` margin on each side of ``max(bw, bh)`` (total scale
    ``1 + 2 * pad_fraction``), clamps the square side to ``min(image_w, image_h)``, and
    clamps the top-left origin so ``0 <= x``, ``0 <= y``, ``x + width <= image_w``, and
    ``y + height <= image_h``. The returned dict ``{"x", "y", "width", "height"}`` feeds
    directly into ``ripecheck-preprocess-v1``.
    """
    w = _require_pos_int(image_w, "image_w")
    h = _require_pos_int(image_h, "image_h")
    min_s = _require_pos_int(min_side, "min_side")
    if not (math.isfinite(pad_fraction) and 0.0 <= pad_fraction <= 1.0):
        raise DetectorError(f"pad_fraction must be in [0, 1], got {pad_fraction!r}")
    if len(bbox_xyxy) != 4 or not all(math.isfinite(float(v)) for v in bbox_xyxy):
        raise DetectorError(f"bbox_xyxy must be 4 finite floats, got {bbox_xyxy!r}")

    x1 = min(max(float(bbox_xyxy[0]), 0.0), float(w))
    y1 = min(max(float(bbox_xyxy[1]), 0.0), float(h))
    x2 = min(max(float(bbox_xyxy[2]), 0.0), float(w))
    y2 = min(max(float(bbox_xyxy[3]), 0.0), float(h))
    if x2 <= x1 or y2 <= y1:
        raise DetectorError(f"bbox_xyxy has non-positive area after clamping to ({w}, {h}): {bbox_xyxy!r}")

    bw = x2 - x1
    bh = y2 - y1
    cx = (x1 + x2) * 0.5
    cy = (y1 + y2) * 0.5
    short_side = min(w, h)

    desired_side = max(bw, bh) * (1.0 + 2.0 * pad_fraction)
    side = _round_half_up(min(desired_side, float(short_side)))
    side = max(min(min_s, short_side), min(side, short_side))

    raw_x = min(max(cx - side * 0.5, 0.0), float(w - side))
    raw_y = min(max(cy - side * 0.5, 0.0), float(h - side))
    x = max(0, min(_round_half_up(raw_x), w - side))
    y = max(0, min(_round_half_up(raw_y), h - side))

    return {"x": x, "y": y, "width": side, "height": side}


@dataclass(frozen=True)
class DetectorDecision:
    status: str  # "detected" | "no-avocado" | "multiple-avocados"
    reason: str
    guidance: str
    crop: dict[str, int] | None
    confidence: float | None
    detection: Detection | None
    candidates: tuple[Detection, ...]

    def to_dict(self) -> dict:
        return {
            "status": self.status,
            "reason": self.reason,
            "guidance": self.guidance,
            "crop": dict(self.crop) if self.crop is not None else None,
            "confidence": self.confidence,
            "detection": self.detection.to_dict() if self.detection is not None else None,
            "candidates": [d.to_dict() for d in self.candidates],
        }


def _prominence_score(det: Detection, image_w: int, image_h: int) -> float:
    area_frac = det.area / (image_w * image_h)
    dx = (det.cx / image_w) - 0.5
    dy = (det.cy / image_h) - 0.5
    center_dist = math.hypot(dx, dy) / math.hypot(0.5, 0.5)
    return area_frac * (1.0 - 0.5 * center_dist)


def _prominence_sort_key(det: Detection, image_w: int, image_h: int) -> tuple:
    return (
        -_prominence_score(det, image_w, image_h),
        -det.confidence,
        -det.area,
        det.x1,
        det.y1,
        det.x2,
        det.y2,
        det.source_index,
    )


def select_avocado_detection(
    detections: Sequence[Detection],
    image_w: int,
    image_h: int,
    *,
    crop_padding_fraction: float = DEFAULT_CROP_PADDING_FRACTION,
    min_box_fraction: float = DEFAULT_MIN_BOX_FRACTION,
    max_box_fraction: float = DEFAULT_MAX_BOX_FRACTION,
    multi_avocado_policy: str = "reject",
    competing_area_ratio: float = DEFAULT_COMPETING_AREA_RATIO,
    competing_overlap_iou: float = DEFAULT_COMPETING_OVERLAP_IOU,
) -> DetectorDecision:
    """Apply the explicit no-avocado / multi-avocado / single-avocado decision boundary."""
    w = _require_pos_int(image_w, "image_w")
    h = _require_pos_int(image_h, "image_h")
    if not (0.0 < min_box_fraction < max_box_fraction <= 1.0):
        raise DetectorError(
            f"expected 0 < min_box_fraction < max_box_fraction <= 1, got ({min_box_fraction}, {max_box_fraction})"
        )
    if multi_avocado_policy not in MULTI_AVOCADO_POLICIES:
        raise DetectorError(
            f"multi_avocado_policy must be one of {MULTI_AVOCADO_POLICIES}, got {multi_avocado_policy!r}"
        )

    if not detections:
        return DetectorDecision(
            status="no-avocado",
            reason="no-detections",
            guidance="Point at one avocado",
            crop=None,
            confidence=None,
            detection=None,
            candidates=(),
        )

    valid: list[Detection] = []
    too_small = 0
    too_large = 0
    for det in detections:
        frac = det.box_fraction(w, h)
        if frac < min_box_fraction:
            too_small += 1
        elif frac > max_box_fraction:
            too_large += 1
        else:
            valid.append(det)

    if not valid:
        if too_small >= too_large:
            return DetectorDecision(
                status="no-avocado",
                reason="too-small",
                guidance="Move closer to one avocado",
                crop=None,
                confidence=None,
                detection=None,
                candidates=(),
            )
        return DetectorDecision(
            status="no-avocado",
            reason="too-large",
            guidance="Step back slightly so the whole avocado fits",
            crop=None,
            confidence=None,
            detection=None,
            candidates=(),
        )

    ranked = sorted(valid, key=lambda d: _prominence_sort_key(d, w, h))
    primary = ranked[0]

    if len(ranked) == 1:
        crop = bbox_to_square_crop(primary.bbox_xyxy, w, h, pad_fraction=crop_padding_fraction)
        return DetectorDecision(
            status="detected",
            reason="single-detection",
            guidance="Avocado framed",
            crop=crop,
            confidence=primary.confidence,
            detection=primary,
            candidates=tuple(ranked),
        )

    runner_up = ranked[1]
    competing = (runner_up.area >= competing_area_ratio * primary.area) or (
        box_iou(primary, runner_up) >= competing_overlap_iou
    )
    if not competing:
        crop = bbox_to_square_crop(primary.bbox_xyxy, w, h, pad_fraction=crop_padding_fraction)
        return DetectorDecision(
            status="detected",
            reason="primary-dominant",
            guidance="Avocado framed",
            crop=crop,
            confidence=primary.confidence,
            detection=primary,
            candidates=tuple(ranked),
        )

    if multi_avocado_policy == "largest-centered":
        crop = bbox_to_square_crop(primary.bbox_xyxy, w, h, pad_fraction=crop_padding_fraction)
        return DetectorDecision(
            status="detected",
            reason="selected-largest-centered",
            guidance="Multiple avocados seen — framed the largest centered avocado",
            crop=crop,
            confidence=primary.confidence,
            detection=primary,
            candidates=tuple(ranked),
        )

    return DetectorDecision(
        status="multiple-avocados",
        reason="competing-avocados",
        guidance="Multiple avocados in view — frame just one avocado",
        crop=None,
        confidence=primary.confidence,
        detection=None,
        candidates=tuple(ranked),
    )


# --------------------------------------------------------------------------- golden vectors


_N_TENSOR_SAMPLES = 16


def _sample_indices(length: int) -> list[int]:
    if length <= _N_TENSOR_SAMPLES:
        return list(range(length))
    # Evenly spread across all 3 channels (covering both letterbox borders and interior pixels).
    step = (length - 1) / (_N_TENSOR_SAMPLES - 1)
    return sorted({int(math.floor(i * step + 0.5)) for i in range(_N_TENSOR_SAMPLES)})


_LETTERBOX_GOLDEN_SPECS = [
    {
        "name": "landscape-1280x720-to-320",
        "image": {"pattern": "golden", "width": 1280, "height": 720},
        "inputSize": 320,
        "padValue": 114,
        "roundtrip_boxes_xyxy": [[410.0, 120.0, 820.0, 590.0], [0.0, 0.0, 1280.0, 720.0]],
    },
    {
        "name": "portrait-1080x1920-to-320",
        "image": {"pattern": "golden", "width": 1080, "height": 1920},
        "inputSize": 320,
        "padValue": 114,
        "roundtrip_boxes_xyxy": [[260.0, 540.0, 820.0, 1280.0], [10.0, 15.0, 290.0, 415.0]],
    },
    {
        "name": "identity-square-320",
        "image": {"pattern": "golden", "width": 320, "height": 320},
        "inputSize": 320,
        "padValue": 114,
        "roundtrip_boxes_xyxy": [[64.0, 48.0, 256.0, 272.0]],
    },
    {
        "name": "asymmetric-pad-500x371-to-416",
        "image": {"pattern": "golden", "width": 500, "height": 371},
        "inputSize": 416,
        "padValue": 114,
        "roundtrip_boxes_xyxy": [[112.5, 44.25, 368.75, 330.5]],
    },
    {
        "name": "upscale-160x120-to-320",
        "image": {"pattern": "golden", "width": 160, "height": 120},
        "inputSize": 320,
        "padValue": 114,
        "roundtrip_boxes_xyxy": [[40.0, 20.0, 120.0, 100.0]],
    },
]


def _build_letterbox_golden_case(spec: dict) -> dict:
    img = golden_pattern(spec["image"]["width"], spec["image"]["height"])
    tensor, params = letterbox_preprocess(img, spec["inputSize"], pad=spec["padValue"])
    flat = tensor.reshape(-1)
    roundtrips = []
    for box in spec["roundtrip_boxes_xyxy"]:
        lbox = letterbox_box(box, params)
        ubox = unletterbox_box(lbox, params)
        roundtrips.append(
            {
                "source_xyxy": box,
                "letterboxed_xyxy": list(lbox),
                "unletterboxed_xyxy": list(ubox),
            }
        )
    return {
        "name": spec["name"],
        "image": spec["image"],
        "inputSize": spec["inputSize"],
        "padValue": spec["padValue"],
        "expected": {
            "params": params.to_dict(),
            "tensor_shape": list(tensor.shape),
            "sum_per_channel": [float(tensor[c].astype(np.float64).sum()) for c in range(3)],
            "samples": [{"index": i, "value": float(flat[i])} for i in _sample_indices(int(flat.size))],
            "roundtrips": roundtrips,
        },
    }


def _build_nms_golden_cases() -> list[dict]:
    cases: list[dict] = []

    # Case 1: [1, 5, N] standard YOLO-nano layout with suppression + low-confidence filtering.
    raw_5xn = np.array(
        [
            [
                [160.0, 165.0, 80.0, 220.0],  # cx
                [160.0, 162.0, 90.0, 210.0],  # cy
                [100.0, 100.0, 60.0, 80.0],  # w
                [120.0, 118.0, 70.0, 80.0],  # h
                [0.88, 0.72, 0.61, 0.30],  # conf (idx 1 suppressed by idx 0; idx 3 < 0.45)
            ]
        ],
        dtype=np.float64,
    )
    params_1 = compute_letterbox_params(640, 480, 320, pad=114)
    out_1 = decode_detections(
        raw_5xn,
        confidence_threshold=0.45,
        nms_iou_threshold=0.45,
        letterbox=params_1,
        output_layout="cxcywh_conf_1x5xN",
    )
    cases.append(
        {
            "name": "yolo-1x5xN-standard-suppression",
            "outputLayout": "cxcywh_conf_1x5xN",
            "imageSize": {"width": 640, "height": 480},
            "inputSize": 320,
            "padValue": 114,
            "confidenceThreshold": 0.45,
            "nmsIouThreshold": 0.45,
            "rawOutput": raw_5xn.tolist(),
            "expected": [d.to_dict() for d in out_1],
        }
    )

    # Case 2: Equal-confidence tie-breaking (identical confidence 0.80, different areas & coordinates).
    raw_tie = np.array(
        [
            [
                [100.0, 100.0, 200.0, 200.0, 0.80, 0.0],  # area 10000
                [95.0, 95.0, 205.0, 205.0, 0.80, 0.0],  # area 12100 -> WINS tie-break by larger area!
                [95.0, 95.0, 205.0, 205.0, 0.80, 0.0],  # identical duplicate -> suppressed (higher source_index)
                [240.0, 240.0, 300.0, 300.0, 0.80, 1.0],  # class_id 1 -> ignored
            ]
        ],
        dtype=np.float64,
    )
    out_2 = decode_detections(
        raw_tie,
        confidence_threshold=0.45,
        nms_iou_threshold=0.45,
        letterbox=None,
        output_layout="xyxy_conf_cls_1xNx6",
    )
    cases.append(
        {
            "name": "xyxy-1xNx6-equal-confidence-tiebreak-and-class-filter",
            "outputLayout": "xyxy_conf_cls_1xNx6",
            "imageSize": None,
            "inputSize": 320,
            "padValue": 114,
            "confidenceThreshold": 0.45,
            "nmsIouThreshold": 0.45,
            "rawOutput": raw_tie.tolist(),
            "expected": [d.to_dict() for d in out_2],
        }
    )

    # Case 3: Exact IoU threshold boundary (IoU = 0.50 kept at threshold 0.50; IoU = 0.505 suppressed).
    # Box A: [0, 0, 100, 100] (area 10000).
    # Box B: [33.333333333333336, 0, 133.33333333333334, 100] -> inter = 6666.666..., union = 13333.333... -> IoU = 0.5
    # Box C: [33.0, 0, 133.0, 100] -> inter = 6700, union = 13300 -> IoU = 0.503759... > 0.5 -> suppressed
    raw_boundary = np.array(
        [
            [
                [0.0, 0.0, 100.0, 100.0, 0.90, 0.0],
                [100.0 / 3.0, 0.0, 400.0 / 3.0, 100.0, 0.70, 0.0],
                [33.0, 0.0, 133.0, 100.0, 0.75, 0.0],
            ]
        ],
        dtype=np.float64,
    )
    out_3 = decode_detections(
        raw_boundary,
        confidence_threshold=0.45,
        nms_iou_threshold=0.50,
        letterbox=None,
        output_layout="xyxy_conf_cls_1xNx6",
    )
    cases.append(
        {
            "name": "exact-iou-threshold-boundary",
            "outputLayout": "xyxy_conf_cls_1xNx6",
            "imageSize": None,
            "inputSize": 320,
            "padValue": 114,
            "confidenceThreshold": 0.45,
            "nmsIouThreshold": 0.50,
            "rawOutput": raw_boundary.tolist(),
            "expected": [d.to_dict() for d in out_3],
        }
    )

    return cases


def _build_square_crop_golden_cases() -> list[dict]:
    specs = [
        {
            "name": "centered-portrait-avocado",
            "bbox_xyxy": [320.0, 620.0, 760.0, 1260.0],
            "image_w": 1080,
            "image_h": 1920,
            "pad_fraction": 0.12,
        },
        {
            "name": "top-left-corner-clamped",
            "bbox_xyxy": [2.0, 3.0, 142.0, 183.0],
            "image_w": 640,
            "image_h": 480,
            "pad_fraction": 0.12,
        },
        {
            "name": "bottom-right-edge-clamped",
            "bbox_xyxy": [1110.0, 500.0, 1278.0, 718.0],
            "image_w": 1280,
            "image_h": 720,
            "pad_fraction": 0.12,
        },
        {
            "name": "oversized-clamped-to-short-side",
            "bbox_xyxy": [120.0, 15.0, 680.0, 585.0],
            "image_w": 800,
            "image_h": 600,
            "pad_fraction": 0.12,
        },
        {
            "name": "half-up-rounding-tie",
            "bbox_xyxy": [100.0, 100.0, 200.0, 205.0],
            "image_w": 400,
            "image_h": 400,
            "pad_fraction": 0.10,
        },
    ]
    return [
        {
            **s,
            "expected": bbox_to_square_crop(s["bbox_xyxy"], s["image_w"], s["image_h"], s["pad_fraction"]),
        }
        for s in specs
    ]


def _build_decision_golden_cases() -> list[dict]:
    cases = []
    configs = [
        (
            "no-avocado-empty",
            [],
            640,
            480,
            "reject",
        ),
        (
            "no-avocado-too-small",
            [Detection(300.0, 220.0, 330.0, 250.0, 0.85, 0, 0)],
            640,
            480,
            "reject",
        ),
        (
            "no-avocado-too-large",
            [Detection(5.0, 5.0, 635.0, 475.0, 0.88, 0, 0)],
            640,
            480,
            "reject",
        ),
        (
            "single-clean-avocado",
            [Detection(210.0, 110.0, 430.0, 380.0, 0.91, 0, 0)],
            640,
            480,
            "reject",
        ),
        (
            "multiple-competing-avocados-reject",
            [
                Detection(80.0, 110.0, 280.0, 360.0, 0.89, 0, 0),
                Detection(340.0, 120.0, 530.0, 360.0, 0.86, 0, 1),
            ],
            640,
            480,
            "reject",
        ),
        (
            "multiple-competing-avocados-largest-centered",
            [
                Detection(80.0, 110.0, 280.0, 360.0, 0.89, 0, 0),
                Detection(240.0, 110.0, 440.0, 360.0, 0.86, 0, 1),
            ],
            640,
            480,
            "largest-centered",
        ),
        (
            "dominant-foreground-with-distant-background",
            [
                Detection(200.0, 90.0, 440.0, 390.0, 0.92, 0, 0),  # area 72000
                Detection(12.0, 12.0, 72.0, 82.0, 0.62, 0, 1),  # area 4200 (< 45% of 72000, non-overlapping)
            ],
            640,
            480,
            "reject",
        ),
    ]
    for name, dets, w, h, policy in configs:
        dec = select_avocado_detection(
            dets,
            w,
            h,
            crop_padding_fraction=DEFAULT_CROP_PADDING_FRACTION,
            min_box_fraction=DEFAULT_MIN_BOX_FRACTION,
            max_box_fraction=DEFAULT_MAX_BOX_FRACTION,
            multi_avocado_policy=policy,
        )
        cases.append(
            {
                "name": name,
                "imageSize": {"width": w, "height": h},
                "cropPaddingFraction": DEFAULT_CROP_PADDING_FRACTION,
                "minBoxFraction": DEFAULT_MIN_BOX_FRACTION,
                "maxBoxFraction": DEFAULT_MAX_BOX_FRACTION,
                "multiAvocadoPolicy": policy,
                "detections": [d.to_dict() for d in dets],
                "expected": dec.to_dict(),
            }
        )
    return cases


def build_detector_golden() -> dict:
    """Build the complete ``detector-geometry-v1.json`` golden vector payload."""
    return {
        "schemaVersion": DETECTOR_GEOMETRY_VERSION,
        "tolerance": GOLDEN_TOLERANCE,
        "note": (
            "Generated by `ripecheck-ml detector golden` from ml/ripecheck_ml/detector.py. "
            "Synthetic patterns and coordinates, not real photos."
        ),
        "letterbox_cases": [_build_letterbox_golden_case(s) for s in _LETTERBOX_GOLDEN_SPECS],
        "nms_cases": _build_nms_golden_cases(),
        "square_crop_cases": _build_square_crop_golden_cases(),
        "decision_cases": _build_decision_golden_cases(),
    }


def write_detector_golden(path: str | Path = DETECTOR_GOLDEN_PATH) -> Path:
    """Write ``contracts/golden/detector-geometry-v1.json`` using explicit UTF-8 encoding."""
    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(build_detector_golden(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return dest
