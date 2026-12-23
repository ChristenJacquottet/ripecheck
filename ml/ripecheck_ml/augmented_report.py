"""Paired fruit summaries of frozen augmented baselines and original OOF controls."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .augmented import K, collect
from .coverage import match_coverage
from .grouped import development_samples, save, sha
from .manifest import load_manifest
from .mask_diagnostics import CROSSINGS, PAIRS, logit_margin_parts
from .perturb import CONDITIONS, key
from .robustness_report import FruitBootstrap, estimate

METHODS = ("cnn", "color", "foreground-hgb", "hybrid", "color-augmented", "foreground-augmented")
NEW_KEYS = {"color-augmented": "color_augmented", "foreground-augmented": "foreground_augmented"}


def load_oof(pool, root, previous):
    predictions, masks = {}, {}
    for condition in CONDITIONS:
        name = key(condition)
        probs = {m: np.full((len(pool), 4), np.nan) for m in METHODS}
        mask, seen = np.zeros((len(pool), 4)), set()
        for fold in range(1, 6):
            with np.load(previous / f"cv-{fold}/{name}.npz") as old, np.load(root / f"cv-{fold}/{name}.npz") as new:
                indices = old["indices"]
                if seen & set(indices) or not np.array_equal(indices, new["indices"]):
                    raise ValueError("OOF overlap/alignment changed")
                if old["ids"].tolist() != [pool[i].sample_id for i in indices] or not np.array_equal(
                    old["ids"], new["ids"]
                ):
                    raise ValueError("OOF sample IDs changed")
                seen.update(indices)
                for method in METHODS:
                    probs[method][indices] = new[NEW_KEYS[method]] if method in NEW_KEYS else old[method]
                mask[indices] = old["mask"]
        if len(seen) != len(pool) or any(not np.isfinite(p).all() for p in probs.values()):
            raise ValueError("incomplete OOF cohort")
        predictions[name], masks[name] = probs, mask
    return predictions, masks


def family_results(values):
    results = {}
    for family in dict(CONDITIONS):
        if family == "clean":
            continue
        names = [key(c) for c in CONDITIONS if c[0] == family]
        losses = {
            m: values["clean-0"][m]["macro_recall_all_scored"]
            - np.mean([values[n][m]["macro_recall_all_scored"] for n in names], axis=0)
            for m in METHODS
        }
        results[family] = {
            "loss": {m: estimate(loss) for m, loss in losses.items()},
            "descriptive_least_degradation": min(METHODS, key=lambda m: losses[m][0]),
            "paired_loss_differences": {
                m: {other: estimate(losses[m] - losses[other]) for other in METHODS if other != m} for m in METHODS
            },
        }
    return results


def mask_exit_attribution(matrices):
    codes = np.arange(8)
    selected = ((codes & 4) != 0) & ((codes & 3) != 0)
    exits = selected[:, None] & ~selected[None, :]
    bright = selected[:, None] & ((codes[None, :] & 4) == 0)
    return (matrices * bright).sum(axis=(-2, -1)), (matrices * (exits & ~bright)).sum(axis=(-2, -1))


def diagnostics(root, pool, truth, boot, predictions):
    data = collect(root, "evaluation", ("crossings", "state_transitions", "color"))
    crossing = {}
    for p, (a, b) in enumerate(PAIRS):
        bright, other = mask_exit_attribution(data["state_transitions"][:, p])
        crossing[a + "__" + b] = {
            "fractions": {name: estimate(boot.mean(data["crossings"][:, p, i])) for i, name in enumerate(CROSSINGS)},
            "state_matrix_mean": data["state_transitions"][:, p].mean(0).tolist(),
            "foreground_exit_due_to_V95": estimate(boot.mean(bright)),
            "foreground_exit_other_comparisons": estimate(boot.mean(other)),
        }
    examples, maps, densities = {}, None, None
    for path in sorted((root / "evaluation").glob("block-*.npz")):
        with np.load(path) as block:
            maps = block["maps"].copy() if maps is None else maps + block["maps"]
            densities = block["densities"].copy() if densities is None else densities + block["densities"]
            for pair, example in json.loads(str(block["examples_json"])).items():
                examples.setdefault(pair, example)
    np.savez(root / "threshold-map-aggregates.npz", maps=maps / len(pool), densities=densities / len(pool))
    histogram = {}
    precision = json.loads((root / "histogram-precision.json").read_text(encoding="utf-8"))
    if sha(root / "histogram-precision.npz") != precision["output_sha256"]:
        raise ValueError("corrected histogram diagnostic changed")
    with np.load(root / "histogram-precision.npz") as exact:
        if exact["indices"].tolist() != list(range(len(pool))):
            raise ValueError("corrected histogram diagnostic sample order changed")
        for label in ("hue", "saturation", "value"):
            matrices = exact[label]
            histogram[label] = {
                "matrix_mean": matrices.mean(0).tolist(),
                "fraction_changing_bin": estimate(boot.mean(1 - np.trace(matrices, axis1=1, axis2=2))),
            }
    before, after = "exposure-0.5", "exposure-1"
    pred_a, pred_b = predictions[before]["color"].argmax(1), predictions[after]["color"].argmax(1)
    recovered = (pred_a != truth) & (pred_b == truth)
    worsened = (pred_a == truth) & (pred_b != truth)
    names = [key(c) for c in CONDITIONS]
    parts = {}
    maximum_error = 0.0
    for fold in range(1, 6):
        info = json.loads((root / f"cv-{fold}/fit.json").read_text(encoding="utf-8"))
        ix = np.array(info["evaluation_indices"])
        with np.load(root / f"cv-{fold}/old-color-diagnostic.npz") as head:
            a, b = data["color"][ix, names.index(before)], data["color"][ix, names.index(after)]
            pieces = logit_margin_parts(a, b, head["sd"], head["w"], truth[ix], pred_a[ix])
            logits = (b - a) / head["sd"] @ head["w"]
            exact = logits[np.arange(len(ix)), truth[ix]] - logits[np.arange(len(ix)), pred_a[ix]]
            maximum_error = max(maximum_error, float(np.max(np.abs(sum(pieces.values()) - exact))))
            for group, value in pieces.items():
                parts.setdefault(group, np.zeros(len(pool)))[ix] = value
    if maximum_error > 1e-10:
        raise ValueError("colour feature logit decomposition does not reconstruct margin change")
    conditional = {}
    if recovered.any():
        denominator = boot.totals(recovered)
        for name, part in parts.items():
            numerator = boot.totals(part * recovered)
            values = np.divide(numerator, denominator, out=np.full_like(numerator, np.nan), where=denominator > 0)
            conditional[name] = {"value": float(values[0]), "ci95": np.nanpercentile(values[1:], [2.5, 97.5]).tolist()}
    aug_masks = collect(root, "augment", ("mask",))["mask"]
    training = {}
    for i, name in enumerate(("raw_fraction", "effective_fraction", "fallback")):
        entry = estimate(boot.mean(aug_masks[:, :, i].mean(1)))
        entry.update(
            median=float(np.median(aug_masks[:, :, i])), q10_q90=np.percentile(aug_masks[:, :, i], [10, 90]).tolist()
        )
        training[name] = entry
    return {
        "threshold_transitions": crossing,
        "pixel_examples": examples,
        "colour_histogram_transitions": histogram,
        "colour_nonmonotonic": {
            "wrong_to_correct_count": int(recovered.sum()),
            "correct_to_wrong_count": int(worsened.sum()),
            "wrong_to_correct_fraction": estimate(boot.mean(recovered)),
            "correct_to_wrong_fraction": estimate(boot.mean(worsened)),
            "recovered_true_minus_old_wrong_logit_parts": conditional,
            "max_margin_reconstruction_error": maximum_error,
            "scope": "original clean-trained colour LR; no foreground mask or diagnostic-driven tuning",
        },
        "augmentation_mask_distribution": training,
        "augmentation_copies": len(pool) * K,
        "histogram_precision_correction": precision,
    }


def summarize(manifest_path, root, previous):
    root, previous = Path(root), Path(previous)
    manifest = load_manifest(manifest_path, check_files=False)
    pool = development_samples(manifest)
    truth = np.array([manifest.labels.ids.index(s.label) for s in pool])
    boot = FruitBootstrap([s.fruit_id for s in pool], truth)
    predictions, masks = load_oof(pool, root, previous)
    target = int((predictions["clean-0"]["cnn"].max(1) >= 0.6).sum())
    if target != 7911:
        raise ValueError("frozen CNN coverage target changed")
    values, summary, paired = {}, {}, {}
    for condition in CONDITIONS:
        name = key(condition)
        values[name], summary[name], paired[name] = {}, {}, {}
        for method, probability in predictions[name].items():
            pred = probability.argmax(1)
            selected = match_coverage(probability.max(1), [s.sample_id for s in pool], target)
            natural = probability.max(1) >= 0.6 if method == "cnn" else np.ones(len(pool), bool)
            metrics = {
                "macro_recall_all_scored": boot.recall(pred, np.ones(len(pool), bool)),
                "macro_recall_matched": boot.recall(pred, selected),
                "ordinal_mae": boot.mean(np.abs(truth - pred)),
                "coverage": boot.mean(natural),
                "matched_coverage": boot.mean(selected),
            }
            values[name][method] = metrics
            summary[name][method] = {k: estimate(v, values["clean-0"][method][k]) for k, v in metrics.items()}
            paired[name][method] = {k: estimate(v - values[name]["cnn"][k]) for k, v in metrics.items()}
    mask_summary = {}
    for name, mask in masks.items():
        mask_summary[name] = {}
        for i, label in enumerate(("raw_fraction", "effective_fraction", "fallback", "raw_membership_changed")):
            entry = estimate(boot.mean(mask[:, i]), boot.mean(masks["clean-0"][:, i]))
            entry.update(median=float(np.median(mask[:, i])), q10_q90=np.percentile(mask[:, i], [10, 90]).tolist())
            mask_summary[name][label] = entry
    original = json.loads((previous / "summary.json").read_text(encoding="utf-8"))
    if mask_summary != original["mask_statistics"] or any(
        summary[c][m] != original["conditions"][c][m] for c in summary for m in METHODS[:4]
    ):
        raise ValueError("reused control metrics or mask summaries changed")
    provenance = json.loads((root / "provenance.json").read_text(encoding="utf-8"))
    if sha(previous.parent / "ledger.jsonl") != provenance["inputs"]["ledger_sha256"]:
        raise ValueError("test ledger changed")
    result = {
        "cohort_samples": len(pool),
        "cohort_fruits": len(boot.groups),
        "n_boot": 1000,
        "seed": 0,
        "matched_count": target,
        "matched_target_coverage": target / len(pool),
        "K": K,
        "conditions": summary,
        "paired_vs_cnn": paired,
        "families": family_results(values),
        "mask_statistics": mask_summary,
        "diagnostics": diagnostics(root, pool, truth, boot, predictions),
        "fold_fits": {str(f): json.loads((root / f"cv-{f}/fit.json").read_text(encoding="utf-8")) for f in range(1, 6)},
        "provenance": provenance,
        "timing": [json.loads(line) for line in (root / "timing.jsonl").read_text(encoding="utf-8").splitlines()],
        "limitations": (
            "Retrospective original train+val only; finite K and representation/pretraining/optimization "
            "remain confounded; "
            "synthetic is not phone evidence; zero test looks."
        ),
    }
    save(root / "summary.json", result)
    return result


def plots(result, root, prefix):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    prefix = Path(prefix)
    prefix.parent.mkdir(parents=True, exist_ok=True)
    styles = {
        "cnn": ("#2563eb", "-"),
        "color": ("#aa6430", "--"),
        "foreground-hgb": ("#54a383", "--"),
        "hybrid": ("#999999", ":"),
        "color-augmented": ("#e07817", "-"),
        "foreground-augmented": ("#126443", "-"),
    }
    labels = {
        "cnn": "CNN (saved)",
        "color": "Colour LR (clean fit)",
        "foreground-hgb": "HGB (clean fit)",
        "hybrid": "Hybrid (saved)",
        "color-augmented": "Colour LR (K=8 augmented)",
        "foreground-augmented": "HGB (K=8 augmented)",
    }
    for metric, suffix, title in (
        ("macro_recall_all_scored", "recall", "All-scored macro recall"),
        ("macro_recall_matched", "matched", "Coverage-matched macro recall"),
        ("ordinal_mae", "ordinal", "Ordinal MAE (stages)"),
    ):
        fig, axes = plt.subplots(2, 3, figsize=(15, 9), layout="constrained")
        for axis, family in zip(axes.flat, result["families"], strict=True):
            points = [(float(c[1]), str(c[1]), key(c)) for c in CONDITIONS if c[0] == family]
            points += [(100 if family == "jpeg" else 0, "clean", "clean-0")]
            points.sort()
            x, ticks, names = zip(*points, strict=True)
            if family == "mixed":
                ticks = ("clean", "warm WB\n-0.5 EV, JPEG 60")
            for method in METHODS:
                data = [result["conditions"][n][method][metric] for n in names]
                color, line = styles[method]
                axis.plot(x, [r["value"] for r in data], line, marker="o", ms=3, color=color, label=labels[method])
                axis.fill_between(
                    x, [r["ci95"][0] for r in data], [r["ci95"][1] for r in data], color=color, alpha=0.06
                )
            axis.set_xticks(x, ticks, rotation=0 if family == "mixed" else 30)
            axis.set_title(family)
            axis.set_ylabel(title)
            axis.set_xlabel(
                {
                    "wb": "Nominal K shift (negative = warm)",
                    "exposure": "EV",
                    "gaussian": "Sigma (source px)",
                    "motion": "Length (source px)",
                    "jpeg": "JPEG quality; clean = no recompression",
                    "mixed": "Fixed mixed condition",
                }[family]
            )
            axis.grid(alpha=0.2)
        handles, legend = axes.flat[0].get_legend_handles_labels()
        fig.legend(handles, legend, loc="outside lower center", ncol=3, fontsize=9)
        fig.suptitle("Augmentation-matched baselines • original train+val OOF • synthetic, not phone evidence")
        fig.savefig(str(prefix) + f"-{suffix}.png", dpi=150)
        plt.close(fig)
    with np.load(Path(root) / "threshold-map-aggregates.npz") as data:
        maps, densities = data["maps"], data["densities"]
    fig, axes = plt.subplots(4, 8, figsize=(20, 10), layout="constrained", sharex=True, sharey=True)
    for row, (a, b) in enumerate(PAIRS):
        for col, name in enumerate(CROSSINGS):
            image = axes[row, col].imshow(maps[row, col], vmin=0, vmax=1, cmap="magma", origin="upper")
            if row == 0:
                axes[row, col].set_title(name, fontsize=10)
            if col == 0:
                axes[row, col].set_ylabel(a + " → " + b, fontsize=9)
            axes[row, col].set_xticks([0, 64, 127])
            axes[row, col].set_yticks([0, 64, 127])
    fig.colorbar(image, ax=axes, label="Fraction of photos crossing at this canonical crop pixel", shrink=0.7)
    fig.suptitle("Fixed-mask transitions at 128 px • aggregate aligned-crop maps, no source photographs")
    fig.savefig(str(prefix) + "-thresholds.png", dpi=150)
    plt.close(fig)
    fig, axes = plt.subplots(1, 5, figsize=(16, 4), layout="constrained", sharex=True, sharey=True)
    conditions = list(dict.fromkeys(n for pair in PAIRS for n in pair))
    for axis, name, data in zip(axes, conditions, densities, strict=True):
        image = axis.imshow(
            np.log10(1 + data),
            extent=(0, 1, 0, 1),
            origin="lower",
            vmin=0,
            vmax=np.log10(1 + densities.max()),
            cmap="viridis",
            aspect="auto",
        )
        axis.axvline(0.95, color="white", ls="--")
        axis.axvline(0.70, color="white", ls=":")
        axis.axhline(0.08, color="white", ls="--")
        axis.set_title(name)
        axis.set_xlabel("Value V")
    axes[0].set_ylabel("Saturation S")
    fig.colorbar(image, ax=axes, label="log10(1 + mean pixels/photo/bin)", shrink=0.7)
    fig.suptitle("V/S density: foreground requires V<.95 AND (S>.08 OR V<.70)")
    fig.savefig(str(prefix) + "-vs-density.png", dpi=150)
    plt.close(fig)
    fig, axes = plt.subplots(1, 3, figsize=(12, 4), layout="constrained")
    for axis, name in zip(axes, ("hue", "saturation", "value"), strict=True):
        matrix = np.array(result["diagnostics"]["colour_histogram_transitions"][name]["matrix_mean"])
        image = axis.imshow(matrix, origin="lower", cmap="magma", vmin=0, vmax=1)
        axis.set_title(name)
        axis.set_xlabel("Bin at +1 EV")
        axis.set_ylabel("Bin at +0.5 EV")
    fig.colorbar(image, ax=axes, label="Fraction of canonical 64-px crop pixels", shrink=0.7)
    fig.suptitle("Colour LR has no foreground mask • histogram-bin transitions")
    fig.savefig(str(prefix) + "-colour-bins.png", dpi=150)
    plt.close(fig)
    parts = result["diagnostics"]["colour_nonmonotonic"]["recovered_true_minus_old_wrong_logit_parts"]
    if parts:
        fig, axis = plt.subplots(figsize=(10, 4), layout="constrained")
        point = [r["value"] for r in parts.values()]
        axis.bar(list(parts), point, color="#aa6430", alpha=0.8)
        for i, r in enumerate(parts.values()):
            axis.plot([i, i], r["ci95"], color="black")
        axis.axhline(0, color="black", lw=0.8)
        axis.set_ylabel("Change in true-minus-old-wrong logit")
        axis.set_title("Original colour LR: photos recovered from +0.5 to +1 EV • fruit CI95")
        fig.savefig(str(prefix) + "-colour-logits.png", dpi=150)
        plt.close(fig)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--run-dir", default="runs/augmented-baselines-v1")
    parser.add_argument("--previous", default="runs/robustness-v1")
    parser.add_argument("--plot-prefix", default="runs/augmented-baselines-v1/degradation")
    args = parser.parse_args()
    result = summarize(args.manifest, args.run_dir, args.previous)
    plots(result, args.run_dir, args.plot_prefix)


if __name__ == "__main__":
    main()
