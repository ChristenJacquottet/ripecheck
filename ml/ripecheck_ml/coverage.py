"""Post-hoc coverage diagnostics from saved predictions; no inference or test look."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np

from .evaluate import RESULT_STATUSES, _strict_metrics, load_predictions
from .manifest import load_manifest


def match_coverage(confidence, sample_ids, count):
    """Retain exactly count rows, descending confidence; break ties by sample ID."""
    confidence = np.asarray(confidence, dtype=float)
    if (
        confidence.shape != (len(sample_ids),)
        or not np.isfinite(confidence).all()
        or len(set(sample_ids)) != len(sample_ids)
        or not 0 <= count <= len(sample_ids)
    ):
        raise ValueError("invalid confidence, sample IDs or coverage count")
    order = np.lexsort((np.asarray(sample_ids), -confidence))
    covered = np.zeros(len(confidence), dtype=bool)
    covered[order[:count]] = True
    return covered


def paired_recall(fruits, truth, pred_a, mask_a, pred_b, mask_b, k, *, n_boot=1000, seed=0):
    """Selective recall on each method's mask, paired by resampling the full fruit cohort.

    Masks stay fixed in resamples: this is conditional on the saved predictions and
    empirical selection, not an assessment of a deployable abstention threshold.
    """
    fruits, truth = np.asarray(fruits), np.asarray(truth)
    pred_a, pred_b = np.asarray(pred_a), np.asarray(pred_b)
    mask_a, mask_b = np.asarray(mask_a, dtype=bool), np.asarray(mask_b, dtype=bool)
    if not len(truth) or any(x.shape != truth.shape for x in (fruits, pred_a, pred_b, mask_a, mask_b)):
        raise ValueError("nonempty, aligned one-dimensional arrays required")
    if truth.ndim != 1 or n_boot < 1:
        raise ValueError("one-dimensional arrays and positive bootstrap count required")

    def scores(ix):
        values = []
        for pred, covered in ((pred_a, mask_a), (pred_b, mask_b)):
            selected = ix[covered[ix]]
            values.append(_strict_metrics(truth[selected], pred[selected], np.ones(len(selected), bool), k)[1])
        return np.asarray([*values, values[0] - values[1]])

    observed = scores(np.arange(len(truth)))
    groups = [np.flatnonzero(fruits == fruit) for fruit in np.unique(fruits)]
    rng = np.random.default_rng(seed)
    draws = np.array(
        [
            scores(np.concatenate([groups[i] for i in rng.integers(len(groups), size=len(groups))]))
            for _ in range(n_boot)
        ]
    )
    draws = draws[np.isfinite(draws).all(1)]
    if not np.isfinite(observed).all() or not len(draws):
        raise ValueError("empty covered cohort in comparison")
    intervals = np.percentile(draws, [2.5, 97.5], axis=0).T.tolist()
    return {
        "cnn_macro_recall": float(observed[0]),
        "cnn_macro_recall_ci95": intervals[0],
        "baseline_macro_recall": float(observed[1]),
        "baseline_macro_recall_ci95": intervals[1],
        "delta_cnn_minus_baseline": float(observed[2]),
        "delta_ci95": intervals[2],
        "p_one_sided_cnn_not_better": float((1 + (draws[:, 2] <= 0).sum()) / (1 + len(draws))),
        "n_boot": len(draws),
        "seed": seed,
        "cnn_covered": int(mask_a.sum()),
        "baseline_covered": int(mask_b.sum()),
        "common_covered": int((mask_a & mask_b).sum()),
    }


def prediction_arrays(records, samples, classes):
    if set(records) != {s.sample_id for s in samples}:
        raise ValueError("saved prediction IDs must exactly match the cohort")
    pred, conf, covered = [], [], []
    for s in samples:
        r = records[s.sample_id]
        if not isinstance(r["probabilities"], dict) or set(r["probabilities"]) != set(classes):
            raise ValueError("every row needs complete class probabilities")
        p = np.array([r["probabilities"][c] for c in classes], dtype=float)
        if not np.isfinite(p).all() or (p < 0).any() or not np.isclose(p.sum(), 1, atol=1e-6):
            raise ValueError("invalid probabilities")
        if r["top_class"] not in classes or p[classes.index(r["top_class"])] != p.max():
            raise ValueError("saved top class disagrees with argmax")
        pred.append(classes.index(r["top_class"]))
        conf.append(p.max())
        covered.append(r["status"] in RESULT_STATUSES)
    return np.array(pred), np.array(conf), np.array(covered, dtype=bool)


def saved_diagnostics(run_dir):
    root = Path(run_dir)
    frozen = json.loads((root / "freeze.json").read_text(encoding="utf-8"))
    manifest = load_manifest(frozen["manifest"], check_files=False)
    if manifest.sha256() != frozen["manifest_sha256"]:
        raise ValueError("frozen manifest changed")
    samples, classes = manifest.by_split("test"), manifest.labels.ids
    paths = {
        "cnn": root / "predictions.python.jsonl",
        "baseline": root / "predictions.baseline-foreground-hgb.jsonl",
    }
    hashes = {name: hashlib.sha256(p.read_bytes()).hexdigest() for name, p in paths.items()}
    stamp = json.loads((root / "test-predictions.json").read_text(encoding="utf-8"))
    reservation = json.loads((root / "test-look.json").read_text(encoding="utf-8"))
    if (
        hashes["cnn"] != stamp["python_sha256"]
        or hashes["baseline"] != stamp["baselines"]["baseline-foreground-hgb"]["sha256"]
        or reservation["look"] != 2
        or reservation["test_key"] != manifest.sha256() + ":test"
        or reservation["freeze_sha256"] != hashlib.sha256((root / "freeze.json").read_bytes()).hexdigest()
    ):
        raise ValueError("saved look-2 provenance changed")
    cnn, _, cnn_mask = prediction_arrays(load_predictions(paths["cnn"]), samples, classes)
    baseline, confidence, _ = prediction_arrays(load_predictions(paths["baseline"]), samples, classes)
    matched = match_coverage(confidence, [s.sample_id for s in samples], int(cnn_mask.sum()))
    truth = np.array([classes.index(s.label) for s in samples])
    fruits = np.array([s.fruit_id for s in samples])
    full = np.ones(len(samples), dtype=bool)
    common = cnn_mask & matched
    args = (fruits, truth)
    return {
        "scope": "post-hoc diagnostics of saved look-2 predictions; no inference, fitting or new test look",
        "selection": "baseline-foreground-hgb remains development-selected; gate and frozen results unchanged",
        "manifest_sha256": manifest.sha256(),
        "prediction_sha256": hashes,
        "freeze_sha256": reservation["freeze_sha256"],
        "n": len(samples),
        "fruits": len(set(fruits)),
        "coverage": float(cnn_mask.mean()),
        "all_scored_argmax": paired_recall(*args, cnn, full, baseline, full, len(classes)),
        "matched_coverage_selective": paired_recall(*args, cnn, cnn_mask, baseline, matched, len(classes)),
        "common_covered_selective": paired_recall(*args, cnn, common, baseline, common, len(classes)),
        "matched_baseline_min_confidence": float(confidence[matched].min()),
        "matching_rule": "exact CNN covered count, baseline max probability descending, sample-ID tie break; no labels",
        "limitations": [
            "Requested after test inspection; exploratory intervals, not new confirmatory significance evidence.",
            "Baselines fit all train+val; CNN fit train only. Equal coverage leaves this extra-data advantage.",
            "Selective comparison uses each method's own covered set; common-covered uses the same rows.",
            "Paired fruit bootstrap of the full cohort, 1000 draws, seed 0; masks fixed in resamples.",
            "Empirical test-coverage matching is diagnostic, not a threshold chosen for deployment or the gate.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    result = saved_diagnostics(args.run_dir)
    Path(args.out).write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
