"""CPU-only augmentation-matched fits and full-resolution development sweep."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import shutil
import subprocess
import time
import tomllib
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path

import joblib
import numpy as np
from threadpoolctl import threadpool_limits

from . import baselines, foreground
from .grouped import development_samples, grouped_folds, save, sha
from .manifest import load_manifest
from .mask_diagnostics import PAIRS, crossing_examples, density, histogram_transitions, threshold_transition
from .perturb import CONDITIONS, key, masks, perturb
from .preprocess import load_image_srgb, preprocess
from .robustness import assert_fold
from .train import Augmenter, ImageCache, TrainConfig, _jitter_crop, sample_crop

K = 8
PROTOCOL_COMMIT = "906d57548145419c7db6c81abd147fb51d0e2f8f"
PRIOR_GPU_HOURS = 10.429770610916657
_WORKER = {}
_LIMIT = None


def copy_seed(sample_id, copy_index):
    if not 0 <= copy_index < K:
        raise ValueError("copy index outside frozen K")
    text = f"augmented-baselines-v1|1234|{sample_id}|{copy_index}"
    return int.from_bytes(hashlib.sha256(text.encode()).digest()[:8], "little") & ((1 << 63) - 1)


def configuration(repo):
    defaults = tomllib.loads((Path(repo) / "ml/configs/plans/hass-v1.toml").read_text(encoding="utf-8"))["defaults"]
    cfg = TrainConfig.from_dict({"manifest": "", "out_dir": "", **defaults})
    cfg.device, cfg.workers = "cpu", 0
    return cfg


def require_development(samples):
    if not samples or any(s.split not in ("train", "val") for s in samples):
        raise ValueError("original test/unknown split forbidden before image access")


def augmented_copy(rgb, crop, cfg, sample_id, copy_index, augmenter=None):
    import torch

    seed = copy_seed(sample_id, copy_index)
    with torch.random.fork_rng(devices=[]):
        torch.random.default_generator.manual_seed(seed)
        changed = (augmenter or Augmenter(cfg))(rgb.copy(), np.random.default_rng(seed))
    changed_crop = _jitter_crop(crop, rgb.shape[1], rgb.shape[0], random.Random(seed), cfg.crop_jitter, cfg.crop_scale)
    if torch.cuda.is_initialized():
        raise RuntimeError("CPU-only augmentation unexpectedly initialized CUDA")
    return changed, changed_crop


def descriptors(rgb, crop, names):
    fg_crop = preprocess(rgb, crop, foreground.SPEC)
    features = foreground.foreground_features(fg_crop)
    fg = np.array([features[n] for n in names])
    color = baselines.color_features(preprocess(rgb, crop, baselines._SPEC))
    raw, effective, fallback = masks(fg_crop)
    return fg, color, np.array([raw.mean(), effective.mean(), float(fallback)]), fg_crop


def init_worker(manifest_path, repo, cache_dir, lut_dir, names, phase):
    global _LIMIT
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    _LIMIT = threadpool_limits(limits=1)
    manifest = load_manifest(manifest_path, check_files=False)
    pool = development_samples(manifest)
    require_development(pool)
    cfg = configuration(repo)
    _WORKER.update(
        manifest=manifest,
        pool=pool,
        cfg=cfg,
        cache=ImageCache(cache_dir, 256, 1.15),
        lut_dir=lut_dir,
        names=names,
        phase=phase,
    )
    if phase == "augment":
        import torch

        torch.set_num_threads(1)
        _WORKER["augmenter"] = Augmenter(cfg)


def augmentation_block(indices):
    started = time.monotonic()
    m, pool, cfg = (_WORKER[n] for n in ("manifest", "pool", "cfg"))
    fg, color, stats = [], [], []
    for i in indices:
        s = pool[i]
        require_development([s])
        rgb = _WORKER["cache"].get(m, s)
        crop = _WORKER["cache"].inner_crop()
        for copy in range(K):
            changed, rect = augmented_copy(rgb, crop, cfg, s.sample_id, copy, _WORKER["augmenter"])
            f, c, stat, _ = descriptors(changed, rect, _WORKER["names"])
            fg.append(f)
            color.append(c)
            stats.append(stat)
    return {
        "worker_elapsed_seconds": np.array(time.monotonic() - started),
        "indices": np.asarray(indices),
        "fg": np.asarray(fg).reshape(len(indices), K, -1),
        "color": np.asarray(color).reshape(len(indices), K, -1),
        "mask": np.asarray(stats).reshape(len(indices), K, 3),
    }


def evaluation_block(indices):
    started = time.monotonic()
    m, pool = _WORKER["manifest"], _WORKER["pool"]
    fs, cs, stats, crossings, matrices, histograms = [], [], [], [], [], []
    maps_sum, densities_sum, examples = None, None, {}
    for i in indices:
        s = pool[i]
        require_development([s])
        rgb = load_image_srgb(m.resolve(s))
        crop = sample_crop(s, rgb.shape[1], rgb.shape[0])
        fg_rows, color_rows, mask_rows, diagnostic_crops = [], [], [], {}
        original = masks(preprocess(rgb, crop, foreground.SPEC))[0]
        for condition in CONDITIONS:
            name = key(condition)
            changed = perturb(rgb, *condition, lut_dir=_WORKER["lut_dir"])
            f, c, stat, fg_crop = descriptors(changed, crop, _WORKER["names"])
            fg_rows.append(f)
            color_rows.append(c)
            mask_rows.append([*stat, (masks(fg_crop)[0] != original).mean()])
            if name in {n for pair in PAIRS for n in pair}:
                diagnostic_crops[name] = fg_crop
                if name.startswith("exposure"):
                    diagnostic_crops[name + "/color"] = preprocess(changed, crop, baselines._SPEC)
        fs.append(fg_rows)
        cs.append(color_rows)
        stats.append(mask_rows)
        fractions, maps, transitions = [], [], []
        for a, b in PAIRS:
            frac, heat, matrix = threshold_transition(diagnostic_crops[a], diagnostic_crops[b])
            fractions.append(frac)
            maps.append(heat)
            transitions.append(matrix)
            pair = a + "__" + b
            # First sample in manifest order, then first row-major point for each crossing.
            if pair not in examples:
                points = crossing_examples(diagnostic_crops[a], diagnostic_crops[b])
                if points:
                    examples[pair] = {"sample_id": s.sample_id, "points": points}
        crossings.append(fractions)
        matrices.append(transitions)
        maps_sum = np.asarray(maps, dtype=np.uint64) if maps_sum is None else maps_sum + maps
        densities = [density(diagnostic_crops[n]) for n in dict.fromkeys(n for pair in PAIRS for n in pair)]
        densities_sum = np.asarray(densities) if densities_sum is None else densities_sum + densities
        histograms.append(
            histogram_transitions(diagnostic_crops["exposure-0.5/color"], diagnostic_crops["exposure-1/color"])
        )
    return {
        "worker_elapsed_seconds": np.array(time.monotonic() - started),
        "indices": np.asarray(indices),
        "fg": np.asarray(fs),
        "color": np.asarray(cs),
        "mask": np.asarray(stats),
        "crossings": np.asarray(crossings),
        "state_transitions": np.asarray(matrices),
        "maps": maps_sum,
        "densities": densities_sum,
        "examples_json": np.array(json.dumps(examples)),
        **{f"hist_{n}": np.asarray([h[n] for h in histograms]) for n in ("hue", "saturation", "value")},
    }


def headroom(out, anticipated_bytes=0):
    for drive in ("C:/", "D:/"):
        if Path(drive).exists() and shutil.disk_usage(drive).free - anticipated_bytes < 15 * 2**30:
            raise RuntimeError("drive reserve below 15 GiB; pause writes")
    if shutil.disk_usage(out).free - anticipated_bytes < 15 * 2**30:
        raise RuntimeError("workspace reserve below 15 GiB; pause writes")


def extract(manifest_path, repo, old, out, names, phase, workers, block_limit=None):
    m = load_manifest(manifest_path, check_files=False)
    pool = development_samples(m)
    require_development(pool)
    folder = out / phase
    folder.mkdir(exist_ok=True)
    block_size = 64 if phase == "augment" else 32
    pending = []
    journal = {}
    if (out / "blocks.jsonl").exists():
        for line in (out / "blocks.jsonl").read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            journal[(row["phase"], row["block"])] = row["sha256"]
    for start in range(0, len(pool), block_size):
        indices = list(range(start, min(start + block_size, len(pool))))
        path = folder / f"block-{start:05d}.npz"
        if path.exists() and (phase, path.name) in journal:
            if sha(path) != journal[(phase, path.name)]:
                raise ValueError("cached feature block hash changed")
            with np.load(path) as cached:
                if cached["indices"].tolist() != indices:
                    raise ValueError("cached feature indices changed")
            continue
        pending.append((indices, path))
    if block_limit is not None:
        pending = pending[:block_limit]
    if not pending:
        return
    headroom(out, 500 * 2**20)
    args = (
        str(manifest_path),
        str(repo),
        str(old.parent / "_cache/hass-mendeley"),
        str(old.parent / "robustness-v1/colour-luts"),
        names,
        phase,
    )
    function = augmentation_block if phase == "augment" else evaluation_block
    with ProcessPoolExecutor(workers, initializer=init_worker, initargs=args) as executor:
        # Bounded submissions prevent worker completion queues retaining the whole sweep.
        for offset in range(0, len(pending), workers):
            group = pending[offset : offset + workers]
            futures = [(executor.submit(function, indices), path) for indices, path in group]
            for future, path in futures:
                headroom(out)
                start = time.monotonic()
                data = future.result()
                temp = path.with_suffix(".tmp.npz")
                np.savez(temp, **data)
                temp.replace(path)
                print(f"[augmented] {phase} {path.stem} saved ({len(data['indices'])} photos)", flush=True)
                with (out / "blocks.jsonl").open("a", encoding="utf-8") as stream:
                    stream.write(
                        json.dumps(
                            {
                                "phase": phase,
                                "block": path.name,
                                "collected_wait_seconds": time.monotonic() - start,
                                "samples": len(data["indices"]),
                                "workers": workers,
                                "worker_elapsed_seconds": float(data["worker_elapsed_seconds"]),
                                "sha256": sha(path),
                            }
                        )
                        + "\n"
                    )


def collect(out, phase, fields):
    chunks = {name: [] for name in fields}
    indices = []
    for path in sorted((out / phase).glob("block-*.npz")):
        with np.load(path) as data:
            indices.extend(data["indices"].tolist())
            for name in fields:
                chunks[name].append(data[name])
    if indices != list(range(9518)):
        raise ValueError("incomplete/original development feature pool mismatch")
    return {n: np.concatenate(v) for n, v in chunks.items()}


def fit_colour(x, y, l2):
    mu, sd = x.mean(0), x.std(0) + 1e-6
    w, b = baselines.fit_logreg((x - mu) / sd, y, 4, l2)
    return {"mu": mu, "sd": sd, "w": w, "b": b}


def colour_probabilities(head, x):
    return baselines._softmax((x - head["mu"]) / head["sd"] @ head["w"] + head["b"])


def fit_heads(pool, classes, old, out):
    aug = collect(out, "augment", ("fg", "color", "mask"))
    y = np.array([classes.index(s.label) for s in pool])
    for fold, (tr, ev) in enumerate(grouped_folds(pool, classes), 1):
        folder = out / f"cv-{fold}"
        folder.mkdir(exist_ok=True)
        if (folder / "fit.json").exists():
            saved = json.loads((folder / "fit.json").read_text(encoding="utf-8"))
            if any(sha(folder / n) != digest for n, digest in saved["head_hashes"].items()):
                raise ValueError("saved head changed on resume")
            continue
        info = json.loads((old / f"cv-{fold}/result.json").read_text(encoding="utf-8"))
        fit, inner = assert_fold(pool, tr, ev, info)
        start = time.monotonic()
        repeated_y = np.repeat(y[fit], K)
        color = fit_colour(aug["color"][fit].reshape(-1, 33), repeated_y, info["color"]["l2"])
        np.savez(folder / "color-head.npz", **color)
        hgb = foreground.fit_hgb(aug["fg"][fit].reshape(-1, 89), repeated_y)
        joblib.dump(hgb, folder / "foreground-head.joblib")
        # A clean-only refit is solely for the frozen old colour model's logit diagnostic.
        with np.load(old / "color.trainval.npz") as data:
            if data["ids"].tolist() != [s.sample_id for s in pool]:
                raise ValueError("original colour cache sample order changed")
            old_color = fit_colour(data["x"][fit], y[fit], info["color"]["l2"])
        np.savez(folder / "old-color-diagnostic.npz", **old_color)
        save(
            folder / "fit.json",
            {
                "fit_fruits": info["fit_fruits"],
                "inner_fruits": info["calibration_fruits"],
                "evaluation_fruits": info["evaluation_fruits"],
                "fit_indices": fit.tolist(),
                "evaluation_indices": ev.tolist(),
                "l2": info["color"]["l2"],
                "K": K,
                "fit_photos": len(fit),
                "augmented_rows": len(repeated_y),
                "cpu_job_elapsed_seconds": time.monotonic() - start,
                "mask_mean": aug["mask"][fit].mean(axis=(0, 1)).tolist(),
                "head_hashes": {
                    n: sha(folder / n) for n in ("color-head.npz", "foreground-head.joblib", "old-color-diagnostic.npz")
                },
            },
        )
        print(f"[augmented] cv-{fold} fitted; {len(fit)} photos x {K}", flush=True)


def predict(pool, out, previous):
    features = collect(out, "evaluation", ("fg", "color", "mask"))
    for fold in range(1, 6):
        folder = out / f"cv-{fold}"
        info = json.loads((folder / "fit.json").read_text(encoding="utf-8"))
        ev = np.asarray(info["evaluation_indices"])
        with np.load(folder / "color-head.npz") as data:
            head = dict(data)
        with np.load(folder / "old-color-diagnostic.npz") as data:
            old_head = dict(data)
        model = joblib.load(folder / "foreground-head.joblib")
        for c, condition in enumerate(CONDITIONS):
            name = key(condition)
            with np.load(previous / f"cv-{fold}/{name}.npz") as old:
                if not np.array_equal(old["indices"], ev) or old["ids"].tolist() != [pool[i].sample_id for i in ev]:
                    raise ValueError("original prediction alignment changed")
                if not np.array_equal(old["mask"], features["mask"][ev, c]):
                    raise ValueError("evaluation mask changed despite unchanged image/feature path")
                old_prob = colour_probabilities(old_head, features["color"][ev, c])
                if np.max(np.abs(old_prob - old["color"])) > 1e-5:
                    raise ValueError("old colour diagnostic no longer reproduces original predictions")
                np.savez(
                    folder / (name + ".npz"),
                    color_augmented=colour_probabilities(head, features["color"][ev, c]),
                    foreground_augmented=foreground.probabilities(model, features["fg"][ev, c], 4),
                    indices=ev,
                    ids=old["ids"],
                )
        print(f"[augmented] cv-{fold} all conditions predicted; original masks/colour controls match", flush=True)


def provenance(manifest_path, repo, previous, out):
    m = load_manifest(manifest_path, check_files=False)
    pool = development_samples(m)
    require_development(pool)
    if len(pool) != 9518 or len({s.fruit_id for s in pool}) != 277:
        raise ValueError("original development cohort changed")
    original = json.loads((previous / "provenance.json").read_text(encoding="utf-8"))
    old = previous.parent / "strong-baseline-v1"
    inputs = {
        "manifest_sha256": m.sha256(),
        "ledger_sha256": sha(previous.parent / "ledger.jsonl"),
        "protocol_commit": PROTOCOL_COMMIT,
        "protocol_sha256": sha(repo / "docs/AUGMENTED_BASELINES.md"),
        "config": asdict(configuration(repo)),
        "K": K,
        "clean_feature_caches": {n: sha(old / n) for n in ("color.trainval.npz", "foreground.trainval.npz")},
        "development_image_stats_sha256": hashlib.sha256(
            json.dumps(
                [
                    (s.sample_id, str(m.resolve(s)), m.resolve(s).stat().st_size, m.resolve(s).stat().st_mtime_ns)
                    for s in pool
                ]
            ).encode()
        ).hexdigest(),
        "original_predictions": {
            f"cv-{f}/{key(c)}.npz": sha(previous / f"cv-{f}/{key(c)}.npz") for f in range(1, 6) for c in CONDITIONS
        },
        "fold_metadata": {str(f): sha(old / f"cv-{f}/result.json") for f in range(1, 6)},
        "implementation": {
            n: sha(Path(__file__).parent / n)
            for n in (
                "augmented.py",
                "mask_diagnostics.py",
                "train.py",
                "foreground.py",
                "baselines.py",
                "perturb.py",
                "preprocess.py",
            )
        },
    }
    if (
        inputs["manifest_sha256"] != original["manifest_sha256"]
        or inputs["ledger_sha256"] != original["original_ledger_sha256"]
    ):
        raise ValueError("original manifest or test ledger changed")
    path = out / "provenance.json"
    if path.exists() and json.loads(path.read_text(encoding="utf-8"))["inputs"] != inputs:
        raise ValueError("resume inputs/source changed; audit required before reuse")
    if not path.exists():
        save(
            path,
            {
                "inputs": inputs,
                "source_git_sha": subprocess.check_output(
                    ["git", "rev-parse", "HEAD"], text=True, encoding="utf-8"
                ).strip(),
                "gpu_hours_before": PRIOR_GPU_HOURS,
                "gpu_hours_added": 0,
                "device": "cpu",
            },
        )
    return m, pool, old


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out", default="runs/augmented-baselines-v1")
    parser.add_argument("--previous", default="runs/robustness-v1")
    parser.add_argument("--phase", choices=("augment", "fit", "evaluation", "predict", "all"), default="all")
    parser.add_argument("--workers", type=int, choices=(1, 2, 3, 4), default=2)
    parser.add_argument(
        "--prep-block-limit", type=int, help="Execution-only preparation pilot; incomplete fits are refused"
    )
    args = parser.parse_args()
    if args.prep_block_limit is not None and (args.prep_block_limit < 1 or args.phase not in ("augment", "evaluation")):
        parser.error("preparation block limit requires a positive count and an extraction-only phase")
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    from .paths import REPO_ROOT

    out, previous = Path(args.out).resolve(), Path(args.previous).resolve()
    out.mkdir(parents=True, exist_ok=True)
    manifest_path = Path(args.manifest).resolve()
    m, pool, old = provenance(manifest_path, REPO_ROOT, previous, out)
    with np.load(old / "foreground.trainval.npz") as data:
        names = data["names"].tolist()
    for phase in ("augment", "fit", "evaluation", "predict"):
        if args.phase not in (phase, "all"):
            continue
        started = time.monotonic()
        record = {"phase": phase, "state": "started", "workers": args.workers, "at": time.time()}
        with (out / "timing.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(record) + "\n")
        try:
            with threadpool_limits(limits=4):
                if phase in ("augment", "evaluation"):
                    extract(manifest_path, REPO_ROOT, old, out, names, phase, args.workers, args.prep_block_limit)
                elif phase == "fit":
                    fit_heads(pool, m.labels.ids, old, out)
                else:
                    predict(pool, out, previous)
            record["state"] = "finished"
        except BaseException:
            record["state"] = "failed-or-interrupted"
            raise
        finally:
            record["elapsed_seconds"] = time.monotonic() - started
            with (out / "timing.jsonl").open("a", encoding="utf-8") as stream:
                stream.write(json.dumps(record) + "\n")
    if (
        sha(previous.parent / "ledger.jsonl")
        != json.loads((out / "provenance.json").read_text(encoding="utf-8"))["inputs"]["ledger_sha256"]
    ):
        raise ValueError("original test ledger changed")


if __name__ == "__main__":
    main()
