"""Independent colour/texture implementation inspired by AvocadoRipenessResearch.

Method credit: Arshyi/AvocadoRipenessResearch (MIT), pinned commit
5e61159a1764efe6831c5e8b1d6deff19fb5bb30. No source is copied. Circular hue
summaries also follow the method discussed in ZOE-YO618/avocado-ripeness (MIT).
This brightness/saturation studio mask is not an avocado detector.
"""

from __future__ import annotations

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from .baselines import _rgb_to_hsv
from .preprocess import PreprocessSpec, load_image_srgb, preprocess

VERSION = "foreground-colour-texture-v1"
SPEC = PreprocessSpec(128, 128, (0.0, 0.0, 0.0), (1.0, 1.0, 1.0))
HGB_PARAMS = dict(
    max_iter=220,
    learning_rate=0.07,
    max_leaf_nodes=31,
    min_samples_leaf=25,
    l2_regularization=1.0,
    class_weight="balanced",
    early_stopping=False,
    random_state=1234,
)


def circular_hue(hue: np.ndarray, weights: np.ndarray) -> tuple[float, float, float, float]:
    """Weighted circular mean in turns, cosine, sine and resultant concentration.

    Achromatic / cancelling samples have a defined zero mean and resultant.
    Cosine and sine retain continuity across the hue wrap for the estimator.
    """
    weight = float(weights.sum())
    if weight <= 1e-12:
        return 0.0, 0.0, 0.0, 0.0
    angle = 2 * np.pi * hue
    co, si = float(np.sum(weights * np.cos(angle)) / weight), float(np.sum(weights * np.sin(angle)) / weight)
    concentration = float(np.hypot(co, si))
    mean = float((np.arctan2(si, co) / (2 * np.pi)) % 1) if concentration > 1e-12 else 0.0
    return mean, co, si, concentration


def foreground_features(x: np.ndarray) -> dict[str, float]:
    """Canonical unnormalised CHW RGB -> named, finite, image-only features."""
    if x.ndim != 3 or x.shape[0] != 3 or min(x.shape[1:]) < 2 or not np.isfinite(x).all():
        raise ValueError("expected finite RGB [3,H,W], at least 2 by 2")
    rgb = np.clip(x.transpose(1, 2, 0), 0, 1).astype(np.float64)
    hsv = _rgb_to_hsv(rgb)
    mask = (hsv[..., 2] < 0.95) & ((hsv[..., 1] > 0.08) | (hsv[..., 2] < 0.70))
    if mask.mean() < 0.01:
        # Deterministic central fallback; no learned or dataset-derived thresholds.
        yy, xx = np.ogrid[: rgb.shape[0], : rgb.shape[1]]
        mask = ((yy + 0.5) / rgb.shape[0] - 0.5) ** 2 + ((xx + 0.5) / rgb.shape[1] - 0.5) ** 2 < 0.35**2
    out = {}

    def stats(prefix, values):
        out[prefix + "_mean"] = float(values.mean())
        out[prefix + "_std"] = float(values.std())
        for q in (10, 50, 90):
            out[f"{prefix}_q{q}"] = float(np.percentile(values, q))

    for i, channel in enumerate("rgb"):
        stats(f"rgb_{channel}_fg", rgb[..., i][mask])
        stats(f"rgb_{channel}_all", rgb[..., i].ravel())
        hist = np.histogram(rgb[..., i][mask], bins=8, range=(0, 1))[0]
        for j, value in enumerate(hist / hist.sum()):
            out[f"rgb_{channel}_hist_{j}"] = float(value)
    for i, channel in enumerate("hsv"):
        stats(f"hsv_{channel}_fg", hsv[..., i][mask])
    for name, value in zip(
        ("mean", "cos", "sin", "resultant"), circular_hue(hsv[..., 0][mask], hsv[..., 1][mask]), strict=True
    ):
        out[f"hue_circular_{name}"] = value
    gray = rgb @ np.array([0.299, 0.587, 0.114])
    stats("gray_fg", gray[mask])
    edges = np.concatenate(
        [
            np.abs(np.diff(gray, axis=0))[mask[1:] & mask[:-1]],
            np.abs(np.diff(gray, axis=1))[mask[:, 1:] & mask[:, :-1]],
        ]
    )
    out["edge_abs_mean"] = float(edges.mean()) if edges.size else 0.0
    out["edge_abs_q90"] = float(np.percentile(edges, 90)) if edges.size else 0.0
    means = rgb[mask].mean(0)
    for channel, value in zip("rgb", means / max(means.sum(), 1e-9), strict=True):
        out[f"chromatic_{channel}"] = float(value)
    out["red_green_ratio"] = float(means[0] / max(means[1], 1e-6))
    out["green_blue_ratio"] = float(means[1] / max(means[2], 1e-6))
    out["excess_green"] = float(2 * means[1] - means[0] - means[2])
    h, w = rgb.shape[:2]
    center = rgb[h // 4 : max(h // 4 + 1, 3 * h // 4), w // 4 : max(w // 4 + 1, 3 * w // 4)]
    for i, channel in enumerate("rgb"):
        out[f"rgb_{channel}_center_mean"] = float(center[..., i].mean())
    assert np.isfinite(list(out.values())).all()
    return out


def features(manifest, samples, cache: Path | None = None) -> tuple[np.ndarray, list[str]]:
    from .train import sample_crop

    fingerprint = hashlib.sha256(
        json.dumps(
            [
                VERSION,
                [
                    (
                        s.sample_id,
                        str(manifest.resolve(s)),
                        s.crop,
                        manifest.resolve(s).stat().st_size,
                        manifest.resolve(s).stat().st_mtime_ns,
                    )
                    for s in samples
                ],
            ],
            sort_keys=True,
        ).encode()
    ).hexdigest()
    if cache and cache.exists():
        with np.load(cache, allow_pickle=False) as data:
            if str(data["fingerprint"]) == fingerprint:
                return data["x"], data["names"].tolist()

    def extract(sample):
        rgb = load_image_srgb(manifest.resolve(sample))
        return foreground_features(preprocess(rgb, sample_crop(sample, rgb.shape[1], rgb.shape[0]), SPEC))

    with ThreadPoolExecutor(max_workers=2) as pool:
        rows = list(pool.map(extract, samples))
    names = sorted(rows[0])
    x = np.array([[r[n] for n in names] for r in rows], dtype=np.float64)
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        np.savez(cache, x=x, names=np.array(names), fingerprint=np.array(fingerprint))
    return x, names


def fit_hgb(x, y):
    from sklearn.ensemble import HistGradientBoostingClassifier

    return HistGradientBoostingClassifier(**HGB_PARAMS).fit(x, y)


def probabilities(model, x, k):
    out = np.zeros((len(x), k))
    out[:, model.classes_.astype(int)] = model.predict_proba(x)
    return out
