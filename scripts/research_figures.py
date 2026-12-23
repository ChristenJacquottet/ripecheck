"""Draw the headline figure for docs/RESEARCH.md from committed report JSON.

    cd ml && uv run python ../scripts/research_figures.py

Reads committed aggregate robustness/augmented-baseline JSON; never photos or models.
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/reports/2026-11-04-robustness-v1.json"
AUGMENTED_SOURCE = ROOT / "docs/reports/2026-11-04-augmented-baselines-v1.json"
OUT = ROOT / "docs/research/headline-lighting.png"

# Rows top to bottom; labels are what a non-specialist reader needs.
METHODS = [
    ("cnn", "Neural network (CNN)\ntrained with lighting/blur/JPEG augmentation"),
    ("foreground-hgb", "Colour + texture features\n(gradient-boosted trees)"),
    ("color", "Colour histogram\n(logistic regression)"),
    ("hybrid", "CNN embedding + features\n(hybrid)"),
]
SURFACE, INK, INK_2, MUTED, GRID = "#fcfcfb", "#0b0b0b", "#52514e", "#8a8984", "#e6e5e0"
CLEAN, STORE = "#2a78d6", "#eb6834"  # categorical slots 1 and 2 of the reference palette
CHANCE = 0.25  # four balanced stages: always guessing one stage


def main() -> None:
    source = AUGMENTED_SOURCE if AUGMENTED_SOURCE.exists() else SOURCE
    data = json.loads(source.read_text(encoding="utf-8"))["conditions"]
    clean, store = data["clean-0"], data["mixed-1"]
    methods = METHODS
    if source == AUGMENTED_SOURCE:
        methods = [
            METHODS[0],
            ("foreground-augmented", "Colour + texture (HGB)\nK=8 augmentation per photo"),
            ("foreground-hgb", "Colour + texture (HGB)\nclean training photos"),
            ("color-augmented", "Colour histogram (LR)\nK=8 augmentation per photo"),
            ("color", "Colour histogram (LR)\nclean training photos"),
            METHODS[3],
        ]

    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10})
    fig, ax = plt.subplots(figsize=(9.2, 6.5 if len(methods) > 4 else 4.6), dpi=200)
    fig.patch.set_facecolor(SURFACE)
    ax.set_facecolor(SURFACE)

    for row, (key, _) in enumerate(methods):
        y = len(methods) - 1 - row
        c = clean[key]["macro_recall_all_scored"]
        s = store[key]["macro_recall_all_scored"]
        ax.plot([s["value"], c["value"]], [y, y], color=GRID, lw=2, zorder=1, solid_capstyle="round")
        for point, colour, marker in ((c, CLEAN, "o"), (s, STORE, "D")):
            lo, hi = point["ci95"]
            ax.plot([lo, hi], [y, y], color=colour, lw=3, zorder=2, solid_capstyle="butt")
            ax.scatter(point["value"], y, s=70, color=colour, marker=marker, zorder=3, edgecolor=SURFACE, linewidth=1)
        ax.annotate(
            f"{c['value']:.2f}",
            (c["value"], y),
            xytext=(0, 9),
            textcoords="offset points",
            color=INK_2,
            fontsize=9,
            ha="center",
        )
        ax.annotate(
            f"{s['value']:.2f}",
            (s["value"], y),
            xytext=(0, -17),
            textcoords="offset points",
            color=INK_2,
            fontsize=9,
            ha="center",
        )

    ax.axvline(CHANCE, color=MUTED, lw=1, ls=(0, (4, 3)), zorder=0)
    ax.text(CHANCE + 0.006, len(methods) - 0.45, "constant class\n(0.25)", color=MUTED, fontsize=8.5, va="top")

    ax.set_yticks(range(len(methods)), [label for _, label in reversed(methods)], color=INK, fontsize=9)
    ax.set_xlim(0.2, 0.85)
    ax.set_ylim(-0.6, len(methods) - 0.4)
    ax.set_xlabel("Ripeness-stage macro recall (higher is better; bars = 95% CI over fruit)", color=INK_2)
    ax.tick_params(axis="x", colors=INK_2)
    ax.tick_params(axis="y", length=0)
    ax.grid(axis="x", color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(GRID)

    handles = [
        plt.Line2D([], [], color=CLEAN, marker="o", lw=0, markersize=8, label="Studio photos as captured"),
        plt.Line2D(
            [],
            [],
            color=STORE,
            marker="D",
            lw=0,
            markersize=7,
            label="Simulated store lighting (warm cast, −0.5 EV, JPEG 60)",
        ),
    ]
    ax.legend(
        handles=handles,
        loc="lower center",
        bbox_to_anchor=(0.42, 1.0),
        ncol=2,
        frameon=False,
        fontsize=9,
        labelcolor=INK,
    )
    fig.text(
        0.01,
        0.015,
        "Out-of-fold development predictions, 9,518 studio photos of 277 Hass avocados (Mendeley, CC BY 4.0). "
        "Synthetic perturbations, not phone evidence.",
        color=MUTED,
        fontsize=7.5,
    )
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT, facecolor=SURFACE)
    print(f"wrote {OUT.relative_to(ROOT)} from {source.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
