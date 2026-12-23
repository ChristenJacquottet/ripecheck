"""Development-only grouped comparisons, then one separately authorized test look.

No original test image is decoded by the development or regression phases. Models
are refitted inside each outer fold; the original fine-tuned CNN is never reused
for CV. The final test comparison keeps that original selected CNN frozen.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import numpy as np
from sklearn.model_selection import GroupShuffleSplit, StratifiedGroupKFold

from . import baselines, foreground
from .calibrate import fit_temperature
from .evaluate import _bootstrap, _clean, _strict_metrics, ordinal_metrics
from .manifest import Manifest, load_manifest, write_manifest

SEED = 1234
RESERVE_SECONDS = 540.0


def validate_budget(prior_gpu_seconds, max_gpu_hours):
    from .doctor import load_approvals

    owner_limit = float(load_approvals()["max_gpu_hours_per_run"])
    if not np.isfinite(prior_gpu_seconds) or not 0 <= prior_gpu_seconds < owner_limit * 3600:
        raise ValueError("invalid prior GPU accounting")
    if not np.isfinite(max_gpu_hours) or not 0 < max_gpu_hours <= owner_limit:
        raise ValueError("GPU budget exceeds the configured owner limit")


def save(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(_clean(value), indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def development_samples(manifest):
    pool = [s for s in manifest.samples if s.split in ("train", "val")]
    excluded = {s.fruit_id for s in manifest.by_split("test")}
    if excluded & {s.fruit_id for s in pool}:
        raise ValueError("original test fruit overlaps development pool")
    return pool


def grouped_folds(samples, ids, folds=5):
    y = np.array([ids.index(s.label) for s in samples])
    groups = np.array([s.fruit_id for s in samples])
    return list(StratifiedGroupKFold(folds, shuffle=True, random_state=SEED).split(y, y, groups))


def storage_folds(samples):
    out = {}
    for storage in ("T10", "T20", "Tam"):
        held = {s.fruit_id for s in samples if s.session_id == storage}
        fit = np.array([i for i, s in enumerate(samples) if s.fruit_id not in held], dtype=int)
        ev = np.array([i for i, s in enumerate(samples) if s.fruit_id in held], dtype=int)
        out[storage] = (fit, ev) if len(fit) and len(ev) else None
    return out


def metrics(samples, probs, ids, *, threshold=0.0, n_boot=1000):
    truth = np.array([ids.index(s.label) for s in samples])
    pred = probs.argmax(1)
    covered = probs.max(1) >= threshold
    fruits = np.array([s.fruit_id for s in samples])
    acc, recall = _strict_metrics(truth, pred, covered, len(ids))
    out = {
        "n": len(samples),
        "fruits": len(set(fruits)),
        "coverage": float(covered.mean()),
        "accuracy_strict": acc,
        "macro_recall_strict": recall,
        **ordinal_metrics(truth, pred),
    }
    for name, fn in {
        "macro_recall_strict": lambda ix: _strict_metrics(truth[ix], pred[ix], covered[ix], len(ids))[1],
        "accuracy_strict": lambda ix: _strict_metrics(truth[ix], pred[ix], covered[ix], len(ids))[0],
        "ordinal_mae": lambda ix: ordinal_metrics(truth[ix], pred[ix])["ordinal_mae"],
        "within_one_stage_accuracy": lambda ix: ordinal_metrics(truth[ix], pred[ix])["within_one_stage_accuracy"],
    }.items():
        out[name + "_ci95"] = _bootstrap(fruits, fn, n_boot)
    out["ordinal_scope"] = "all scored argmax, including uncertain; strict metrics count uncertain as wrong"
    return out


def fit_color(x, y, train, val, k):
    mu, sd = x[train].mean(0), x[train].std(0) + 1e-6
    z = (x - mu) / sd
    candidates = []
    for l2 in (1e-4, 1e-3, 1e-2, 1e-1):
        w, b = baselines.fit_logreg(z[train], y[train], k, l2)
        score = baselines._macro_f1(y[val], (z[val] @ w + b).argmax(1), k)
        candidates.append((score, -l2, w, b))
    score, negative_l2, w, b = max(candidates, key=lambda c: (c[0], c[1]))
    return baselines._softmax(z @ w + b), {"l2": -negative_l2, "inner_val_macro_f1": score}


def infer_checkpoint(manifest, samples, run_dir, config):
    import torch

    from .preprocess import PreprocessSpec
    from .train import IMAGENET_MEAN, IMAGENET_STD, ManifestDataset, build_model, evaluate_logits

    checkpoint = torch.load(Path(run_dir) / "last.pt", map_location="cpu", weights_only=False)
    assert checkpoint["epoch"] == config.fixed_epochs
    model = build_model(len(manifest.labels.ids), False, config.backbone)
    model.load_state_dict(checkpoint["model"])
    model = model.to("cuda", memory_format=torch.channels_last).eval()
    spec = PreprocessSpec(config.input_size, config.input_size, IMAGENET_MEAN, IMAGENET_STD)
    ds = ManifestDataset(manifest, samples, spec, config, train=False, cache=None)
    loader = torch.utils.data.DataLoader(ds, batch_size=48, num_workers=2, pin_memory=True)
    logits, _ = evaluate_logits(model, loader, "cuda", True)
    del model, loader
    torch.cuda.empty_cache()
    return logits


def develop(manifest_path, selected_run, out, *, prior_gpu_seconds, max_gpu_hours=12):
    from .train import TrainConfig, train

    validate_budget(prior_gpu_seconds, max_gpu_hours)
    m = load_manifest(manifest_path, check_files=False)
    pool, ids = development_samples(m), m.labels.ids
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    x = baselines.features(m, pool, out / "color.trainval.npz")
    fg, names = foreground.features(m, pool, out / "foreground.trainval.npz")
    y = np.array([ids.index(s.label) for s in pool])
    cfg = json.loads((Path(selected_run) / "config.json").read_text(encoding="utf-8"))
    fixed_epoch = json.loads((Path(selected_run) / "metrics.json").read_text(encoding="utf-8"))["best_epoch"]
    outer = [(f"cv-{i + 1}", tr, ev) for i, (tr, ev) in enumerate(grouped_folds(pool, ids))]
    unavailable = {}
    for storage, fold in storage_folds(pool).items():
        if fold:
            outer.append(("storage-" + storage, *fold))
        else:
            unavailable[storage] = (
                "No train+val samples (or no complementary training group); original test remains excluded."
            )
    scores, oof, gpu_seconds = (
        {},
        {name: np.zeros((len(pool), len(ids))) for name in (*baselines.SIMPLE_BASELINES, "cnn")},
        0.0,
    )
    for name, outer_train, outer_eval in outer:
        dest = out / name
        stamp = dest / "result.json"
        if stamp.exists():
            result = json.loads(stamp.read_text(encoding="utf-8"))
            with np.load(dest / "predictions.npz") as cached:
                predictions = {key: cached[key] for key in oof}
        else:
            print(f"[grouped] {name}: fit={len(outer_train)}, evaluate={len(outer_eval)}", flush=True)
            groups = np.array([pool[i].fruit_id for i in outer_train])
            fit, inner = next(
                GroupShuffleSplit(n_splits=1, test_size=0.15, random_state=SEED).split(outer_train, groups=groups)
            )
            fit, inner = outer_train[fit], outer_train[inner]
            a, b, c = [{pool[i].fruit_id for i in ix} for ix in (fit, inner, outer_eval)]
            assert not (a & b or a & c or b & c)
            color, color_info = fit_color(x, y, fit, inner, len(ids))
            hgb = foreground.fit_hgb(fg[fit], y[fit])
            predictions = {
                "baseline-color": color[outer_eval],
                "baseline-foreground-hgb": foreground.probabilities(hgb, fg[outer_eval], len(ids)),
            }
            fold_path = m.root / f"manifest.strong-baseline.{name}.csv"
            fold_samples = [replace(pool[i], split=split) for split, ix in (("train", fit), ("val", inner)) for i in ix]
            write_manifest(Manifest(m.root, m.path, fold_samples, m.labels), fold_path)
            remaining = max_gpu_hours * 3600 - RESERVE_SECONDS - prior_gpu_seconds - gpu_seconds
            if remaining < 900:
                raise RuntimeError("Insufficient remaining task GPU budget for another fixed fold")
            params = {
                **cfg,
                "manifest": str(fold_path),
                "out_dir": str(dest / "cnn"),
                "fixed_epochs": fixed_epoch,
                "resume": False,
                "max_minutes": remaining / 60,
            }
            config = TrainConfig.from_dict(params)
            start = time.monotonic()
            train(config)
            inner_logits = infer_checkpoint(m, [pool[i] for i in inner], dest / "cnn", config)
            temperature = fit_temperature(inner_logits, y[inner])
            logits = infer_checkpoint(m, [pool[i] for i in outer_eval], dest / "cnn", config)
            predictions["cnn"] = baselines._softmax(logits / temperature)
            elapsed = time.monotonic() - start
            result = {
                "name": name,
                "gpu_job_elapsed_seconds": elapsed,
                "fit_fruits": sorted(a),
                "calibration_fruits": sorted(b),
                "evaluation_fruits": sorted(c),
                "original_test_fruit_overlap": 0,
                "color": color_info,
                "temperature": temperature,
                "fixed_epoch": fixed_epoch,
                "scheduler_epochs": cfg["epochs"],
                "metrics": {
                    key: metrics([pool[i] for i in outer_eval], p, ids, threshold=0.6 if key == "cnn" else 0)
                    for key, p in predictions.items()
                },
            }
            np.savez(
                dest / "predictions.npz",
                **predictions,
                indices=outer_eval,
                ids=np.array([pool[i].sample_id for i in outer_eval]),
            )
            save(stamp, result)
        gpu_seconds += result["gpu_job_elapsed_seconds"]
        scores[name] = result
        if name.startswith("cv-"):
            for key in oof:
                oof[key][outer_eval] = predictions[key]
        print(
            json.dumps({"completed": name, "cumulative_new_gpu_seconds": gpu_seconds, "metrics": result["metrics"]}),
            flush=True,
        )
    pooled = {key: metrics(pool, p, ids, threshold=0.6 if key == "cnn" else 0) for key, p in oof.items()}
    selection = baselines.select_baseline(
        {key: pooled[key]["macro_recall_strict"] for key in baselines.SIMPLE_BASELINES},
        m.sha256(),
        protocol=(
            "5-fold fruit-grouped pooled out-of-fold strict macro recall on original train+val; "
            "fixed recipes; storage holdouts diagnostic only"
        ),
    )
    save(out / "selection.json", selection)
    save(
        out / "development.json",
        {
            "manifest_sha256": m.sha256(),
            "pool_samples": len(pool),
            "pool_fruits": len({s.fruit_id for s in pool}),
            "feature_names": names,
            "pooled_cv": pooled,
            "folds": scores,
            "unavailable_storage_holdouts": unavailable,
            "selection": selection,
            "new_gpu_seconds": gpu_seconds,
            "prior_training_seconds": prior_gpu_seconds,
            "note": (
                "Retrospective diagnostics: the recipe/epoch was selected using the earlier development set, "
                "so these are not nested model-selection CV or independent final performance estimates. "
                "Each CNN refit starts from ImageNet, trains the selected fixed epoch with the original "
                "LR schedule, and calibrates on inner fruit groups; outer labels never select a checkpoint."
            ),
        },
    )
    print(json.dumps({"development_complete": True, "selection": selection, "pooled_cv": pooled}), flush=True)


def days_to_stage4(samples):
    """Observed first stage-4 date minus capture date; pre-event only, never stage-3 proxy."""
    events = {}
    for s in samples:
        if s.extra.get("provided_stage") == "4":
            date = datetime.fromisoformat(s.captured_at.replace("Z", "+00:00"))
            events[s.fruit_id] = min(events.get(s.fruit_id, date), date)
    eligible, target = [], []
    for i, s in enumerate(samples):
        if s.fruit_id in events:
            d = (
                events[s.fruit_id] - datetime.fromisoformat(s.captured_at.replace("Z", "+00:00"))
            ).total_seconds() / 86400
            if d >= 0:
                eligible.append(i)
                target.append(d)
    return np.array(eligible, dtype=int), np.array(target, dtype=float)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--manifest", required=True)
    p.add_argument("--selected-run", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--prior-gpu-seconds", required=True, type=float)
    p.add_argument("--max-gpu-hours", type=float, default=12)
    a = p.parse_args()
    develop(a.manifest, a.selected_run, a.out, prior_gpu_seconds=a.prior_gpu_seconds, max_gpu_hours=a.max_gpu_hours)


if __name__ == "__main__":
    main()
