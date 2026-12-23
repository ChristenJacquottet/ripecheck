"""Reference baselines a model must beat before anyone calls it "significant".

* ``majority`` — always predicts the most frequent training stage.
* ``color``    — multinomial logistic regression (numpy only) on colour statistics of the
  same canonical crop the app analyses: HSV histograms plus mean/std RGB. It is the
  honest version of the 2023 prototype's hue thresholds: if a CNN cannot beat skin colour,
  it has not learned anything colour can't tell you.
* ``foreground-hgb`` — independently implemented foreground colour/texture features
  plus histogram gradient boosting; method credit in ``foreground.py``.

All write contract prediction records (``source: baseline-*``) that ``evaluate`` reads.
Baselines never abstain, which makes "beats the baseline" a conservative test for a model
that may answer "uncertain".
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import numpy as np

from .manifest import Manifest, Sample, load_manifest
from .metrics import confusion, macro, per_class
from .preprocess import PreprocessSpec, load_image_srgb, preprocess

FEATURE_SIZE = 64
SIMPLE_BASELINES = ("baseline-color", "baseline-foreground-hgb")
_SPEC = PreprocessSpec(FEATURE_SIZE, FEATURE_SIZE, (0.0, 0.0, 0.0), (1.0, 1.0, 1.0))


def _rgb_to_hsv(rgb: np.ndarray) -> np.ndarray:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn
    h = np.zeros_like(mx)
    nz = d > 1e-9
    rm = nz & (mx == r)
    gm = nz & (mx == g) & ~rm
    bm = nz & ~rm & ~gm
    h[rm] = ((g - b)[rm] / d[rm]) % 6
    h[gm] = (b - r)[gm] / d[gm] + 2
    h[bm] = (r - g)[bm] / d[bm] + 4
    h = h / 6.0
    s = np.where(mx > 1e-9, d / np.maximum(mx, 1e-9), 0.0)
    return np.stack([h, s, mx], -1)


def color_features(x: np.ndarray) -> np.ndarray:
    """x: float [3,H,W] in [0,1] (canonical crop) → 33-dim colour descriptor."""
    rgb = np.clip(x.transpose(1, 2, 0), 0, 1).reshape(-1, 3)
    hsv = _rgb_to_hsv(rgb)
    w = hsv[:, 1]  # weight hue by saturation so grey background barely counts
    hh = np.histogram(hsv[:, 0], bins=12, range=(0, 1), weights=w)[0]
    hh = hh / max(hh.sum(), 1e-9)
    sh = np.histogram(hsv[:, 1], bins=6, range=(0, 1))[0] / len(rgb)
    vh = np.histogram(hsv[:, 2], bins=9, range=(0, 1))[0] / len(rgb)
    return np.concatenate([hh, sh, vh, rgb.mean(0), rgb.std(0)]).astype(np.float64)


def _sample_feature(m: Manifest, s: Sample) -> np.ndarray:
    from .train import sample_crop

    rgb = load_image_srgb(m.resolve(s))
    return color_features(preprocess(rgb, sample_crop(s, rgb.shape[1], rgb.shape[0]), _SPEC))


def features(m: Manifest, samples: list[Sample], cache: Path | None = None) -> np.ndarray:
    if cache and cache.is_file():
        data = np.load(cache, allow_pickle=False)
        if list(data["ids"]) == [s.sample_id for s in samples]:
            return data["x"]
    x = np.stack([_sample_feature(m, s) for s in samples]) if samples else np.zeros((0, 33))
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        np.savez(cache, x=x, ids=np.array([s.sample_id for s in samples]))
    return x


def _softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def fit_logreg(x: np.ndarray, y: np.ndarray, k: int, l2: float, iters: int = 800, lr: float = 0.5):
    """Full-batch gradient descent on L2-regularised softmax cross-entropy (class-balanced)."""
    n, d = x.shape
    w, b = np.zeros((d, k)), np.zeros(k)
    counts = np.bincount(y, minlength=k).astype(float)
    sw = (n / (k * np.maximum(counts, 1)))[y]
    onehot = np.eye(k)[y]
    for _ in range(iters):
        p = _softmax(x @ w + b)
        g = (p - onehot) * sw[:, None] / n
        w -= lr * (x.T @ g + l2 * w)
        b -= lr * g.sum(0)
    return w, b


def _macro_f1(y: np.ndarray, pred: np.ndarray, k: int) -> float:
    return macro(per_class(confusion(y, pred, k))["f1"])


def _records(samples, probs, ids, source):
    for s, p in zip(samples, probs, strict=True):
        dist = {c: float(v) for c, v in zip(ids, p, strict=True)}
        yield {
            "sample_id": s.sample_id,
            "source": source,
            "status": "evaluation-result",
            "top_class": ids[int(np.argmax(p))],
            "probabilities": dist,
            "model_id": source,
            "model_version": "1",
        }


def select_baseline(scores: dict[str, float], manifest_sha256: str, *, protocol: str) -> dict:
    """Freeze a deterministic choice by development strict macro recall, never test."""
    if set(scores) != set(SIMPLE_BASELINES) or not all(np.isfinite(v) for v in scores.values()):
        raise ValueError("need finite development scores for both simple baselines")
    return {
        "selected": min(scores, key=lambda name: (-scores[name], name)),
        "candidate_scores": scores,
        "metric": "macro_recall_strict",
        "scope": "train+val",
        "protocol": protocol,
        "manifest_sha256": manifest_sha256,
    }


def valid_selection(selection: dict | None, name: str, manifest_sha256: str) -> bool:
    if not selection or selection.get("scope") != "train+val" or selection.get("metric") != "macro_recall_strict":
        return False
    try:
        expected = select_baseline(selection["candidate_scores"], manifest_sha256, protocol=selection["protocol"])
        return selection == expected and selection["selected"] == name
    except (KeyError, TypeError, ValueError):
        return False


def run_baselines(
    manifest_path: str | Path,
    out_dir: str | Path,
    *,
    eval_split: str = "test",
    eval_manifest_path: str | Path | None = None,
    feature_cache: bool = True,
) -> dict:
    """Fit on train, select L2 on val, write ``baseline-{majority,color}.<split>.jsonl``.

    ``eval_manifest_path`` evaluates on another manifest (e.g. phone field captures) with
    the same class ids.
    """
    m = load_manifest(manifest_path)
    ids, k = m.labels.ids, len(m.labels.ids)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    em = load_manifest(eval_manifest_path) if eval_manifest_path else m
    if em.labels.ids != ids:
        raise ValueError(f"class ids differ: {em.labels.ids} vs {ids}")
    tr, va, te = m.by_split("train"), m.by_split("val"), em.by_split(eval_split)
    if not tr or not va or not te:
        raise ValueError("baselines need non-empty train, val and evaluation splits")
    ytr = np.array([ids.index(s.label) for s in tr])
    yva = np.array([ids.index(s.label) for s in va])

    freq = np.bincount(ytr, minlength=k) / len(ytr)
    maj = np.tile(freq, (len(te), 1))
    _write(out / f"baseline-majority.{eval_split}.jsonl", _records(te, maj, ids, "baseline-majority"))

    cache = (lambda name: out / f"features.{name}.npz") if feature_cache else (lambda name: None)
    xtr, xva = features(m, tr, cache("train")), features(m, va, cache("val"))
    mu, sd = xtr.mean(0), xtr.std(0) + 1e-6
    ztr, zva = (xtr - mu) / sd, (xva - mu) / sd
    best = None
    for l2 in (1e-4, 1e-3, 1e-2, 1e-1):
        w, b = fit_logreg(ztr, ytr, k, l2)
        f1 = _macro_f1(yva, (zva @ w + b).argmax(1), k)
        f1 = -1.0 if np.isnan(f1) else f1
        if best is None or f1 > best[0]:
            best = (f1, l2, w, b)
    f1, l2, w, b = best
    # Freeze the stronger method on development predictions BEFORE extracting test features.
    from .foreground import features as foreground_features
    from .foreground import fit_hgb, probabilities

    fgtr, names = foreground_features(m, tr, cache("foreground-train"))
    fgva, _ = foreground_features(m, va, cache("foreground-val"))
    hgb = fit_hgb(fgtr, ytr)
    scores = {
        "baseline-color": macro(per_class(confusion(yva, (zva @ w + b).argmax(1), k))["recall"]),
        "baseline-foreground-hgb": macro(per_class(confusion(yva, probabilities(hgb, fgva, k).argmax(1), k))["recall"]),
    }
    selection = select_baseline(scores, em.sha256(), protocol="fit train; compare strict macro recall on val")
    (out / "selection.json").write_text(json.dumps(selection, indent=2) + "\n", encoding="utf-8")
    xte = features(em, te, cache(f"{eval_split}-{em.path.stem}"))
    zte = (xte - mu) / sd
    fgte, _ = foreground_features(em, te, cache(f"foreground-{eval_split}-{em.path.stem}"))
    _write(
        out / f"baseline-foreground-hgb.{eval_split}.jsonl",
        _records(te, probabilities(hgb, fgte, k), ids, "baseline-foreground-hgb"),
    )
    _write(out / f"baseline-color.{eval_split}.jsonl", _records(te, _softmax(zte @ w + b), ids, "baseline-color"))
    summary = {
        "majority_class": ids[int(np.argmax(freq))],
        "train_class_counts": dict(Counter(s.label for s in tr)),
        "color": {"l2": l2, "val_macro_f1": f1, "features": int(xtr.shape[1])},
        "eval_split": eval_split,
        "foreground_hgb": {"features": names},
        "selection": selection,
    }
    (out / "baselines.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    return summary


def _write(path: Path, records) -> None:
    with path.open("w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r) + "\n")
