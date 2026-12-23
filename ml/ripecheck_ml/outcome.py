"""Python mirror of ``web/src/inference/outcome.ts`` ``interpretOutput`` (status vocabulary)."""

from __future__ import annotations

import math
from collections.abc import Sequence

PROBABILITY_SUM_TOLERANCE = 1e-3


def softmax(xs: Sequence[float]) -> list[float]:
    m = max(xs)
    exps = [math.exp(x - m) for x in xs]
    s = sum(exps)
    return [e / s for e in exps]


def result_kind(mode: str, kind: str) -> str:
    if kind == "synthetic-fixture" or mode == "simulation":
        return "simulated-result"
    if mode == "evaluation" or kind != "released":
        return "evaluation-result"
    return "result"


def interpret(meta: dict, raw: Sequence[float] | None, mode: str = "evaluation") -> dict:
    """Returns ``{status, top_class, probabilities}`` (probabilities keyed by class id)."""
    classes = meta["classes"]
    err = {"top_class": None, "probabilities": None}
    if raw is None or len(raw) == 0 or len(raw) != len(classes):
        return {"status": "error", "reason": "malformed-output", **err}
    values = [float(v) for v in raw]
    if not all(math.isfinite(v) for v in values):
        return {"status": "error", "reason": "non-finite-output", **err}
    if meta["output"]["type"] == "logits":
        t = meta["output"]["temperature"]
        probs = softmax([v / t for v in values])
    else:
        if any(v < 0 or v > 1 for v in values) or abs(sum(values) - 1) > PROBABILITY_SUM_TOLERANCE:
            return {"status": "error", "reason": "out-of-range-output", **err}
        probs = values
    # First maximum wins, matching the TS reduce with strict ">".
    top = max(range(len(probs)), key=lambda i: (probs[i], -i))
    rk = result_kind(mode, meta["kind"])
    status = "uncertain" if probs[top] < meta["decision"]["minConfidence"] else rk
    return {
        "status": status,
        "top_class": classes[top]["id"],
        "probabilities": {c["id"]: p for c, p in zip(classes, probs, strict=True)},
    }
