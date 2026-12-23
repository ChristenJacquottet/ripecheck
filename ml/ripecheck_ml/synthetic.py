"""SYNTHETIC smoke dataset generator.

Renders textured ellipses whose colour drifts with a made-up ``days_to_ready`` value. The
output exists only to exercise the pipeline (manifest → split → train → export → predict →
browser-eval → evaluate). It contains no avocados and is not evidence of anything.
"""

from __future__ import annotations

import csv
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
from PIL import Image

from .manifest import COLUMNS, load_label_config

CARD = """# DATASET CARD — SYNTHETIC SMOKE DATA

synthetic: true

**These images are computer-generated ellipses, not photographs of avocados.**
Labels use the ripeness-stage ids from `ml/configs/labels.toml` only so the pipeline has
the right shape; the "days_to_ready" values were invented by a random number generator.

- Generator: `ripecheck-ml synth-data` (ml/ripecheck_ml/synthetic.py), seed {seed}
- Fruits: {fruits}, shots per fruit: {shots}, image size: {width}x{height}
- Licence: generated content, MIT (same as the repository)

Any metric computed on this data is a SOFTWARE SMOKE TEST. It is NOT evidence of
ripeness accuracy and must never be quoted as model performance.
"""

# Colour anchors (days_to_ready → RGB). Arbitrary cartoon colours, not measurements.
_ANCHORS = [(-3.0, (32, 26, 28)), (0.0, (70, 45, 45)), (2.0, (85, 100, 45)), (5.0, (95, 150, 55))]


def _colour(d: float) -> np.ndarray:
    xs = [a[0] for a in _ANCHORS]
    return np.array([np.interp(d, xs, [a[1][c] for a in _ANCHORS]) for c in range(3)])


def render(rng: np.random.Generator, d: float, width: int, height: int) -> np.ndarray:
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float64)
    bg_a = rng.uniform(120, 240, 3)
    bg_b = rng.uniform(120, 240, 3)
    t = (xx / width)[..., None]
    img = bg_a * (1 - t) + bg_b * t + rng.normal(0, 6, (height, width, 3))
    cx = width / 2 + rng.uniform(-0.08, 0.08) * width
    cy = height / 2 + rng.uniform(-0.08, 0.08) * height
    ry = rng.uniform(0.28, 0.36) * height
    rx = ry * rng.uniform(0.65, 0.8)
    angle = rng.uniform(-0.4, 0.4)
    xr = (xx - cx) * np.cos(angle) + (yy - cy) * np.sin(angle)
    yr = -(xx - cx) * np.sin(angle) + (yy - cy) * np.cos(angle)
    r = (xr / rx) ** 2 + (yr / ry) ** 2
    mask = r <= 1
    base = _colour(d) * rng.uniform(0.9, 1.1)
    texture = rng.normal(0, 10, (height, width, 1)) * (0.5 + 0.5 * np.clip(d, -3, 5) / 5)
    shade = (1.15 - 0.35 * r)[..., None]
    fruit = base * shade + texture
    img = np.where(mask[..., None], fruit, img)
    return np.clip(img, 0, 255).astype(np.uint8)


def generate(
    out_dir: str | Path,
    *,
    fruits: int = 48,
    shots: int = 4,
    width: int = 320,
    height: int = 240,
    sessions: int = 4,
    seed: int = 7,
) -> Path:
    out_dir = Path(out_dir)
    (out_dir / "images").mkdir(parents=True, exist_ok=True)
    labels = load_label_config()
    rng = np.random.default_rng(seed)
    t0 = datetime(2026, 1, 5, 9, 0, tzinfo=UTC)
    rows = []
    for f in range(fruits):
        fruit_id = f"synth-fruit-{f:03d}"
        session = f"synth-kitchen-{f % sessions}"
        start = rng.uniform(-2.5, 6.5)
        for day in range(shots):
            d = round(start - day, 2)
            sid = f"synth-{f:03d}-d{day}"
            rel = f"images/{sid}.jpg"
            Image.fromarray(render(rng, d, width, height)).save(out_dir / rel, quality=90)
            rows.append(
                {
                    "sample_id": sid,
                    "image_path": rel,
                    "fruit_id": fruit_id,
                    "session_id": session,
                    "captured_at": (t0 + timedelta(days=day, minutes=f)).isoformat().replace("+00:00", "Z"),
                    "device": "synthetic-renderer",
                    "lighting": "synthetic",
                    "cultivar": "none",
                    "days_to_ready": d,
                    "source": "synthetic",
                    "license": "MIT (generated)",
                    "label": labels.derive(d),
                }
            )
    with (out_dir / "manifest.csv").open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    (out_dir / "DATASET_CARD.md").write_text(
        CARD.format(seed=seed, fruits=fruits, shots=shots, width=width, height=height), encoding="utf-8"
    )
    return out_dir / "manifest.csv"
