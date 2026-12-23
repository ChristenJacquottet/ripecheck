"""Classification metrics with no sklearn dependency (exact, small, auditable)."""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np


def confusion(y_true: Sequence[int], y_pred: Sequence[int], n: int) -> np.ndarray:
    m = np.zeros((n, n), dtype=np.int64)
    for t, p in zip(y_true, y_pred, strict=True):
        m[t, p] += 1
    return m


def per_class(m: np.ndarray) -> dict[str, np.ndarray]:
    tp = np.diag(m).astype(np.float64)
    support = m.sum(axis=1).astype(np.float64)
    predicted = m.sum(axis=0).astype(np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        recall = np.where(support > 0, tp / support, np.nan)
        precision = np.where(predicted > 0, tp / predicted, np.nan)
        f1 = np.where((precision + recall) > 0, 2 * precision * recall / (precision + recall), 0.0)
    f1 = np.where(support > 0, np.nan_to_num(f1, nan=0.0), np.nan)
    return {"precision": precision, "recall": recall, "f1": f1, "support": support}


def macro(values: np.ndarray) -> float:
    """Mean over classes present in the ground truth (NaN = absent class, ignored)."""
    v = values[~np.isnan(values)]
    return float(v.mean()) if v.size else float("nan")


def accuracy(m: np.ndarray) -> float:
    total = m.sum()
    return float(np.trace(m) / total) if total else float("nan")


def macro_f1(y_true: Sequence[int], y_pred: Sequence[int], n: int) -> float:
    return macro(per_class(confusion(y_true, y_pred, n))["f1"])


def ece(confidences: Sequence[float], correct: Sequence[bool], bins: int = 15) -> float:
    """Expected calibration error with equal-width bins on (0, 1]."""
    conf = np.asarray(confidences, dtype=np.float64)
    corr = np.asarray(correct, dtype=np.float64)
    if conf.size == 0:
        return float("nan")
    edges = np.linspace(0.0, 1.0, bins + 1)
    total = 0.0
    for lo, hi in zip(edges[:-1], edges[1:], strict=True):
        sel = (conf > lo) & (conf <= hi) if lo > 0 else (conf >= lo) & (conf <= hi)
        if sel.any():
            total += sel.sum() / conf.size * abs(corr[sel].mean() - conf[sel].mean())
    return float(total)


def ordinal_metrics(y_true: Sequence[int], y_pred: Sequence[int]) -> dict[str, float]:
    """Distance in ordered class indices; callers explicitly choose scored/covered rows."""
    truth, pred = np.asarray(y_true), np.asarray(y_pred)
    if truth.shape != pred.shape or truth.ndim != 1:
        raise ValueError("ordinal arrays must be one-dimensional and equally sized")
    if not truth.size:
        return {"ordinal_mae": float("nan"), "within_one_stage_accuracy": float("nan")}
    distance = np.abs(truth - pred)
    return {"ordinal_mae": float(distance.mean()), "within_one_stage_accuracy": float((distance <= 1).mean())}
