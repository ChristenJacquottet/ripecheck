"""Export a training run to an ONNX model directory that satisfies the model contract.

``export`` only ever emits kind ``smoke`` or ``candidate``. Producing a ``released`` model
is a separate, gated step (``release``) that requires a passing evaluation report.
"""

from __future__ import annotations

import json
import shutil
import warnings
from pathlib import Path

import numpy as np

from .contract import ContractError, build_metadata, load_model_dir, validate, write_metadata
from .manifest import is_synthetic, load_manifest
from .preprocess import PreprocessSpec, load_image_srgb, preprocess
from .train import build_model, sample_crop


def export_run(
    run_dir: str | Path,
    out_dir: str | Path,
    *,
    kind: str,
    model_id: str = "ripecheck-stage",
    version: str = "0.1.0",
    min_confidence: float = 0.6,
    parity_samples: int = 16,
) -> Path:
    import onnxruntime as ort
    import torch

    if kind not in ("smoke", "candidate"):
        raise ContractError(["export only produces kind 'smoke' or 'candidate'; use `release` after the gate"])
    run_dir, out_dir = Path(run_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    ckpt = torch.load(run_dir / "best.pt", map_location="cpu", weights_only=True)
    run = json.loads((run_dir / "run.json").read_text(encoding="utf-8"))
    manifest = load_manifest(run["manifest"])
    if kind == "candidate" and is_synthetic(manifest):
        raise ContractError(["a synthetic dataset can only produce a 'smoke' model"])

    classes = ckpt["classes"]
    model = build_model(len(classes), backbone=ckpt.get("backbone", "mobilenet_v3_small"))
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    size = int(ckpt["input_size"])
    onnx_path = out_dir / "model.onnx"
    # The TorchScript exporter is deprecated upstream but produces a plain opset-17 graph
    # that onnxruntime-web 1.31 runs; the parity check below guards correctness. Migrating
    # to the torch.export-based exporter (needs `onnxscript`) is tracked in ml/README.md.
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        torch.onnx.export(
            model,
            torch.zeros(1, 3, size, size),
            str(onnx_path),
            dynamo=False,
            input_names=["input"],
            output_names=["logits"],
            opset_version=17,
        )

    calib_path = run_dir / "calibration.json"
    calib = json.loads(calib_path.read_text(encoding="utf-8")) if calib_path.is_file() else None
    synthetic = is_synthetic(manifest)
    meta = build_metadata(
        model_id=model_id,
        version=version,
        kind=kind,
        task=("synthetic-smoke/" if synthetic else "") + ckpt["task"],
        onnx_path=onnx_path,
        classes=classes,
        width=size,
        height=size,
        mean=list(ckpt["mean"]),
        std=list(ckpt["std"]),
        temperature=calib["temperature"] if calib else 1.0,
        calibrated=calib is not None,
        min_confidence=min_confidence,
        dataset=f"{manifest.path.name} sha256:{run['manifest_sha256']}" + (" (SYNTHETIC)" if synthetic else ""),
        data_card=_display_path(manifest.root / "DATASET_CARD.md")
        if (manifest.root / "DATASET_CARD.md").is_file()
        else None,
        training_run=f"{run_dir.name} git:{run.get('git_sha')}",
        notes=(
            "SYNTHETIC SMOKE MODEL — trained on generated shapes to test the pipeline. Not a ripeness model."
            if synthetic
            else "Candidate model; not evaluated against the release gate."
        )
        + _attribution(manifest),
    )
    write_metadata(meta, out_dir)

    # Parity: PyTorch vs onnxruntime on real preprocessed validation images.
    spec = PreprocessSpec(size, size, tuple(ckpt["mean"]), tuple(ckpt["std"]))
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    max_diff, agree, n = 0.0, 0, 0
    for s in manifest.by_split("val")[:parity_samples] or manifest.samples[:parity_samples]:
        rgb = load_image_srgb(manifest.resolve(s))
        x = preprocess(rgb, sample_crop(s, rgb.shape[1], rgb.shape[0]), spec)[None]
        with torch.no_grad():
            a = model(torch.from_numpy(x)).numpy()[0]
        b = sess.run(["logits"], {"input": x})[0][0]
        max_diff = max(max_diff, float(np.abs(a - b).max()))
        agree += int(a.argmax() == b.argmax())
        n += 1
    parity = {"samples": n, "max_abs_logit_diff": max_diff, "argmax_agreement": agree / max(n, 1)}
    parity["pass"] = bool(n > 0 and max_diff < 1e-4 and agree == n)
    (run_dir / "export_parity.json").write_text(json.dumps(parity, indent=2) + "\n", encoding="utf-8")
    if not parity["pass"]:
        raise ContractError([f"torch↔onnxruntime parity failed: {parity}"])
    return out_dir


def _attribution(manifest) -> str:
    """Licence attribution for third-party training data (e.g. CC BY 4.0), carried in model.json."""
    from .datasets import load_registry

    sources = {s.source for s in manifest.samples}
    names = [
        spec["attribution"]
        for spec in load_registry().values()
        if spec.get("attribution") and spec.get("source_tag") in sources
    ]
    return (" Training data attribution: " + " ".join(names)) if names else ""


def _display_path(p: Path) -> str:
    """Repo-relative path when possible so metadata doesn't leak local directory names."""
    from .paths import REPO_ROOT

    try:
        return str(p.resolve().relative_to(REPO_ROOT))
    except ValueError:
        return p.name


def release(model_dir: str | Path, report_path: str | Path, out_dir: str | Path, *, version: str | None = None) -> Path:
    """Copy a candidate to ``out_dir`` as kind ``released`` — only if its gate report passed."""
    meta, onnx_path = load_model_dir(model_dir)
    report = json.loads(Path(report_path).read_text(encoding="utf-8"))
    problems = []
    if meta["kind"] != "candidate":
        problems.append(f"only candidate models can be released (got {meta['kind']!r})")
    if report.get("synthetic"):
        problems.append("report was computed on synthetic data")
    if not report.get("gate", {}).get("pass"):
        problems.append("evaluation gate did not pass")
    if report.get("model", {}).get("sha256") != meta["file"]["sha256"]:
        problems.append("report was produced for a different model file (sha256 mismatch)")
    if problems:
        raise ContractError(problems)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(onnx_path, out_dir / onnx_path.name)
    shutil.copy2(report_path, out_dir / "evaluation-report.json")
    released = {
        **meta,
        "kind": "released",
        "version": version or meta["version"],
        "evaluation": {
            "status": "passed",
            "report": "evaluation-report.json",
            "testSet": report.get("test_set"),
            "summary": report.get("summary"),
        },
    }
    write_metadata(validate(released), out_dir)
    return out_dir
