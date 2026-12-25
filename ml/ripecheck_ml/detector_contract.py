"""Shared Stage-1 avocado detector metadata contract (``ripecheck-detector-v1``).

Validates ``detector.json`` against ``contracts/detector-metadata.schema.json`` and
enforces cross-field integrity rules shared across Python, Web (ONNX Runtime Web), and
iOS (Core ML). See ``docs/DETECTOR.md``.
"""

from __future__ import annotations

import json
import math
from functools import cache
from pathlib import Path

from jsonschema import Draft202012Validator

from .contract import ContractError, now_iso, sha256_file
from .export_coreml import hash_mlpackage
from .paths import DETECTOR_SCHEMA_PATH

DETECTOR_SCHEMA_VERSION = "ripecheck-detector-v1"
DETECTOR_METADATA_FILENAME = "detector.json"
DETECTOR_ONNX_FILENAME = "detector.onnx"
DETECTOR_COREML_PACKAGE_FILENAME = "RipeCheckDetector.mlpackage"
DETECTOR_COREML_PARITY_FILENAME = "detector_coreml_parity.json"
DETECTOR_CLASS_NAME = "avocado"
DETECTOR_KINDS = ("fixture", "candidate", "released")
DETECTOR_OUTPUT_LAYOUTS = ("cxcywh_conf_1x5xN", "xyxy_conf_cls_1xNx6")

DEFAULT_INPUT_SIZE = 320
DEFAULT_LETTERBOX_PAD_VALUE = 114
DEFAULT_CONFIDENCE_THRESHOLD = 0.45
DEFAULT_NMS_IOU_THRESHOLD = 0.45
DEFAULT_CROP_PADDING_FRACTION = 0.12
DEFAULT_MIN_BOX_FRACTION = 0.08
DEFAULT_MAX_BOX_FRACTION = 0.95


@cache
def _validator() -> Draft202012Validator:
    schema = json.loads(DETECTOR_SCHEMA_PATH.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def detector_problems(meta: dict) -> list[str]:
    """Return all schema and cross-field contract violations for a detector metadata dict."""
    if not isinstance(meta, dict):
        return ["(root): detector.json must be a JSON object"]

    out = [
        f"{'.'.join(str(p) for p in e.absolute_path) or '(root)'}: {e.message}"
        for e in sorted(_validator().iter_errors(meta), key=lambda e: list(e.absolute_path))
    ]
    if out:
        return out

    if ".." in meta["filename"]:
        out.append("filename: must be a bare .onnx filename without '..'")

    for key in (
        "confidenceThreshold",
        "nmsIouThreshold",
        "cropPaddingFraction",
        "minBoxFraction",
        "maxBoxFraction",
    ):
        val = meta[key]
        if not math.isfinite(val):
            out.append(f"{key}: must be finite")

    if meta["minBoxFraction"] >= meta["maxBoxFraction"]:
        out.append("minBoxFraction: must be strictly less than maxBoxFraction")

    ev = meta["evaluation"]
    for metric_key in ("map50", "recall", "falsePositiveRateOnNonAvocado"):
        v = ev[metric_key]
        if v is not None and not math.isfinite(v):
            out.append(f"evaluation.{metric_key}: must be finite or null")

    if meta["kind"] == "fixture" and ev["status"] == "passed":
        out.append("evaluation.status: a fixture detector can never pass the release gate")

    if ev["status"] == "passed":
        if not ev["report"]:
            out.append('evaluation.report: evaluation.status "passed" requires a non-empty report path')
        missing_metrics = [k for k in ("map50", "recall", "falsePositiveRateOnNonAvocado") if ev[k] is None]
        if missing_metrics:
            out.append(f"evaluation: passed status requires numeric metrics {missing_metrics}")

    if meta["kind"] == "released":
        if ev["status"] != "passed" or not ev["report"]:
            out.append('evaluation: a released detector requires evaluation.status "passed" and a report path')
        if not ev["dataset"] or "synthetic" in ev["dataset"].lower():
            out.append("evaluation.dataset: a released detector requires a documented non-synthetic dataset")
        if any(ev[k] is None for k in ("map50", "recall", "falsePositiveRateOnNonAvocado")):
            out.append(
                "evaluation: a released detector requires measured map50, recall, and falsePositiveRateOnNonAvocado"
            )

    coreml = meta.get("coreml")
    if coreml is not None and ".." in coreml["packageName"]:
        out.append("coreml.packageName: must be a bare .mlpackage name without '..'")

    return out


def validate_detector_metadata(meta: dict) -> dict:
    """Validate detector metadata or raise ``ContractError``."""
    found = detector_problems(meta)
    if found:
        raise ContractError(found)
    return meta


def build_detector_metadata(
    *,
    model_id: str,
    model_version: str,
    kind: str,
    onnx_path: str | Path,
    input_size: int = DEFAULT_INPUT_SIZE,
    letterbox_pad_value: int = DEFAULT_LETTERBOX_PAD_VALUE,
    confidence_threshold: float = DEFAULT_CONFIDENCE_THRESHOLD,
    nms_iou_threshold: float = DEFAULT_NMS_IOU_THRESHOLD,
    crop_padding_fraction: float = DEFAULT_CROP_PADDING_FRACTION,
    min_box_fraction: float = DEFAULT_MIN_BOX_FRACTION,
    max_box_fraction: float = DEFAULT_MAX_BOX_FRACTION,
    input_name: str = "input",
    output_name: str = "detections",
    output_layout: str = "cxcywh_conf_1x5xN",
    evaluation: dict | None = None,
    license_info: dict | None = None,
    coreml: dict | None = None,
    created_at: str | None = None,
) -> dict:
    """Build and strictly validate a ``ripecheck-detector-v1`` metadata dictionary."""
    if kind not in DETECTOR_KINDS:
        raise ContractError([f"kind: unknown detector kind {kind!r}; expected one of {DETECTOR_KINDS}"])
    onnx_path = Path(onnx_path)
    if not onnx_path.is_file():
        raise ContractError([f"filename: ONNX file not found: {onnx_path}"])

    meta: dict = {
        "schemaVersion": DETECTOR_SCHEMA_VERSION,
        "modelId": model_id,
        "modelVersion": model_version,
        "kind": kind,
        "createdAt": created_at or now_iso(),
        "filename": onnx_path.name,
        "sha256": sha256_file(onnx_path),
        "bytes": onnx_path.stat().st_size,
        "className": DETECTOR_CLASS_NAME,
        "inputName": input_name,
        "outputName": output_name,
        "outputLayout": output_layout,
        "inputSize": int(input_size),
        "letterboxPadValue": int(letterbox_pad_value),
        "confidenceThreshold": float(confidence_threshold),
        "nmsIouThreshold": float(nms_iou_threshold),
        "cropPaddingFraction": float(crop_padding_fraction),
        "minBoxFraction": float(min_box_fraction),
        "maxBoxFraction": float(max_box_fraction),
        "evaluation": evaluation
        or {
            "status": "not-evaluated",
            "dataset": None,
            "report": None,
            "map50": None,
            "recall": None,
            "falsePositiveRateOnNonAvocado": None,
        },
        "license": license_info
        or {
            "model": "MIT",
            "data": "Unverified local dataset",
            "attribution": "",
        },
    }
    if coreml is not None:
        meta["coreml"] = coreml
    return validate_detector_metadata(meta)


def write_detector_metadata(meta: dict, model_dir: str | Path) -> Path:
    """Validate and write ``detector.json`` using explicit UTF-8 encoding."""
    model_dir = Path(model_dir)
    model_dir.mkdir(parents=True, exist_ok=True)
    path = model_dir / DETECTOR_METADATA_FILENAME
    path.write_text(
        json.dumps(validate_detector_metadata(meta), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return path


def load_detector_dir(model_dir: str | Path) -> tuple[dict, Path]:
    """Load and cryptographically verify ``detector.json`` + ONNX + optional Core ML binding."""
    model_dir = Path(model_dir)
    meta_path = model_dir / DETECTOR_METADATA_FILENAME
    if not meta_path.is_file():
        raise ContractError([f"detector metadata not found: {meta_path}"])
    meta = validate_detector_metadata(json.loads(meta_path.read_text(encoding="utf-8")))

    onnx_path = model_dir / meta["filename"]
    if not onnx_path.is_file():
        raise ContractError([f"filename: ONNX detector not found: {onnx_path}"])
    if onnx_path.stat().st_size != meta["bytes"]:
        raise ContractError(["bytes: ONNX detector file size mismatch"])
    if sha256_file(onnx_path) != meta["sha256"]:
        raise ContractError(["sha256: ONNX detector checksum mismatch"])

    coreml = meta.get("coreml")
    if coreml is not None:
        pkg_path = model_dir / coreml["packageName"]
        pkg_sha, pkg_bytes, pkg_files = hash_mlpackage(pkg_path)
        problems: list[str] = []
        if pkg_bytes != coreml["packageBytes"]:
            problems.append("coreml.packageBytes: size mismatch")
        if pkg_files != coreml["fileCount"]:
            problems.append("coreml.fileCount: regular file count mismatch")
        if pkg_sha != coreml["packageSha256"]:
            problems.append("coreml.packageSha256: package checksum mismatch")
        parity_path = model_dir / DETECTOR_COREML_PARITY_FILENAME
        if (
            coreml["parityReportSha256"]
            and parity_path.is_file()
            and sha256_file(parity_path) != coreml["parityReportSha256"]
        ):
            problems.append("coreml.parityReportSha256: parity report checksum mismatch")
        if problems:
            raise ContractError(problems)

    return meta, onnx_path
