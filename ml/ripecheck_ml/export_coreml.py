"""Export a trained RipeCheck run to a Core ML ``RipeCheck.mlpackage`` + ``coreml.json`` sidecar.

Model contract v1 (``contracts/model-metadata.schema.json``) requires ``model.json`` to
reference a bare ``.onnx`` file and forbids extra keys. Core ML artifacts are therefore
bound via a separate ``coreml.json`` sidecar that cryptographically ties:

    model.json (strict v1) ─► model.onnx ─► best.pt ─► RipeCheck.mlpackage ─► export_coreml_parity.json

The exported Core ML ML Program uses ``FLOAT32`` precision with explicit float32
``TensorType`` I/O (``input``: ``[1, 3, H, W]``, ``logits``: ``[1, C]``) — no Vision
resizing, no ``ImageType``, and no embedded softmax. Temperature scaling and decision
thresholds come exclusively from ``model.json`` so Core ML matches CPU ONNX Runtime.

``coremltools`` is an optional extra (``uv sync --extra cpu --extra coreml`` on macOS or
Linux) and is imported lazily so Windows/Linux CI stays green without it.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import warnings
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .contract import ContractError, load_model_dir, sha256_file
from .export import export_run
from .manifest import is_synthetic, load_manifest
from .outcome import interpret
from .preprocess import PREPROCESSING_ID, PreprocessSpec, load_image_srgb, preprocess
from .train import build_model, sample_crop

COREML_SIDECAR_SCHEMA_VERSION = "ripecheck-coreml-v1"
COREML_SIDECAR_FILENAME = "coreml.json"
COREML_PACKAGE_FILENAME = "RipeCheck.mlpackage"
COREML_PARITY_FILENAME = "export_coreml_parity.json"
DEFAULT_DEPLOYMENT_TARGET = "iOS16"
DEFAULT_PRECISION = "float32"
DEFAULT_PARITY_PROB_ATOL = 1e-4

_MLPACKAGE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\.mlpackage$")
_SHA256_RE = re.compile(r"^[a-f0-9]{64}$")
_MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,63}$")
_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
_CLASS_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
_UNEXPECTED_FILENAMES = {"thumbs.db", "desktop.ini"}

SIDECAR_REQUIRED_SHA_KEYS = ("modelJsonSha256", "onnxSha256", "packageSha256")
SIDECAR_NULLABLE_SHA_KEYS = ("checkpointSha256", "parityReportSha256", "releaseReportSha256")
SIDECAR_EXACT_KEYS = frozenset(
    {
        "schemaVersion",
        "modelId",
        "modelVersion",
        "modelJsonSha256",
        "onnxSha256",
        "checkpointSha256",
        "packageName",
        "packageSha256",
        "packageBytes",
        "fileCount",
        "precision",
        "inputName",
        "inputShape",
        "outputName",
        "classes",
        "parityReportSha256",
        "releaseReportSha256",
    }
)
SIDECAR_REQUIRED_KEYS = SIDECAR_EXACT_KEYS
SIDECAR_ALL_KEYS = SIDECAR_EXACT_KEYS


class CoreMLExportError(RuntimeError):
    """Raised when Core ML export cannot proceed (missing dependency or invalid options)."""


@dataclass(frozen=True)
class LoadedRun:
    run_dir: Path
    checkpoint_path: Path
    checkpoint_sha256: str
    model: Any
    classes: list[dict]
    input_size: int
    mean: tuple[float, float, float]
    std: tuple[float, float, float]
    task: str
    backbone: str
    temperature: float
    calibrated: bool
    run_info: dict


def import_coremltools() -> Any:
    """Import ``coremltools`` lazily with an actionable installation message."""
    try:
        import coremltools as ct
    except ImportError as exc:
        raise CoreMLExportError(
            "coremltools is required to export Core ML .mlpackage models.\n"
            "Install the optional extra on macOS or Linux:\n"
            "  cd ml && uv sync --extra cpu --extra coreml\n"
            "(coremltools>=8.0 converts PyTorch checkpoints to .mlpackage on macOS/Linux; "
            "running Core ML runtime parity predictions requires macOS.)"
        ) from exc
    return ct


def resolve_deployment_target(ct: Any, target_name: str = DEFAULT_DEPLOYMENT_TARGET) -> Any:
    """Resolve a target name such as ``'iOS16'`` onto ``coremltools.target``."""
    target_ns = getattr(ct, "target", None)
    if target_ns is None or not hasattr(target_ns, target_name):
        available = sorted(k for k in dir(target_ns) if not k.startswith("_")) if target_ns is not None else []
        raise CoreMLExportError(
            f"unsupported Core ML deployment target {target_name!r}"
            + (f"; available: {', '.join(available)}" if available else "")
        )
    return getattr(target_ns, target_name)


def _is_unexpected_package_name(name: str) -> bool:
    return name.startswith(".") or name.lower() in _UNEXPECTED_FILENAMES


def mlpackage_manifest_entries(path: str | Path) -> list[tuple[str, str, int]]:
    """Collect ``(relative_posix_path, lowercase_sha256, bytes)`` sorted by UTF-8 path bytes.

    Rejects symlinks, non-regular files, hidden/dot files and directories (``.DS_Store``,
    ``._*``, any path segment starting with ``.``), and OS metadata files (``Thumbs.db``,
    ``desktop.ini``) anywhere inside the package tree.
    """
    root = Path(path)
    if root.is_symlink():
        raise ContractError([f"packageName: symlink rejected at Core ML package root: {root}"])
    if not root.exists() or not root.is_dir():
        raise ContractError([f"packageName: Core ML package directory not found: {root}"])

    entries: list[tuple[str, str, int]] = []

    def _walk(current: Path, rel_prefix: str) -> None:
        with os.scandir(current) as it:
            children = sorted(it, key=lambda e: e.name.encode("utf-8"))
        for entry in children:
            name = entry.name
            rel = f"{rel_prefix}/{name}" if rel_prefix else name
            if _is_unexpected_package_name(name):
                raise ContractError([f"packageName: hidden or unexpected file inside .mlpackage: {rel}"])
            if entry.is_symlink():
                raise ContractError([f"packageName: symlink rejected inside .mlpackage: {rel}"])
            if entry.is_dir(follow_symlinks=False):
                _walk(Path(entry.path), rel)
            elif entry.is_file(follow_symlinks=False):
                st = entry.stat(follow_symlinks=False)
                entries.append((rel, sha256_file(entry.path), st.st_size))
            else:
                raise ContractError([f"packageName: non-regular file rejected inside .mlpackage: {rel}"])

    _walk(root, "")
    if not entries:
        raise ContractError([f"packageName: Core ML package directory is empty: {root}"])
    entries.sort(key=lambda item: item[0].encode("utf-8"))
    return entries


def hash_mlpackage(path: str | Path) -> tuple[str, int, int]:
    """Deterministic SHA-256, total byte size, and regular file count for ``RipeCheck.mlpackage``.

    Defined as the SHA-256 of UTF-8 lines::

        <lowercase_file_sha256>  <relative_posix_path>\\n

    for every regular file inside the package, sorted by UTF-8 path bytes. Symlinks,
    hidden/dot files or directories (any segment starting with ``.``), and non-regular
    files are rejected.
    """
    entries = mlpackage_manifest_entries(path)
    manifest_bytes = "".join(f"{file_sha}  {rel}\n" for rel, file_sha, _ in entries).encode("utf-8")
    total_bytes = sum(size for _, _, size in entries)
    return hashlib.sha256(manifest_bytes).hexdigest(), total_bytes, len(entries)


def sidecar_problems(sidecar: dict) -> list[str]:
    """Validate unified ``ripecheck-coreml-v1`` ``coreml.json`` sidecar invariants (no unknown keys)."""
    if not isinstance(sidecar, dict):
        return ["(root): coreml.json must be a JSON object"]

    out: list[str] = []
    missing = sorted(SIDECAR_EXACT_KEYS - set(sidecar))
    if missing:
        out.append(f"(root): missing required keys {missing}")
    extra = sorted(set(sidecar) - SIDECAR_EXACT_KEYS)
    if extra:
        out.append(f"(root): unexpected keys {extra}")
    if out:
        return out

    if sidecar["schemaVersion"] != COREML_SIDECAR_SCHEMA_VERSION:
        out.append(f"schemaVersion: must be {COREML_SIDECAR_SCHEMA_VERSION!r}")
    if not isinstance(sidecar["modelId"], str) or not _MODEL_ID_RE.fullmatch(sidecar["modelId"]):
        out.append("modelId: must match contract modelId pattern")
    if not isinstance(sidecar["modelVersion"], str) or not _VERSION_RE.fullmatch(sidecar["modelVersion"]):
        out.append("modelVersion: must be semver")

    pkg_name = sidecar["packageName"]
    if not isinstance(pkg_name, str) or ".." in pkg_name or not _MLPACKAGE_NAME_RE.fullmatch(pkg_name):
        out.append("packageName: must be a bare raw .mlpackage name (not .mlmodelc)")

    for key in SIDECAR_REQUIRED_SHA_KEYS:
        if not isinstance(sidecar[key], str) or not _SHA256_RE.fullmatch(sidecar[key]):
            out.append(f"{key}: must be a 64-char lowercase hex sha256")

    for opt_key in SIDECAR_NULLABLE_SHA_KEYS:
        val = sidecar[opt_key]
        if val is not None and not (isinstance(val, str) and _SHA256_RE.fullmatch(val)):
            out.append(f"{opt_key}: must be null or a 64-char lowercase hex sha256")

    pkg_bytes = sidecar["packageBytes"]
    if not isinstance(pkg_bytes, int) or isinstance(pkg_bytes, bool) or pkg_bytes <= 0:
        out.append("packageBytes: must be a positive integer")

    file_count = sidecar["fileCount"]
    if not isinstance(file_count, int) or isinstance(file_count, bool) or file_count <= 0:
        out.append("fileCount: must be a positive integer")

    if sidecar["precision"] != "float32":
        out.append("precision: must be 'float32'")
    if sidecar["inputName"] != "input":
        out.append("inputName: must be 'input'")
    if sidecar["outputName"] != "logits":
        out.append("outputName: must be 'logits'")

    shape = sidecar["inputShape"]
    if (
        not isinstance(shape, list)
        or len(shape) != 4
        or not all(isinstance(v, int) and not isinstance(v, bool) for v in shape)
        or shape[0] != 1
        or shape[1] != 3
        or not (16 <= shape[2] <= 1024 and 16 <= shape[3] <= 1024)
    ):
        out.append("inputShape: must be [1, 3, H, W] with H, W in [16, 1024]")

    classes = sidecar["classes"]
    if (
        not isinstance(classes, list)
        or not (2 <= len(classes) <= 16)
        or not all(isinstance(c, str) and bool(_CLASS_ID_RE.fullmatch(c)) for c in classes)
        or len(set(classes)) != len(classes)
    ):
        out.append("classes: must be 2..16 unique contract class id strings")

    return out


def validate_coreml_sidecar(sidecar: dict) -> dict:
    found = sidecar_problems(sidecar)
    if found:
        raise ContractError(found)
    return sidecar


def build_coreml_sidecar(
    *,
    model_json_path: str | Path,
    onnx_meta: dict,
    mlpackage_path: str | Path,
    checkpoint_sha256: str | None = None,
    precision: str = DEFAULT_PRECISION,
    parity_report_sha256: str | None = None,
    release_report_sha256: str | None = None,
) -> dict:
    """Build and validate a unified ``ripecheck-coreml-v1`` ``coreml.json`` sidecar."""
    model_json_path = Path(model_json_path)
    mlpackage_path = Path(mlpackage_path)
    pkg_sha, pkg_bytes, file_count = hash_mlpackage(mlpackage_path)
    inp = onnx_meta["input"]
    out = onnx_meta["output"]
    sidecar = {
        "schemaVersion": COREML_SIDECAR_SCHEMA_VERSION,
        "modelId": onnx_meta["modelId"],
        "modelVersion": onnx_meta["version"],
        "modelJsonSha256": sha256_file(model_json_path),
        "onnxSha256": onnx_meta["file"]["sha256"],
        "checkpointSha256": checkpoint_sha256,
        "packageName": mlpackage_path.name,
        "packageSha256": pkg_sha,
        "packageBytes": pkg_bytes,
        "fileCount": file_count,
        "precision": precision,
        "inputName": inp["name"],
        "inputShape": [1, int(inp["channels"]), int(inp["height"]), int(inp["width"])],
        "outputName": out["name"],
        "classes": [c["id"] for c in onnx_meta["classes"]],
        "parityReportSha256": parity_report_sha256,
        "releaseReportSha256": release_report_sha256,
    }
    return validate_coreml_sidecar(sidecar)


def write_coreml_sidecar(sidecar: dict, out_dir: str | Path) -> Path:
    path = Path(out_dir) / COREML_SIDECAR_FILENAME
    path.write_text(
        json.dumps(validate_coreml_sidecar(sidecar), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return path


def load_coreml_dir(model_dir: str | Path) -> tuple[dict, dict, Path]:
    """Load and cryptographically verify ``model.json`` (strict v1) + ``coreml.json`` + ``RipeCheck.mlpackage``."""
    model_dir = Path(model_dir)
    onnx_meta, _ = load_model_dir(model_dir)
    model_json_path = model_dir / "model.json"
    sidecar = validate_coreml_sidecar(json.loads((model_dir / COREML_SIDECAR_FILENAME).read_text(encoding="utf-8")))

    problems: list[str] = []
    if sha256_file(model_json_path) != sidecar["modelJsonSha256"]:
        problems.append("modelJsonSha256: model.json raw-byte checksum mismatch")
    if onnx_meta["file"]["sha256"] != sidecar["onnxSha256"]:
        problems.append("onnxSha256: model.onnx checksum mismatch")
    if onnx_meta["modelId"] != sidecar["modelId"] or onnx_meta["version"] != sidecar["modelVersion"]:
        problems.append("modelId/modelVersion: coreml.json disagrees with model.json")
    expected_classes = [c["id"] for c in onnx_meta["classes"]]
    if sidecar["classes"] != expected_classes:
        problems.append(f"classes: {sidecar['classes']} disagrees with model.json {expected_classes}")
    inp = onnx_meta["input"]
    expected_shape = [1, int(inp["channels"]), int(inp["height"]), int(inp["width"])]
    if sidecar["inputShape"] != expected_shape:
        problems.append(f"inputShape: {sidecar['inputShape']} disagrees with model.json {expected_shape}")
    if sidecar["inputName"] != inp["name"] or sidecar["outputName"] != onnx_meta["output"]["name"]:
        problems.append("inputName/outputName: coreml.json disagrees with model.json")

    pkg_path = model_dir / sidecar["packageName"]
    pkg_sha, pkg_bytes, pkg_files = hash_mlpackage(pkg_path)
    if pkg_bytes != sidecar["packageBytes"]:
        problems.append("packageBytes: size mismatch")
    if pkg_files != sidecar["fileCount"]:
        problems.append("fileCount: regular file count mismatch")
    if pkg_sha != sidecar["packageSha256"]:
        problems.append("packageSha256: package checksum mismatch")

    parity_path = model_dir / COREML_PARITY_FILENAME
    if (
        sidecar["parityReportSha256"]
        and parity_path.is_file()
        and sha256_file(parity_path) != sidecar["parityReportSha256"]
    ):
        problems.append("parityReportSha256: parity report checksum mismatch")

    eval_report = onnx_meta.get("evaluation", {}).get("report")
    if sidecar["releaseReportSha256"] and isinstance(eval_report, str):
        report_path = model_dir / eval_report
        if report_path.is_file() and sha256_file(report_path) != sidecar["releaseReportSha256"]:
            problems.append("releaseReportSha256: release report checksum mismatch")

    if problems:
        raise ContractError(problems)
    return onnx_meta, sidecar, pkg_path


def load_run_checkpoint(run_dir: str | Path) -> LoadedRun:
    """Load a trained RipeCheck run directory (``best.pt``, ``run.json``, optional ``calibration.json``)."""
    import torch

    run_dir = Path(run_dir)
    ckpt_path = run_dir / "best.pt"
    run_path = run_dir / "run.json"
    if not ckpt_path.is_file():
        raise CoreMLExportError(f"checkpoint not found: {ckpt_path}")
    if not run_path.is_file():
        raise CoreMLExportError(f"run metadata not found: {run_path}")

    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=True)
    run_info = json.loads(run_path.read_text(encoding="utf-8"))
    calib_path = run_dir / "calibration.json"
    calib = json.loads(calib_path.read_text(encoding="utf-8")) if calib_path.is_file() else None

    classes = ckpt["classes"]
    backbone = ckpt.get("backbone", "mobilenet_v3_small")
    model = build_model(len(classes), backbone=backbone)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    temperature = float(calib["temperature"]) if calib else 1.0
    if not (np.isfinite(temperature) and temperature > 0):
        raise ContractError([f"calibration.temperature must be finite and > 0, got {temperature!r}"])

    return LoadedRun(
        run_dir=run_dir,
        checkpoint_path=ckpt_path,
        checkpoint_sha256=sha256_file(ckpt_path),
        model=model,
        classes=classes,
        input_size=int(ckpt["input_size"]),
        mean=tuple(float(v) for v in ckpt["mean"]),
        std=tuple(float(v) for v in ckpt["std"]),
        task=str(ckpt["task"]),
        backbone=str(backbone),
        temperature=temperature,
        calibrated=calib is not None,
        run_info=run_info,
    )


def build_logits_wrapper(model: Any) -> Any:
    """Wrap a RipeCheck classifier so Core ML emits raw ``logits`` (no embedded softmax)."""
    import torch

    class RawLogitsExportWrapper(torch.nn.Module):
        def __init__(self, inner: torch.nn.Module):
            super().__init__()
            self.model = inner

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return self.model(x)

    wrapper = RawLogitsExportWrapper(model)
    wrapper.eval()
    return wrapper


def verify_logits_onnx_parity(
    predict_logits: Callable[[np.ndarray], np.ndarray],
    onnx_dir: str | Path,
    tensors: list[np.ndarray],
    *,
    prob_atol: float = DEFAULT_PARITY_PROB_ATOL,
    mode: str = "evaluation",
) -> dict:
    """Verify Core ML (or traced PyTorch) raw logits against CPU ONNX Runtime.

    Applies ``outcome.interpret(model_meta, logits, mode=mode)`` to both outputs so
    temperature scaling, softmax probabilities, argmax, and decision status (including
    ``uncertain``) are compared identically against CPU ONNX Runtime.

    Passes iff ``max |Δp| <= prob_atol`` (default ``1e-4``), exact argmax agreement
    (``1.0``), and exact status agreement (``1.0``).
    """
    import onnxruntime as ort

    if not tensors:
        return {"status": "failed", "samples": 0, "pass": False, "reason": "no parity samples available"}

    onnx_meta, onnx_path = load_model_dir(onnx_dir)
    if onnx_meta["output"]["type"] != "logits":
        raise ContractError([f"ONNX reference must output logits, got {onnx_meta['output']['type']!r}"])
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    in_name = onnx_meta["input"]["name"]
    out_name = onnx_meta["output"]["name"]
    class_ids = [c["id"] for c in onnx_meta["classes"]]

    max_logit_diff = 0.0
    max_prob_diff = 0.0
    argmax_agree = 0
    status_agree = 0

    for x in tensors:
        onnx_logits = np.asarray(sess.run([out_name], {in_name: x})[0], dtype=np.float32).reshape(-1)
        cand_logits = np.asarray(predict_logits(x), dtype=np.float32).reshape(-1)
        if cand_logits.shape != onnx_logits.shape:
            raise ContractError([f"output shape {cand_logits.shape} != ONNX shape {onnx_logits.shape}"])

        max_logit_diff = max(max_logit_diff, float(np.abs(cand_logits - onnx_logits).max()))
        ref_res = interpret(onnx_meta, onnx_logits.tolist(), mode=mode)
        cand_res = interpret(onnx_meta, cand_logits.tolist(), mode=mode)
        if ref_res["probabilities"] is None or cand_res["probabilities"] is None:
            return {
                "status": "failed",
                "samples": len(tensors),
                "pass": False,
                "reason": f"interpret() rejected output: ref={ref_res}, candidate={cand_res}",
            }

        ref_p = np.asarray([ref_res["probabilities"][cid] for cid in class_ids], dtype=np.float64)
        cand_p = np.asarray([cand_res["probabilities"][cid] for cid in class_ids], dtype=np.float64)
        max_prob_diff = max(max_prob_diff, float(np.abs(cand_p - ref_p).max()))
        argmax_agree += int(cand_res["top_class"] == ref_res["top_class"])
        status_agree += int(cand_res["status"] == ref_res["status"])

    n = len(tensors)
    passed = bool(n > 0 and max_prob_diff <= prob_atol and argmax_agree == n and status_agree == n)
    return {
        "status": "passed" if passed else "failed",
        "reference": "onnxruntime-cpu",
        "samples": n,
        "prob_atol": prob_atol,
        "max_abs_prob_diff": max_prob_diff,
        "max_abs_logit_diff": max_logit_diff,
        "argmax_agreement": argmax_agree / n,
        "status_agreement": status_agree / n,
        "pass": passed,
    }


def _verify_coreml_runtime_parity(
    mlmodel: Any,
    onnx_dir: str | Path,
    tensors: list[np.ndarray],
    *,
    input_name: str,
    output_name: str,
    prob_atol: float,
    ct_module: Any,
) -> dict:
    """Run ``verify_logits_onnx_parity`` against ``mlmodel.predict`` when supported (macOS or mock)."""
    real_mlmodel_cls = getattr(getattr(ct_module, "models", None), "MLModel", None)
    if sys.platform != "darwin" and isinstance(real_mlmodel_cls, type) and isinstance(mlmodel, real_mlmodel_cls):
        return {
            "status": "not-run",
            "reference": "onnxruntime-cpu",
            "samples": 0,
            "prob_atol": prob_atol,
            "pass": None,
            "reason": f"Core ML runtime prediction requires macOS (current platform: {sys.platform})",
        }

    if not hasattr(mlmodel, "predict"):
        return {
            "status": "not-run",
            "reference": "onnxruntime-cpu",
            "samples": 0,
            "prob_atol": prob_atol,
            "pass": None,
            "reason": "Core ML model object does not expose predict()",
        }

    def _predict(x: np.ndarray) -> np.ndarray:
        pred = mlmodel.predict({input_name: x})
        if output_name not in pred:
            raise ContractError([f"Core ML output missing {output_name!r}; got {sorted(pred)}"])
        return np.asarray(pred[output_name], dtype=np.float32)

    try:
        return verify_logits_onnx_parity(_predict, onnx_dir, tensors, prob_atol=prob_atol)
    except ContractError:
        raise
    except Exception as exc:  # noqa: BLE001 — coremltools raises platform error on non-macOS
        if sys.platform != "darwin":
            return {
                "status": "not-run",
                "reference": "onnxruntime-cpu",
                "samples": 0,
                "prob_atol": prob_atol,
                "pass": None,
                "reason": f"Core ML runtime prediction unavailable on {sys.platform}: {exc}",
            }
        raise


def _verify_onnx_matches_run(onnx_meta: dict, loaded: LoadedRun) -> None:
    problems: list[str] = []
    inp = onnx_meta["input"]
    out = onnx_meta["output"]
    if inp["name"] != "input":
        problems.append(f"model.json input.name must be 'input', got {inp['name']!r}")
    if out["name"] != "logits" or out["type"] != "logits":
        problems.append(f"model.json output must be logits named 'logits', got {out}")
    if (int(inp["width"]), int(inp["height"])) != (loaded.input_size, loaded.input_size):
        problems.append(f"model.json input size {(inp['width'], inp['height'])} != checkpoint {loaded.input_size}")
    expected_ids = [c["id"] for c in loaded.classes]
    got_ids = [c["id"] for c in onnx_meta["classes"]]
    if got_ids != expected_ids:
        problems.append(f"model.json classes {got_ids} != checkpoint classes {expected_ids}")
    if not np.allclose(inp["mean"], loaded.mean, atol=1e-6) or not np.allclose(inp["std"], loaded.std, atol=1e-6):
        problems.append("model.json mean/std disagree with checkpoint")
    if problems:
        raise ContractError(problems)


def export_coreml(
    run_dir: str | Path,
    out_dir: str | Path,
    *,
    kind: str,
    model_id: str = "ripecheck-stage",
    version: str = "0.1.0",
    min_confidence: float = 0.6,
    precision: str = DEFAULT_PRECISION,
    deployment_target: str = DEFAULT_DEPLOYMENT_TARGET,
    parity_samples: int = 16,
    onnx_dir: str | Path | None = None,
    manifest_path: str | Path | None = None,
    prob_atol: float = DEFAULT_PARITY_PROB_ATOL,
    coremltools_module: Any = None,
) -> Path:
    """Export ``RipeCheck.mlpackage`` + ``coreml.json`` alongside strict v1 ``model.json`` + ``model.onnx``.

    If ``onnx_dir`` is omitted, ``export_run`` is invoked first into ``out_dir`` so the
    strict v1 ``model.json`` and ``model.onnx`` are always present and cryptographically
    bound in ``coreml.json``. If ``onnx_dir`` is provided, its verified ``model.json`` and
    ``model.onnx`` are copied untouched into ``out_dir`` (when distinct) without mutating
    ``run_dir``.
    """
    import torch

    if kind not in ("smoke", "candidate"):
        raise ContractError(["export-coreml only produces kind 'smoke' or 'candidate'; use `release` after the gate"])
    if precision != "float32":
        raise CoreMLExportError(f"Core ML export requires precision='float32' for ONNX parity, got {precision!r}")
    if parity_samples <= 0:
        raise CoreMLExportError(f"parity_samples must be >= 1, got {parity_samples!r}")

    loaded = load_run_checkpoint(run_dir)
    resolved_manifest = Path(manifest_path) if manifest_path is not None else Path(loaded.run_info["manifest"])
    if not resolved_manifest.is_file():
        raise CoreMLExportError(f"manifest not found: {resolved_manifest}")

    expected_manifest_sha = loaded.run_info.get("manifest_sha256")
    if not isinstance(expected_manifest_sha, str) or not _SHA256_RE.fullmatch(expected_manifest_sha):
        raise ContractError(["run.json is missing a valid 64-char lowercase manifest_sha256"])
    actual_manifest_sha = sha256_file(resolved_manifest)
    if actual_manifest_sha != expected_manifest_sha:
        raise ContractError(
            [
                f"manifest sha256 mismatch: {resolved_manifest} has {actual_manifest_sha}, "
                f"but run.json expects {expected_manifest_sha}"
            ]
        )

    manifest = load_manifest(resolved_manifest)
    synthetic = is_synthetic(manifest)
    if kind == "candidate" and synthetic:
        raise ContractError(["a synthetic dataset can only produce a 'smoke' model"])

    # Strictly require validation samples (split == 'val') — NEVER fall back to reading test photos.
    val_samples = manifest.by_split("val")
    if not val_samples:
        raise ContractError(
            [
                "export-coreml requires validation samples (split == 'val') for parity checks; "
                "refusing to fall back to test or train samples"
            ]
        )

    ct = coremltools_module if coremltools_module is not None else import_coremltools()
    target = resolve_deployment_target(ct, deployment_target)
    compute_precision = ct.precision.FLOAT32

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # Ensure strict v1 model.json + model.onnx live in out_dir without adding extra keys to model.json.
    if onnx_dir is None:
        export_run(
            run_dir,
            out_dir,
            kind=kind,
            model_id=model_id,
            version=version,
            min_confidence=min_confidence,
            parity_samples=parity_samples,
        )
        onnx_meta, _ = load_model_dir(out_dir)
    else:
        src_onnx_dir = Path(onnx_dir)
        onnx_meta, src_onnx_path = load_model_dir(src_onnx_dir)
        if onnx_meta["kind"] != kind:
            raise ContractError([f"onnx_dir kind {onnx_meta['kind']!r} != requested kind {kind!r}"])
        if src_onnx_dir.resolve() != out_dir.resolve():
            shutil.copy2(src_onnx_dir / "model.json", out_dir / "model.json")
            shutil.copy2(src_onnx_path, out_dir / src_onnx_path.name)
    _verify_onnx_matches_run(onnx_meta, loaded)

    input_name = "input"
    output_name = "logits"
    wrapper = build_logits_wrapper(loaded.model)
    example = torch.zeros(1, 3, loaded.input_size, loaded.input_size, dtype=torch.float32)
    # coremltools>=8.0 reliably converts TorchScript-traced torchvision backbones; suppress
    # PyTorch's upstream torch.jit.trace deprecation warning (parity checks below guard correctness).
    with warnings.catch_warnings(), torch.no_grad():
        warnings.simplefilter("ignore", (FutureWarning, DeprecationWarning))
        traced = torch.jit.trace(wrapper, example)
        traced.eval()

    mlmodel = ct.convert(
        traced,
        source="pytorch",
        convert_to="mlprogram",
        inputs=[ct.TensorType(name=input_name, shape=(1, 3, loaded.input_size, loaded.input_size), dtype=np.float32)],
        outputs=[ct.TensorType(name=output_name, dtype=np.float32)],
        minimum_deployment_target=target,
        compute_precision=compute_precision,
    )

    mlmodel.short_description = f"RipeCheck {loaded.task} ({kind}, {precision}, {PREPROCESSING_ID})"
    mlmodel.version = onnx_meta["version"]
    mlmodel.author = "RipeCheck"
    mlmodel.license = "MIT"
    if hasattr(mlmodel, "user_defined_metadata") and isinstance(mlmodel.user_defined_metadata, dict):
        mlmodel.user_defined_metadata.update(
            {
                "ripecheck.schema_version": COREML_SIDECAR_SCHEMA_VERSION,
                "ripecheck.model_id": onnx_meta["modelId"],
                "ripecheck.kind": onnx_meta["kind"],
                "ripecheck.task": onnx_meta["task"],
                "ripecheck.preprocessing": PREPROCESSING_ID,
                "ripecheck.precision": precision,
                "ripecheck.deployment_target": deployment_target,
                "ripecheck.classes": json.dumps([c["id"] for c in onnx_meta["classes"]]),
            }
        )

    mlpackage_path = out_dir / COREML_PACKAGE_FILENAME
    if mlpackage_path.exists():
        if mlpackage_path.is_dir():
            shutil.rmtree(mlpackage_path)
        else:
            mlpackage_path.unlink()
    mlmodel.save(str(mlpackage_path))

    # Canonical ripecheck-preprocess-v1 parity samples (validation split ONLY — never test).
    spec = PreprocessSpec(loaded.input_size, loaded.input_size, loaded.mean, loaded.std)
    chosen = val_samples[:parity_samples]
    tensors = [
        preprocess(
            rgb := load_image_srgb(manifest.resolve(sample)), sample_crop(sample, rgb.shape[1], rgb.shape[0]), spec
        )[None]
        for sample in chosen
    ]

    def _traced_predict(x: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            return traced(torch.from_numpy(x)).detach().cpu().numpy()

    traced_parity = verify_logits_onnx_parity(_traced_predict, out_dir, tensors, prob_atol=prob_atol)
    runtime_parity = _verify_coreml_runtime_parity(
        mlmodel,
        out_dir,
        tensors,
        input_name=input_name,
        output_name=output_name,
        prob_atol=prob_atol,
        ct_module=ct,
    )

    parity_report = {
        "preprocessing": PREPROCESSING_ID,
        "precision": precision,
        "deployment_target": deployment_target,
        "output_name": output_name,
        "traced_onnx_parity": traced_parity,
        "coreml_runtime_parity": runtime_parity,
    }
    parity_path = out_dir / COREML_PARITY_FILENAME
    parity_path.write_text(json.dumps(parity_report, indent=2) + "\n", encoding="utf-8")

    if not traced_parity["pass"]:
        raise ContractError([f"traced PyTorch↔ONNX parity failed: {traced_parity}"])
    if runtime_parity["pass"] is False:
        raise ContractError([f"Core ML↔ONNX runtime parity failed: {runtime_parity}"])

    sidecar = build_coreml_sidecar(
        model_json_path=out_dir / "model.json",
        onnx_meta=onnx_meta,
        checkpoint_sha256=loaded.checkpoint_sha256,
        mlpackage_path=mlpackage_path,
        precision=precision,
        parity_report_sha256=sha256_file(parity_path),
        release_report_sha256=None,
    )
    write_coreml_sidecar(sidecar, out_dir)
    return out_dir
