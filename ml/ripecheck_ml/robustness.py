"""Frozen development-only OOF robustness and hybrid experiment (no test inference)."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from . import baselines, foreground
from .grouped import development_samples, fit_color, grouped_folds, save, sha
from .manifest import load_manifest
from .perturb import CONDITIONS, key, masks, perturb
from .preprocess import PreprocessSpec, load_image_srgb, preprocess

PRIOR_HOURS = 9.911368705861126
METHODS = ("cnn", "color", "foreground-hgb", "hybrid")


def resources():
    disk = {drive: shutil.disk_usage(drive + ":/").free / 2**30 for drive in ("C", "D")}
    if min(disk.values()) < 15:
        raise RuntimeError("drive reserve below 15 GiB; pause writes")
    gpu = subprocess.check_output(
        [
            "nvidia-smi",
            "--query-gpu=utilization.gpu,memory.used,temperature.gpu,power.draw",
            "--format=csv,noheader,nounits",
        ],
        text=True,
        encoding="utf-8",
    ).strip()
    return {"disk_free_gib": disk, "gpu_util_memory_temperature_power": gpu}


@contextmanager
def gpu_job(out, name, reserve=600):
    """Charge elapsed jobs; an interrupted process leaves its whole reservation charged."""
    from .doctor import load_approvals

    path = Path(out) / "gpu-accounting.json"
    ledger = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"prior_hours": PRIOR_HOURS, "jobs": []}
    limit = min(12, float(load_approvals()["max_gpu_hours_per_run"])) * 3600
    spent = ledger["prior_hours"] * 3600 + sum(j["charged_seconds"] for j in ledger["jobs"])
    if spent + reserve > limit:
        raise RuntimeError("remaining cumulative GPU budget cannot cover job reservation")
    item = {"name": name, "state": "reserved", "charged_seconds": reserve, "before": resources()}
    ledger["jobs"].append(item)
    save(path, ledger)
    start = time.monotonic()
    try:
        yield lambda: time.monotonic() - start < reserve - 15
    finally:
        item.update(state="finished", charged_seconds=time.monotonic() - start, after=resources())
        ledger["total_hours"] = ledger["prior_hours"] + sum(j["charged_seconds"] for j in ledger["jobs"]) / 3600
        save(path, ledger)


class CaptureDataset:
    def __init__(self, manifest, samples, condition, feature_names, clean_features=None, lut_dir=None):
        from .train import IMAGENET_MEAN, IMAGENET_STD

        if any(s.split not in ("train", "val") for s in samples):
            raise ValueError("original test samples forbidden")
        self.manifest, self.samples, self.condition = manifest, samples, condition
        self.names, self.clean_features = feature_names, clean_features
        self.lut_dir = lut_dir
        self.spec = PreprocessSpec(224, 224, IMAGENET_MEAN, IMAGENET_STD)

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, i):
        from .train import sample_crop

        sample = self.samples[i]
        rgb = load_image_srgb(self.manifest.resolve(sample))
        crop = sample_crop(sample, rgb.shape[1], rgb.shape[0])
        clean = preprocess(rgb, crop, foreground.SPEC)
        original_mask = masks(clean)[0]
        changed = perturb(rgb, *self.condition, lut_dir=self.lut_dir)  # BEFORE either canonical crop.
        image = preprocess(changed, crop, self.spec)
        fg_crop = clean if self.condition[0] == "clean" else preprocess(changed, crop, foreground.SPEC)
        raw, effective, fallback = masks(fg_crop)
        stats = np.array([raw.mean(), effective.mean(), float(fallback), (raw != original_mask).mean()])
        if self.clean_features is not None:
            fg, color = self.clean_features[0][i], self.clean_features[1][i]
        else:
            features = foreground.foreground_features(fg_crop)
            fg = np.array([features[n] for n in self.names])
            color = baselines.color_features(preprocess(changed, crop, baselines._SPEC))
        return image, fg, color, stats


def infer(manifest, samples, condition, names, checkpoint, temperature, out, job_name, clean_features=None):
    import torch

    from .staging import prepare
    from .train import build_model, seed_everything

    staged_path, prepared = prepare(manifest, samples, condition, names, out, clean_features)
    with gpu_job(out, job_name) as within_budget:
        # Stable float32 controls for clean and perturbed images; see protocol repair note.
        seed_everything(1234, deterministic=True)
        torch.backends.cudnn.allow_tf32 = False
        torch.backends.cuda.matmul.allow_tf32 = False
        model = build_model(4, False, "efficientnet_b0")
        state = torch.load(checkpoint, map_location="cpu", weights_only=False)
        if state["epoch"] != 6:
            raise ValueError("expected frozen fixed-epoch checkpoint")
        model.load_state_dict(state["model"])
        model = model.to("cuda", memory_format=torch.channels_last).eval()
        staged = np.load(staged_path, mmap_mode="r")
        embeddings, probabilities = [], []
        with torch.inference_mode():
            for offset in range(0, len(samples), 48):
                if not within_budget():
                    raise RuntimeError("CUDA job reached its reserved budget")
                image = torch.from_numpy(np.array(staged[offset : offset + 48], copy=True)).pin_memory()
                image = image.to("cuda", memory_format=torch.channels_last)
                embedding = model.avgpool(model.features(image)).flatten(1)
                logits = model.classifier(embedding)
                if not embeddings and condition[0] == "clean" and not torch.equal(logits, model(image)):
                    raise ValueError("embedding path differs from original model forward")
                embeddings.append(embedding.cpu().numpy())
                probabilities.append(baselines._softmax(logits.cpu().numpy() / temperature))
        torch.cuda.synchronize()
        result = {
            "embedding": np.concatenate(embeddings),
            "cnn": np.concatenate(probabilities),
            **prepared,
        }
        del model, staged
        torch.cuda.empty_cache()
    return result


def assert_fold(pool, tr, ev, result):
    fit = np.array([i for i in tr if pool[i].fruit_id in result["fit_fruits"]])
    inner = np.array([i for i in tr if pool[i].fruit_id in result["calibration_fruits"]])
    actual = [{pool[i].fruit_id for i in ix} for ix in (fit, inner, ev)]
    expected = [set(result[n]) for n in ("fit_fruits", "calibration_fruits", "evaluation_fruits")]
    if (
        actual != expected
        or set(fit) | set(inner) != set(tr)
        or any(actual[a] & actual[b] for a, b in ((0, 1), (0, 2), (1, 2)))
    ):
        raise ValueError("original outer/inner fruit assignment mismatch")
    return fit, inner


def run(manifest_path, previous, out):
    from .paths import REPO_ROOT

    out, previous = Path(out).resolve(), Path(previous).resolve()
    out.mkdir(parents=True, exist_ok=True)
    m = load_manifest(manifest_path, check_files=False)
    development = json.loads((previous / "development.json").read_text(encoding="utf-8"))
    if development["manifest_sha256"] != m.sha256():
        raise ValueError("original manifest changed")
    pool, classes = development_samples(m), m.labels.ids
    if len(pool) != 9518 or len({s.fruit_id for s in pool}) != 277:
        raise ValueError("development cohort changed")
    protocol = REPO_ROOT / "docs/ROBUSTNESS_EVALUATION.md"
    provenance = {
        "manifest_sha256": m.sha256(),
        "protocol_sha256": sha(protocol),
        "protocol_commit": "35c2d1b",
        "source_git_sha": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, encoding="utf-8").strip(),
        "implementation_sha256": {p.name: sha(p) for p in Path(__file__).parent.glob("*.py")},
        "original_ledger_sha256": sha(previous.parent / "ledger.jsonl"),
        "checkpoints": {str(i): sha(previous / f"cv-{i}/cnn/last.pt") for i in range(1, 6)},
        "cohort": "original train+val only, retrospective OOF, no original test images or scoring",
    }
    if (out / "resume-accepted.json").exists():
        accepted = json.loads((out / "resume-accepted.json").read_text(encoding="utf-8"))
        for field in ("manifest_sha256", "checkpoints", "original_ledger_sha256"):
            if accepted["original_provenance"][field] != provenance[field]:
                raise ValueError("resumed predictions refer to changed data, checkpoints or test ledger")
        for name, digest in accepted["artifacts"].items():
            if sha(out / name) != digest:
                raise ValueError("accepted resume artifact changed")
        provenance["resumed_predictions"] = accepted
    frozen_path = out / "provenance.json"
    if frozen_path.exists() and json.loads(frozen_path.read_text(encoding="utf-8")) != provenance:
        raise ValueError("resumable run provenance changed")
    save(frozen_path, provenance)
    fg, names = foreground.features(m, pool, previous / "foreground.trainval.npz")
    color = baselines.features(m, pool, previous / "color.trainval.npz")
    y = np.array([classes.index(s.label) for s in pool])
    for fold, (tr, ev) in enumerate(grouped_folds(pool, classes), 1):
        dest = out / f"cv-{fold}"
        dest.mkdir(exist_ok=True)
        old = previous / f"cv-{fold}"
        info = json.loads((old / "result.json").read_text(encoding="utf-8"))
        fit, inner = assert_fold(pool, tr, ev, info)
        with np.load(old / "predictions.npz") as expected:
            if not np.array_equal(expected["indices"], ev) or expected["ids"].tolist() != [
                pool[i].sample_id for i in ev
            ]:
                raise ValueError("saved outer sample order differs")
            original = {
                "cnn": expected["cnn"],
                "color": expected["baseline-color"],
                "foreground-hgb": expected["baseline-foreground-hgb"],
            }
        clean_path = dest / "clean-all.npz"
        if clean_path.exists():
            with np.load(clean_path) as cached:
                clean = {k: cached[k] for k in cached.files}
        else:
            print(f"[robustness] fold {fold} clean development embeddings", flush=True)
            clean = infer(
                m,
                pool,
                ("clean", 0),
                names,
                old / "cnn/last.pt",
                info["temperature"],
                out,
                f"cv-{fold}/clean-all",
                (fg, color),
            )
            np.savez(clean_path, **clean)
        mu, sd = color[fit].mean(0), color[fit].std(0) + 1e-6
        w, b = baselines.fit_logreg((color[fit] - mu) / sd, y[fit], 4, info["color"]["l2"])
        hgb = foreground.fit_hgb(fg[fit], y[fit])
        hybrid_x = np.concatenate([clean["embedding"], fg], axis=1)
        start = time.monotonic()
        hybrid, selection = fit_color(hybrid_x, y, fit, inner, 4)
        hm, hs = hybrid_x[fit].mean(0), hybrid_x[fit].std(0) + 1e-6
        hw, hb = baselines.fit_logreg((hybrid_x[fit] - hm) / hs, y[fit], 4, selection["l2"])
        model_info = {
            "hybrid_selection": selection,
            "hybrid_cpu_seconds": time.monotonic() - start,
            "fit_fruits": info["fit_fruits"],
            "inner_fruits": info["calibration_fruits"],
            "evaluation_fruits": info["evaluation_fruits"],
        }
        head_path = dest / "hybrid-head.npz"
        if head_path.exists():
            with np.load(head_path) as saved:
                for name, value in (("mu", hm), ("sd", hs), ("w", hw), ("b", hb)):
                    if not np.allclose(saved[name], value, rtol=1e-10, atol=1e-10):
                        raise ValueError("hybrid clean-inner refit changed across resume")
                hm, hs, hw, hb = (saved[name].copy() for name in ("mu", "sd", "w", "b"))
        else:
            np.savez(head_path, mu=hm, sd=hs, w=hw, b=hb)
        for condition in CONDITIONS:
            target = dest / (key(condition) + ".npz")
            if target.exists() and condition[0] != "clean":
                continue
            print(f"[robustness] cv-{fold} {key(condition)}", flush=True)
            batch = (
                {k: v[ev] for k, v in clean.items()}
                if condition[0] == "clean"
                else infer(
                    m,
                    [pool[i] for i in ev],
                    condition,
                    names,
                    old / "cnn/last.pt",
                    info["temperature"],
                    out,
                    f"cv-{fold}/{key(condition)}",
                )
            )
            probabilities = {
                "cnn": batch["cnn"],
                "color": baselines._softmax((batch["color"] - mu) / sd @ w + b),
                "foreground-hgb": foreground.probabilities(hgb, batch["fg"], 4),
                "hybrid": baselines._softmax(
                    (np.concatenate([batch["embedding"], batch["fg"]], 1) - hm) / hs @ hw + hb
                ),
            }
            if condition[0] == "clean":
                diffs = {name: float(np.max(np.abs(probabilities[name] - p))) for name, p in original.items()}
                model_info["clean_max_probability_differences"] = diffs
                agreement = float((probabilities["cnn"].argmax(1) == original["cnn"].argmax(1)).mean())
                model_info["historical_cnn_argmax_agreement"] = agreement
                # Historical cuDNN autotuning did not preserve algorithm/TF32 choices.
                # The tight original-forward guard above is separate from this readback audit.
                if diffs["cnn"] > 0.01 or agreement < 0.99 or max(diffs[n] for n in ("color", "foreground-hgb")) > 1e-5:
                    raise ValueError(f"clean predictions do not reproduce original folds: {diffs}")
                if target.exists():
                    with np.load(target) as cached:
                        if any(not np.array_equal(cached[name], p) for name, p in probabilities.items()):
                            raise ValueError("resumed clean probabilities changed")
                    continue
            np.savez(
                target, **probabilities, mask=batch["mask"], indices=ev, ids=np.array([pool[i].sample_id for i in ev])
            )
        save(dest / "fit.json", model_info)
    if sha(previous.parent / "ledger.jsonl") != provenance["original_ledger_sha256"]:
        raise ValueError("test ledger changed during development experiment")
    print("[robustness] all five folds and conditions complete; original test ledger unchanged", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--previous", default="runs/strong-baseline-v1")
    parser.add_argument("--out", default="runs/robustness-v1")
    args = parser.parse_args()
    with threadpool_limits(limits=4):
        run(args.manifest, args.previous, args.out)


if __name__ == "__main__":
    main()
