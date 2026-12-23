"""Offline predictions with onnxruntime, written as contract prediction records (JSONL)."""

from __future__ import annotations

import json
from pathlib import Path

from .contract import load_model_dir
from .manifest import load_manifest
from .outcome import interpret
from .preprocess import PreprocessSpec, load_image_srgb, preprocess
from .train import sample_crop


def predict(
    model_dir: str | Path, manifest_path: str | Path, out_path: str | Path, *, split: str | None = "test"
) -> Path:
    import onnxruntime as ort

    meta, onnx_path = load_model_dir(model_dir)
    manifest = load_manifest(manifest_path)
    samples = manifest.by_split(split) if split else manifest.samples
    inp = meta["input"]
    spec = PreprocessSpec(inp["width"], inp["height"], tuple(inp["mean"]), tuple(inp["std"]))
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for s in samples:
            try:
                rgb = load_image_srgb(manifest.resolve(s))
                x = preprocess(rgb, sample_crop(s, rgb.shape[1], rgb.shape[0]), spec)[None]
                raw = sess.run([meta["output"]["name"]], {inp["name"]: x})[0].reshape(-1).tolist()
                res = interpret(meta, raw, mode="evaluation")
            except Exception:  # noqa: BLE001 — any failure is an "error" record, never a class
                res = {"status": "error", "top_class": None, "probabilities": None}
            record = {
                "sample_id": s.sample_id,
                "source": "python",
                "status": res["status"],
                "top_class": res["top_class"],
                "probabilities": res["probabilities"],
                "model_id": meta["modelId"],
                "model_version": meta["version"],
            }
            f.write(json.dumps(record) + "\n")
    return out_path
