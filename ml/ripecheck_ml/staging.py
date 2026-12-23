"""CPU preparation of unchanged canonical tensors before allocating a CUDA model."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import numpy as np


def prepare(manifest, samples, condition, names, out, clean_features=None):
    import torch

    from .perturb import key, prepare_lut
    from .robustness import CaptureDataset

    out = Path(out)
    path = out / "staging-input.npy"
    required = len(samples) * 3 * 224 * 224 * 4
    # The single scratch file is overwritten between jobs; no cohort is dropped.
    if shutil.disk_usage(out).free - required < 15 * 2**30:
        raise RuntimeError("insufficient D: reserve for staging tensors")
    start = time.monotonic()
    lut_dir = out / "colour-luts"
    if condition[0] in ("wb", "mixed"):
        prepare_lut(condition[1] if condition[0] == "wb" else -1500, lut_dir)
    dataset = CaptureDataset(manifest, samples, condition, names, clean_features, lut_dir=lut_dir)
    workers = min(4, len(samples)) if len(samples) < 3000 else 2
    loader = torch.utils.data.DataLoader(dataset, batch_size=48, num_workers=workers, pin_memory=False)
    staging = np.lib.format.open_memmap(path, mode="w+", dtype=np.float32, shape=(len(samples), 3, 224, 224))
    fg, color, stats, offset = [], [], [], 0
    for images, features, colors, masks in loader:
        end = offset + len(images)
        staging[offset:end] = images.numpy()
        fg.append(features.numpy())
        color.append(colors.numpy())
        stats.append(masks.numpy())
        offset = end
    if offset != len(samples):
        raise ValueError("incomplete staged cohort")
    staging.flush()
    del staging, loader
    seconds = time.monotonic() - start
    with (out / "cpu-preparation.jsonl").open("a", encoding="utf-8") as stream:
        stream.write(
            json.dumps(
                {
                    "condition": key(condition),
                    "samples": len(samples),
                    "seconds": seconds,
                    "scratch_bytes": required,
                    "workers": workers,
                    "cuda_model_allocated_by_stage": False,
                }
            )
            + "\n"
        )
    return path, {"fg": np.concatenate(fg), "color": np.concatenate(color), "mask": np.concatenate(stats)}
