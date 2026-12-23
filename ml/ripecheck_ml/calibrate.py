"""Temperature scaling (Guo et al., 2017) fitted on validation logits."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from .metrics import ece


def _log_softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(axis=1, keepdims=True)
    return z - np.log(np.exp(z).sum(axis=1, keepdims=True))


def nll(logits: np.ndarray, labels: np.ndarray, t: float) -> float:
    lp = _log_softmax(logits / t)
    return float(-lp[np.arange(len(labels)), labels].mean())


def fit_temperature(logits: np.ndarray, labels: np.ndarray, lo: float = 0.05, hi: float = 20.0) -> float:
    """Golden-section search on log T (NLL is unimodal in T for a fixed set of logits)."""
    a, b = math.log(lo), math.log(hi)
    phi = (math.sqrt(5) - 1) / 2
    c, d = b - phi * (b - a), a + phi * (b - a)
    for _ in range(80):
        if nll(logits, labels, math.exp(c)) < nll(logits, labels, math.exp(d)):
            b = d
        else:
            a = c
        c, d = b - phi * (b - a), a + phi * (b - a)
    return float(math.exp((a + b) / 2))


def _ece(logits: np.ndarray, labels: np.ndarray, t: float) -> float:
    p = np.exp(_log_softmax(logits / t))
    return ece(p.max(axis=1), p.argmax(axis=1) == labels)


def calibrate_run(run_dir: str | Path) -> dict:
    run_dir = Path(run_dir)
    data = np.load(run_dir / "val_logits.npz")
    logits, labels = data["logits"].astype(np.float64), data["labels"].astype(np.int64)
    t = fit_temperature(logits, labels)
    result = {
        "temperature": t,
        "n_val": int(len(labels)),
        "nll_before": nll(logits, labels, 1.0),
        "nll_after": nll(logits, labels, t),
        "ece_before": _ece(logits, labels, 1.0),
        "ece_after": _ece(logits, labels, t),
        "note": "Fitted on the validation split. Re-check calibration on the test split in evaluate.",
    }
    (run_dir / "calibration.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result
