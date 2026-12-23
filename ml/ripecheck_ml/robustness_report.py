"""Fruit-paired summaries and scientific plots of saved development robustness predictions."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .coverage import match_coverage
from .grouped import development_samples, save
from .manifest import load_manifest
from .perturb import CONDITIONS, key
from .robustness import METHODS


class FruitBootstrap:
    def __init__(self, fruits, truth, *, n_boot=1000):
        self.groups, self.index = np.unique(fruits, return_inverse=True)
        self.truth = np.asarray(truth)
        rng = np.random.default_rng(0)
        picks = rng.integers(len(self.groups), size=(n_boot, len(self.groups)))
        self.weights = np.vstack(
            [np.ones(len(self.groups)), [np.bincount(row, minlength=len(self.groups)) for row in picks]]
        )

    def totals(self, values):
        grouped = np.bincount(self.index, weights=values, minlength=len(self.groups))
        return self.weights @ grouped

    def mean(self, values):
        return self.totals(values) / self.totals(np.ones(len(values)))

    def recall(self, pred, mask):
        numer, denom = [], []
        for c in range(4):
            selected = (self.truth == c) & mask
            numer.append(self.totals(selected & (pred == self.truth)))
            denom.append(self.totals(selected))
        numer, denom = np.asarray(numer), np.asarray(denom)
        return np.nanmean(np.divide(numer, denom, out=np.full_like(numer, np.nan), where=denom > 0), axis=0)


def estimate(values, clean=None):
    result = {"value": float(values[0]), "ci95": np.percentile(values[1:], [2.5, 97.5]).tolist()}
    if clean is not None:
        delta = values - clean
        result.update(delta_vs_clean=float(delta[0]), delta_ci95=np.percentile(delta[1:], [2.5, 97.5]).tolist())
    return result


def summarize(manifest_path, run_dir):
    root = Path(run_dir)
    manifest = load_manifest(manifest_path, check_files=False)
    pool = development_samples(manifest)
    ids = [s.sample_id for s in pool]
    truth = np.array([manifest.labels.ids.index(s.label) for s in pool])
    boot = FruitBootstrap([s.fruit_id for s in pool], truth)
    predictions, mask_stats = {}, {}
    for condition in CONDITIONS:
        name = key(condition)
        probabilities = {m: np.full((len(pool), 4), np.nan) for m in METHODS}
        stats, seen = np.zeros((len(pool), 4)), set()
        for fold in range(1, 6):
            with np.load(root / f"cv-{fold}/{name}.npz") as cached:
                ix = cached["indices"]
                if seen & set(ix) or cached["ids"].tolist() != [ids[i] for i in ix]:
                    raise ValueError("OOF sample order/coverage mismatch")
                seen.update(ix)
                for method in METHODS:
                    probabilities[method][ix] = cached[method]
                stats[ix] = cached["mask"]
        if len(seen) != len(pool) or any(not np.isfinite(p).all() for p in probabilities.values()):
            raise ValueError("incomplete OOF predictions")
        predictions[name], mask_stats[name] = probabilities, stats
    target = int((predictions["clean-0"]["cnn"].max(1) >= 0.6).sum())
    values, summary, masks_summary = {}, {}, {}
    for condition in CONDITIONS:
        name = key(condition)
        values[name], summary[name] = {}, {}
        for method, probs in predictions[name].items():
            pred = probs.argmax(1)
            selected = match_coverage(probs.max(1), ids, target)
            natural = probs.max(1) >= 0.6 if method == "cnn" else np.ones(len(pool), bool)
            measurements = {
                "macro_recall_all_scored": boot.recall(pred, np.ones(len(pool), bool)),
                "macro_recall_matched": boot.recall(pred, selected),
                "ordinal_mae": boot.mean(np.abs(truth - pred)),
                "coverage": boot.mean(natural),
                "matched_coverage": boot.mean(selected),
            }
            values[name][method] = measurements
            summary[name][method] = {
                metric: estimate(v, values["clean-0"][method][metric]) for metric, v in measurements.items()
            }
        stats = mask_stats[name]
        masks_summary[name] = {}
        for i, label in enumerate(("raw_fraction", "effective_fraction", "fallback", "raw_membership_changed")):
            entry = estimate(boot.mean(stats[:, i]), boot.mean(mask_stats["clean-0"][:, i]))
            entry.update(median=float(np.median(stats[:, i])), q10_q90=np.percentile(stats[:, i], [10, 90]).tolist())
            masks_summary[name][label] = entry
    family_results = {}
    for family in dict(CONDITIONS):
        if family == "clean":
            continue
        names = [key(c) for c in CONDITIONS if c[0] == family]
        losses = {
            method: values["clean-0"][method]["macro_recall_all_scored"]
            - np.mean([values[n][method]["macro_recall_all_scored"] for n in names], axis=0)
            for method in METHODS
        }
        winner = min(METHODS, key=lambda method: losses[method][0])
        comparisons = {a: {b: estimate(losses[a] - losses[b]) for b in METHODS if a != b} for a in METHODS}
        better_clean = max(values["clean-0"][m]["macro_recall_all_scored"][0] for m in ("cnn", "foreground-hgb"))
        eligible = values["clean-0"]["hybrid"]["macro_recall_all_scored"][0] >= better_clean - 0.01
        promising = eligible and all(
            comparisons["hybrid"][m]["value"] <= -0.02 and comparisons["hybrid"][m]["ci95"][1] < 0
            for m in ("cnn", "foreground-hgb")
        )
        family_results[family] = {
            "loss": {m: estimate(v) for m, v in losses.items()},
            "descriptive_least_degradation": winner,
            "paired_loss_differences": comparisons,
            "hybrid_promising_by_frozen_rule": bool(promising),
        }
    result = {
        "cohort_samples": len(pool),
        "cohort_fruits": len(boot.groups),
        "matched_count": target,
        "matched_target_coverage": target / len(pool),
        "n_boot": 1000,
        "seed": 0,
        "conditions": summary,
        "mask_statistics": masks_summary,
        "families": family_results,
        "provenance": json.loads((root / "provenance.json").read_text(encoding="utf-8")),
        "gpu_accounting": json.loads((root / "gpu-accounting.json").read_text(encoding="utf-8")),
        "fold_fits": {str(f): json.loads((root / f"cv-{f}/fit.json").read_text(encoding="utf-8")) for f in range(1, 6)},
        "limitations": "Retrospective train+val OOF; synthetic perturbations are not phone evidence; no test look.",
    }
    save(root / "summary.json", result)
    return result


def plots(result, output):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    families = ("wb", "exposure", "gaussian", "motion", "jpeg", "mixed")
    colors = dict(zip(METHODS, ("#2563eb", "#9a5b1d", "#15945e", "#9b45b4"), strict=True))
    for metric, filename in (
        ("macro_recall_all_scored", "recall"),
        ("macro_recall_matched", "matched"),
        ("ordinal_mae", "ordinal"),
    ):
        fig, axes = plt.subplots(2, 3, figsize=(15, 8), layout="constrained")
        for axis, family in zip(axes.flat, families, strict=True):
            levels = sorted([c for c in CONDITIONS if c[0] == family], key=lambda c: c[1])
            points = [
                (float(c[1]), "warm WB\n-0.5 EV, JPEG 60" if family == "mixed" else str(c[1]), key(c)) for c in levels
            ]
            clean_x = 100 if family == "jpeg" else 0
            points = sorted([*points, (clean_x, "clean", "clean-0")])
            x, labels, names = zip(*points, strict=True)
            for method in METHODS:
                records = [result["conditions"][n][method][metric] for n in names]
                axis.plot(x, [r["value"] for r in records], "o-", label=method, color=colors[method], ms=3)
                axis.fill_between(
                    x,
                    [r["ci95"][0] for r in records],
                    [r["ci95"][1] for r in records],
                    color=colors[method],
                    alpha=0.10,
                )
            axis.set_xticks(x, labels, rotation=0 if family == "mixed" else 30)
            axis.set_title(
                {
                    "wb": "White balance",
                    "exposure": "Exposure",
                    "gaussian": "Gaussian blur",
                    "motion": "Motion blur",
                    "jpeg": "JPEG",
                    "mixed": "Mixed",
                }[family]
            )
            axis.set_xlabel(
                {
                    "wb": "nominal shift (K; negative = warm)",
                    "exposure": "EV",
                    "gaussian": "sigma (source pixels)",
                    "motion": "length (source pixels)",
                    "jpeg": "JPEG quality (clean = no recompression)",
                    "mixed": "fixed mixed condition",
                }[family]
            )
            axis.set_ylabel(
                {
                    "macro_recall_all_scored": "All-scored macro recall",
                    "macro_recall_matched": "Coverage-matched macro recall",
                    "ordinal_mae": "Ordinal MAE (stages)",
                }[metric]
            )
            axis.grid(alpha=0.2)
        handles, labels = axes.flat[0].get_legend_handles_labels()
        fig.legend(handles, labels, loc="outside lower center", ncol=4, fontsize=9)
        fig.suptitle("Original train+val, fruit-grouped OOF • synthetic perturbations, not phone evidence")
        fig.savefig(str(output) + f"-{filename}.png", dpi=150)
        plt.close(fig)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--manifest", required=True)
    p.add_argument("--run-dir", default="runs/robustness-v1")
    p.add_argument("--plot-prefix", default="runs/robustness-v1/degradation")
    a = p.parse_args()
    result = summarize(a.manifest, a.run_dir)
    plots(result, a.plot_prefix)


if __name__ == "__main__":
    main()
