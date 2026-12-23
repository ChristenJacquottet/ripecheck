"""Exact colour-LR histogram bins; auxiliary precision correction, no model changes."""

from __future__ import annotations

import argparse
import json
import os
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from . import baselines
from .augmented import headroom, require_development
from .grouped import development_samples, save, sha
from .manifest import load_manifest
from .perturb import CONDITIONS, key, perturb
from .preprocess import load_image_srgb, preprocess
from .train import sample_crop

BINS = (("hue", 0, 12), ("saturation", 1, 6), ("value", 2, 9))
_STATE = {}
_LIMIT = None


def colour_bins(chw):
    # Preserve the classifier's dtype, reshape and NumPy histogram edge semantics.
    rgb = np.clip(chw.transpose(1, 2, 0), 0, 1).reshape(-1, 3)
    hsv = baselines._rgb_to_hsv(rgb)
    result = {}
    for name, channel, bins in BINS:
        values = hsv[:, channel]
        counts, edges = np.histogram(values, bins=bins, range=(0, 1))
        indices = np.clip(np.searchsorted(edges, values, side="right") - 1, 0, bins - 1)
        if not np.array_equal(np.bincount(indices, minlength=bins), counts):
            raise ValueError("pixel bin assignments do not reproduce classifier histogram")
        result[name] = indices
    return result


def exact_transitions(before, after):
    a, b = colour_bins(before), colour_bins(after)
    return {
        name: np.bincount(a[name] * bins + b[name], minlength=bins**2).reshape(bins, bins) / len(a[name])
        for name, _, bins in BINS
    }


def init_worker(manifest_path):
    global _LIMIT
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    _LIMIT = threadpool_limits(1)
    m = load_manifest(manifest_path, check_files=False)
    pool = development_samples(m)
    require_development(pool)
    _STATE.update(manifest=m, pool=pool)


def block(indices):
    started = time.monotonic()
    matrices, descriptors = [], []
    for i in indices:
        s = _STATE["pool"][i]
        require_development([s])
        rgb = load_image_srgb(_STATE["manifest"].resolve(s))
        crop = sample_crop(s, rgb.shape[1], rgb.shape[0])
        a, b = (preprocess(perturb(rgb, "exposure", ev), crop, baselines._SPEC) for ev in (0.5, 1))
        matrices.append(exact_transitions(a, b))
        descriptors.append([baselines.color_features(a), baselines.color_features(b)])
    return {
        "indices": np.asarray(indices),
        "descriptors": np.asarray(descriptors),
        "worker_seconds": time.monotonic() - started,
        **{name: np.asarray([m[name] for m in matrices]) for name, _, _ in BINS},
    }


def repair(manifest_path, root, workers=4):
    root = Path(root)
    old = json.loads((root / "provenance.json").read_text(encoding="utf-8"))
    ledger = root.parent / "ledger.jsonl"
    if sha(ledger) != old["inputs"]["ledger_sha256"]:
        raise ValueError("original ledger changed")
    m = load_manifest(manifest_path, check_files=False)
    pool = development_samples(m)
    require_development(pool)
    if m.sha256() != old["inputs"]["manifest_sha256"] or len(pool) != 9518:
        raise ValueError("original development input changed")
    paths = sorted((root / "evaluation").glob("block-*.npz"))
    if len(paths) != 298:
        raise ValueError("complete original evaluation blocks required")
    started = time.monotonic()
    data, seen = {n: [] for n, _, _ in BINS}, []
    max_change, worker_seconds = {n: 0.0 for n, _, _ in BINS}, 0.0
    indices = [key(c) for c in CONDITIONS]
    select = [indices.index("exposure-0.5"), indices.index("exposure-1")]
    hashes = {p.name: sha(p) for p in paths}
    model_files = sorted(root.glob("cv-*/*.npz")) + sorted(root.glob("cv-*/*.joblib"))
    models_before = {str(p.relative_to(root)): sha(p) for p in model_files}
    with ProcessPoolExecutor(workers, initializer=init_worker, initargs=(str(manifest_path),)) as executor:
        for offset in range(0, len(paths), workers):
            group = paths[offset : offset + workers]
            futures = []
            for p in group:
                with np.load(p) as source:
                    futures.append(executor.submit(block, source["indices"].tolist()))
            for p, future in zip(group, futures, strict=True):
                headroom(root)
                result = future.result()
                with np.load(p) as source:
                    if not np.array_equal(result["indices"], source["indices"]):
                        raise ValueError("diagnostic sample order changed")
                    if not np.array_equal(result["descriptors"], source["color"][:, select]):
                        raise ValueError("precision correction changed classifier descriptors")
                    for name in data:
                        data[name].append(result[name])
                        max_change[name] = max(
                            max_change[name], float(np.max(np.abs(result[name] - source["hist_" + name])))
                        )
                seen.extend(result["indices"].tolist())
                worker_seconds += result["worker_seconds"]
            print(f"[histogram precision] {len(seen)}/9518 photos; descriptors byte-identical", flush=True)
    if (
        seen != list(range(9518))
        or any(sha(p) != hashes[p.name] for p in paths)
        or any(sha(root / p) != digest for p, digest in models_before.items())
    ):
        raise ValueError("source block coverage or bytes changed during diagnostic correction")
    np.savez(
        root / "histogram-precision.npz", **{n: np.concatenate(v) for n, v in data.items()}, indices=np.array(seen)
    )
    if sha(ledger) != old["inputs"]["ledger_sha256"]:
        raise ValueError("original ledger changed during CPU diagnostic")
    save(
        root / "histogram-precision.json",
        {
            "cpu_job_elapsed_seconds": time.monotonic() - started,
            "worker_job_elapsed_seconds": worker_seconds,
            "method": "exact classifier float32 HSV and np.histogram edges",
            "trigger": (
                "Synthetic uint8 RGB check found 116 hue and 57 saturation bin mismatches among "
                "65,536 pixels with float64 auxiliary HSV; value bins unchanged."
            ),
            "max_per_photo_bin_transition_fraction_correction": max_change,
            "source_blocks_sha256": hashes,
            "source_blocks_unchanged": True,
            "trained_and_prediction_artifacts_unchanged": True,
            "trained_and_prediction_artifacts_sha256": models_before,
            "classifier_descriptors_byte_identical": True,
            "samples": len(seen),
            "output_sha256": sha(root / "histogram-precision.npz"),
            "implementation_sha256": sha(__file__),
            "gpu_hours_added": 0,
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--run-dir", default="runs/augmented-baselines-v1")
    parser.add_argument("--workers", type=int, choices=(1, 2, 3, 4), default=4)
    args = parser.parse_args()
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    repair(Path(args.manifest).resolve(), Path(args.run_dir).resolve(), args.workers)


if __name__ == "__main__":
    main()
