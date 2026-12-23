"""Exploratory days-to-observed-stage-4 head, original train+val fruit only."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.model_selection import GroupKFold

from . import foreground
from .evaluate import _bootstrap
from .grouped import RESERVE_SECONDS, days_to_stage4, development_samples, save, sha, validate_budget
from .manifest import load_manifest


def fit_head(x_train, y_train, x_eval, *, seed=1234, epochs=400):
    """Train only a linear regression head; evaluation targets are not an input."""
    import torch

    torch.manual_seed(seed)
    mu, raw_sd = x_train.mean(0), x_train.std(0)
    sd = np.where(raw_sd > 1e-6, raw_sd, 1.0)
    ym, ys = float(y_train.mean()), max(float(y_train.std()), 1e-6)
    x = torch.tensor((x_train - mu) / sd, dtype=torch.float32)
    y = torch.tensor((y_train - ym) / ys, dtype=torch.float32).reshape(-1, 1)
    head = torch.nn.Linear(x.shape[1], 1)
    # Constant training channels must not retain random coefficients on unseen activations.
    torch.nn.init.zeros_(head.weight)
    torch.nn.init.zeros_(head.bias)
    opt = torch.optim.AdamW(head.parameters(), lr=0.01, weight_decay=0.01)
    for _ in range(epochs):
        opt.zero_grad()
        loss = torch.nn.functional.smooth_l1_loss(head(x), y)
        loss.backward()
        opt.step()
    with torch.no_grad():
        pred = head(torch.tensor((x_eval - mu) / sd, dtype=torch.float32)).numpy().reshape(-1) * ys + ym
    return np.maximum(pred, 0), {
        "weight": head.weight.detach().numpy(),
        "bias": head.bias.detach().numpy(),
        "x_mean": mu,
        "x_std": sd,
        "y_mean": ym,
        "y_std": ys,
    }


def imagenet_embeddings(manifest, samples, out, *, max_gpu_seconds):
    import torch
    import torchvision

    from .preprocess import PreprocessSpec
    from .train import IMAGENET_MEAN, IMAGENET_STD, ManifestDataset, TrainConfig, build_model, seed_everything

    cache = Path(out) / "imagenet-embeddings.npz"
    if cache.exists():
        with np.load(cache, allow_pickle=False) as data:
            if str(data["manifest_sha256"]) != manifest.sha256() or data["ids"].tolist() != [
                s.sample_id for s in samples
            ]:
                raise ValueError("embedding cache mismatch")
            return data["x"], float(data["gpu_job_seconds"])
    seed_everything(1234)
    model = build_model(4, pretrained=True, backbone="efficientnet_b0")
    model.classifier = torch.nn.Identity()
    model = model.to("cuda", memory_format=torch.channels_last).eval()
    spec = PreprocessSpec(224, 224, IMAGENET_MEAN, IMAGENET_STD)
    cfg = TrainConfig(str(manifest.path), str(out), augment=False)
    ds = ManifestDataset(manifest, samples, spec, cfg, train=False, cache=None)
    loader = torch.utils.data.DataLoader(ds, batch_size=48, num_workers=2, pin_memory=True)
    rows = []
    start = time.monotonic()
    with torch.inference_mode():
        for images, _ in loader:
            if time.monotonic() - start > max_gpu_seconds:
                raise RuntimeError("embedding inference reached the remaining GPU budget")
            rows.append(model(images.to("cuda", memory_format=torch.channels_last)).cpu().numpy())
    seconds = time.monotonic() - start
    x = np.concatenate(rows)
    np.savez(
        cache,
        x=x,
        ids=np.array([s.sample_id for s in samples]),
        manifest_sha256=np.array(manifest.sha256()),
        gpu_job_seconds=np.array(seconds),
        torchvision=np.array(torchvision.__version__),
    )
    return x, seconds


def experiment(manifest_path, out, *, prior_gpu_seconds, max_gpu_hours=12):
    validate_budget(prior_gpu_seconds, max_gpu_hours)
    out = Path(out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "test-results.json").exists():
        raise ValueError("run the frozen classification comparison before this separate experiment")
    m = load_manifest(manifest_path, check_files=False)
    pool = development_samples(m)
    eligible, y = days_to_stage4(pool)
    samples = [pool[i] for i in eligible]
    groups = np.array([s.fruit_id for s in samples])
    development = json.loads((out / "development.json").read_text(encoding="utf-8"))
    if max_gpu_hours * 3600 - prior_gpu_seconds - development["new_gpu_seconds"] - RESERVE_SECONDS < 900:
        raise ValueError("insufficient remaining GPU budget for embedding inference")
    print(f"[regression] {len(samples)} eligible photos / {len(set(groups))} fruit", flush=True)
    remaining = max_gpu_hours * 3600 - prior_gpu_seconds - development["new_gpu_seconds"] - RESERVE_SECONDS
    x, gpu_seconds = imagenet_embeddings(m, samples, out, max_gpu_seconds=remaining)
    fg, _ = foreground.features(m, pool, out / "foreground.trainval.npz")
    fg = fg[eligible]
    predictions = {key: np.zeros(len(y)) for key in ("cnn-regression-head", "foreground-hgb-regressor", "train-median")}
    folds = []
    for fold, (tr, ev) in enumerate(GroupKFold(5).split(x, y, groups), 1):
        assert not (set(groups[tr]) & set(groups[ev]))
        head, artifact = fit_head(x[tr], y[tr], x[ev], seed=1234 + fold)
        predictions["cnn-regression-head"][ev] = head
        np.savez(out / f"regression-head-fold-{fold}.npz", **artifact)
        reg = HistGradientBoostingRegressor(
            max_iter=220,
            learning_rate=0.07,
            max_leaf_nodes=31,
            min_samples_leaf=25,
            l2_regularization=1.0,
            random_state=1234,
            early_stopping=False,
            loss="absolute_error",
        ).fit(fg[tr], y[tr])
        predictions["foreground-hgb-regressor"][ev] = np.maximum(reg.predict(fg[ev]), 0)
        predictions["train-median"][ev] = np.median(y[tr])
        result = {
            "fold": fold,
            "fit_fruits": len(set(groups[tr])),
            "evaluation_fruits": len(set(groups[ev])),
            "mae_days": {name: float(np.abs(y[ev] - p[ev]).mean()) for name, p in predictions.items()},
        }
        folds.append(result)
        print(json.dumps(result), flush=True)
    scores = {}
    for name, pred in predictions.items():
        error = np.abs(y - pred)
        scores[name] = {
            "mae_days": float(error.mean()),
            "mae_days_ci95": _bootstrap(groups, lambda ix, error=error: float(error[ix].mean()), 1000),
        }
    _, final_head = fit_head(x, y, x[:0])
    head_path = out / "days-to-stage4-head.npz"
    np.savez(head_path, **final_head)
    save(
        out / "regression-model.json",
        {
            "kind": "experiment-only",
            "head": head_path.name,
            "head_sha256": sha(head_path),
            "encoder": "frozen torchvision EfficientNet-B0 ImageNet1K_V1, classifier removed, 1280 features",
            "input": "ripecheck-preprocess-v1, 224 RGB, ImageNet mean/std",
            "target": "nonnegative days to first observed provided stage 4; pre-event fruit only",
            "manifest_sha256": m.sha256(),
            "fit_samples": len(samples),
            "fit_fruits": len(set(groups)),
            "evaluation": "5-fold fruit-grouped development CV; final head fit on all eligible development fruit",
            "dataset_attribution": (
                "Xavier, Rodrigues and Silva (2024), 'Hass' Avocado Ripening Photographic Dataset, "
                "Mendeley Data V1, doi:10.17632/3xd9n945v8.1, CC BY 4.0. Cropped/resized; "
                "observed stage-4 time targets derived for this experiment."
            ),
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
            "limitations": (
                "Excluding censored fruit biases MAE optimistically for the full population. "
                "Phone forecasts, eating readiness and browser inference remain unvalidated."
            ),
        },
    )
    save(
        out / "regression.json",
        {
            "target": "days to first OBSERVED provided stage 4; eligible pre-event photos only",
            "target_note": (
                "Original days_to_ready is stage-3-based and is not used. Fruits never observed at stage 4 "
                "are right-censored/excluded; post-event photos excluded. This is not measured eating "
                "readiness or a phone forecast. Excluding censored fruit biases MAE optimistically "
                "for the full population."
            ),
            "manifest_sha256": m.sha256(),
            "pool_samples": len(pool),
            "eligible_samples": len(samples),
            "eligible_fruits": len(set(groups)),
            "excluded_samples": len(pool) - len(samples),
            "no_observed_stage4_fruits": len({s.fruit_id for s in pool} - set(groups)),
            "predictors": "1280-dimensional frozen ImageNet EfficientNet-B0 embedding; no ripeness-fine-tuned weights",
            "head": (
                "zero-initialized linear, SmoothL1, AdamW lr=0.01 weight_decay=0.01, 400 fixed epochs; CPU; "
                "train-fold standardization and target scaling; nonnegative predictions"
            ),
            "cv": "5-fold GroupKFold by fruit; fixed head recipe; no model/epoch selection on outer targets",
            "metrics": scores,
            "folds": folds,
            "embedding_gpu_job_seconds": gpu_seconds,
            "total_conservative_gpu_hours": (
                prior_gpu_seconds + development["new_gpu_seconds"] + gpu_seconds + RESERVE_SECONDS
            )
            / 3600,
            "test_looks_used_by_regression": 0,
            "final_head": str(head_path),
            "final_head_sha256": sha(head_path),
        },
    )
    np.savez(out / "regression-oof.npz", target=y, groups=groups, **predictions)
    return scores


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--manifest", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--prior-gpu-seconds", required=True, type=float)
    p.add_argument("--max-gpu-hours", default=12, type=float)
    a = p.parse_args()
    print(
        json.dumps(experiment(a.manifest, a.out, prior_gpu_seconds=a.prior_gpu_seconds, max_gpu_hours=a.max_gpu_hours))
    )


if __name__ == "__main__":
    main()
