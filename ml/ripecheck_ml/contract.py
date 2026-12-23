"""Model metadata contract v1 (see docs/MODEL_CONTRACT.md).

The JSON Schema is generated from the web app's zod schema; cross-field rules that JSON
Schema cannot express are re-implemented here, mirroring ``web/src/inference/metadata.ts``.
"""

from __future__ import annotations

import hashlib
import json
import math
from datetime import UTC, datetime
from functools import cache
from pathlib import Path

from jsonschema import Draft202012Validator

from .paths import SCHEMA_PATH
from .preprocess import PREPROCESSING_ID

KINDS = ("synthetic-fixture", "smoke", "candidate", "released")


class ContractError(ValueError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


@cache
def _validator() -> Draft202012Validator:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def problems(meta: dict) -> list[str]:
    out = [
        f"{'.'.join(str(p) for p in e.absolute_path) or '(root)'}: {e.message}"
        for e in sorted(_validator().iter_errors(meta), key=lambda e: list(e.absolute_path))
    ]
    if out:
        return out
    ids = [c["id"] for c in meta["classes"]]
    if len(set(ids)) != len(ids):
        out.append("classes: class ids must be unique")
    for key in ("mean", "std"):
        if not all(math.isfinite(v) for v in meta["input"][key]):
            out.append(f"input.{key}: must be finite")
    if not all(v > 0 for v in meta["input"]["std"]):
        out.append("input.std: std must be > 0")
    if not (math.isfinite(meta["output"]["temperature"]) and meta["output"]["temperature"] > 0):
        out.append("output.temperature: temperature must be > 0")
    mc = meta["decision"]["minConfidence"]
    if not (0 < mc <= 1):
        out.append("decision.minConfidence: in (0, 1]")
    ev = meta["evaluation"]
    if meta["kind"] == "released" and (ev["status"] != "passed" or not ev["report"]):
        out.append('evaluation: a released model requires evaluation.status "passed" and a report path')
    if meta["kind"] in ("synthetic-fixture", "smoke") and ev["status"] == "passed":
        out.append("evaluation.status: synthetic or smoke models cannot pass the ripeness evaluation gate")
    return out


def validate(meta: dict) -> dict:
    found = problems(meta)
    if found:
        raise ContractError(found)
    return meta


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def now_iso() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def build_metadata(
    *,
    model_id: str,
    version: str,
    kind: str,
    task: str,
    onnx_path: Path,
    classes: list[dict],
    width: int,
    height: int,
    mean: list[float],
    std: list[float],
    input_name: str = "input",
    output_name: str = "logits",
    output_type: str = "logits",
    temperature: float = 1.0,
    min_confidence: float = 0.6,
    calibrated: bool = False,
    dataset: str,
    data_card: str | None = None,
    training_run: str | None = None,
    notes: str = "",
    evaluation: dict | None = None,
    created_at: str | None = None,
) -> dict:
    if kind not in KINDS:
        raise ContractError([f"kind: unknown kind {kind!r}"])
    meta = {
        "schemaVersion": 1,
        "modelId": model_id,
        "version": version,
        "kind": kind,
        "task": task,
        "createdAt": created_at or now_iso(),
        "file": {
            "path": onnx_path.name,
            "sha256": sha256_file(onnx_path),
            "bytes": onnx_path.stat().st_size,
        },
        "input": {
            "name": input_name,
            "layout": "NCHW",
            "width": width,
            "height": height,
            "channels": 3,
            "colorSpace": "srgb",
            "preprocessing": PREPROCESSING_ID,
            "mean": [float(v) for v in mean],
            "std": [float(v) for v in std],
        },
        "output": {"name": output_name, "type": output_type, "temperature": float(temperature)},
        "classes": classes,
        "decision": {"minConfidence": float(min_confidence), "calibrated": bool(calibrated)},
        "provenance": {
            "dataset": dataset,
            "dataCard": data_card,
            "trainingRun": training_run,
            "notes": notes,
        },
        "evaluation": evaluation or {"status": "not-evaluated", "report": None, "testSet": None, "summary": None},
    }
    return validate(meta)


def load_model_dir(model_dir: str | Path) -> tuple[dict, Path]:
    """Load and fully verify ``model.json`` + ONNX file (schema, rules, hash, size)."""
    model_dir = Path(model_dir)
    meta = validate(json.loads((model_dir / "model.json").read_text(encoding="utf-8")))
    onnx_path = model_dir / meta["file"]["path"]
    if onnx_path.stat().st_size != meta["file"]["bytes"]:
        raise ContractError(["file.bytes: size mismatch"])
    if sha256_file(onnx_path) != meta["file"]["sha256"]:
        raise ContractError(["file.sha256: checksum mismatch"])
    return meta, onnx_path


def write_metadata(meta: dict, model_dir: Path) -> Path:
    path = model_dir / "model.json"
    path.write_text(json.dumps(validate(meta), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path
