"""Fine-tune an ImageNet backbone on a manifest, ending in the canonical preprocessing.

Pipeline per training sample::

    decoded sRGB image ─► (cache: crop-context region, canonical-resized to cache_size)
        ─► augment (background swap, rotation, colour/white balance, blur, JPEG, noise)
        ─► jittered square crop ─► ripecheck-preprocess-v1 (box + bilinear + normalise)

The canonical preprocessing is ALWAYS the last step, so the network sees the same kind
of tensor the browser produces. The cache adds one extra resample for speed; validation
during training uses it too, but test predictions (``predict``), export parity and the
browser evaluation always run the full-resolution canonical path, so any skew introduced
by caching shows up in the reported metrics instead of hiding.

Hue jitter stays tiny on purpose: skin colour is part of the signal under test.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import platform
import random
import subprocess
import time
from dataclasses import asdict, dataclass, fields
from pathlib import Path

import numpy as np

from .manifest import Manifest, Sample, leakage_problems, load_manifest
from .metrics import accuracy, confusion, macro, per_class
from .preprocess import (
    PreprocessSpec,
    bilinear_resize,
    box_downsample,
    default_crop,
    load_image_srgb,
    preprocess,
)

IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
BACKBONES = ("mobilenet_v3_small", "mobilenet_v3_large", "efficientnet_b0")


@dataclass
class TrainConfig:
    manifest: str
    out_dir: str
    backbone: str = "mobilenet_v3_small"
    epochs: int = 30
    fixed_epochs: int | None = None  # fixed checkpoint for CV; scheduler still uses epochs
    batch_size: int = 32
    lr: float = 1e-3
    weight_decay: float = 1e-4
    input_size: int = 224
    pretrained: bool = False
    device: str = "auto"
    seed: int = 1234
    patience: int = 8
    workers: int | str = 0  # int, or "auto"
    max_samples: int | None = None
    max_minutes: float | None = None
    label_smoothing: float = 0.05
    class_weighted: bool = True
    balanced_sampler: bool = False
    amp: bool = True  # CUDA only
    deterministic: bool = True
    resume: bool = False
    cache_dir: str | None = None
    cache_size: int = 256
    cache_context: float = 1.15
    augment: bool = True
    # Augmentation strengths (applied before the canonical crop).
    crop_jitter: float = 0.10
    crop_scale: float = 0.10
    rotation_deg: float = 8.0
    brightness: float = 0.2
    contrast: float = 0.2
    saturation: float = 0.1
    hue: float = 0.02
    white_balance: float = 0.0  # per-channel gain ±; e.g. 0.12 for studio→phone
    blur_p: float = 0.0
    jpeg_p: float = 0.0
    noise_p: float = 0.0
    bg_replace_p: float = 0.0  # studio datasets with a uniform background only

    @classmethod
    def from_dict(cls, d: dict) -> TrainConfig:
        known = {f.name for f in fields(cls)}
        unknown = sorted(set(d) - known)
        if unknown:
            raise ValueError(f"unknown training options: {unknown}")
        return cls(**d)


def _torch():
    try:
        import torch  # noqa: F401
        import torchvision  # noqa: F401
    except ImportError as e:  # pragma: no cover
        raise SystemExit("Training needs a torch extra: uv sync --extra cpu (or cu132 / cu126)") from e
    import torch

    return torch


def pick_device(name: str) -> str:
    torch = _torch()
    if name != "auto":
        return name
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def auto_workers(device: str) -> int:
    n = os.cpu_count() or 1
    return max(0, min(8, n - 1)) if device == "cuda" else max(0, min(4, n // 2))


def seed_everything(seed: int, deterministic: bool = True) -> None:
    torch = _torch()
    random.seed(seed)
    np.random.seed(seed)  # noqa: NPY002 — seeds any third-party code still using the global RNG
    torch.manual_seed(seed)
    torch.use_deterministic_algorithms(deterministic, warn_only=True)
    if torch.backends.cudnn.is_available():
        torch.backends.cudnn.benchmark = not deterministic


def build_model(num_classes: int, pretrained: bool = False, backbone: str = "mobilenet_v3_small"):
    torch = _torch()
    import torchvision.models as tvm

    if backbone not in BACKBONES:
        raise ValueError(f"backbone must be one of {BACKBONES}")
    # Pretrained weights are torchvision's ImageNet checkpoints (BSD-3; downloaded on demand).
    factory = {
        "mobilenet_v3_small": (tvm.mobilenet_v3_small, tvm.MobileNet_V3_Small_Weights.IMAGENET1K_V1),
        "mobilenet_v3_large": (tvm.mobilenet_v3_large, tvm.MobileNet_V3_Large_Weights.IMAGENET1K_V2),
        "efficientnet_b0": (tvm.efficientnet_b0, tvm.EfficientNet_B0_Weights.IMAGENET1K_V1),
    }
    fn, weights = factory[backbone]
    model = fn(weights=weights if pretrained else None)
    last = model.classifier[-1]
    model.classifier[-1] = torch.nn.Linear(last.in_features, num_classes)
    if not pretrained and backbone.startswith("mobilenet"):
        # torchvision's MobileNetV3 uses BatchNorm momentum 0.01, tuned for long ImageNet
        # runs. From scratch on small datasets the eval-mode running statistics never catch
        # up and the network predicts a constant. 0.1 (PyTorch's default) fixes that.
        for m in model.modules():
            if isinstance(m, torch.nn.BatchNorm2d):
                m.momentum = 0.1
    return model


def sample_crop(s: Sample, w: int, h: int) -> dict:
    return s.crop if s.crop else default_crop(w, h)


def _jitter_crop(crop: dict, w: int, h: int, rng: random.Random, jitter: float, scale: float) -> dict:
    side = crop["width"] * (1 + rng.uniform(-scale, scale))
    side = int(round(min(max(side, min(32, w, h)), min(w, h))))
    cx = crop["x"] + crop["width"] / 2 + rng.uniform(-jitter, jitter) * crop["width"]
    cy = crop["y"] + crop["height"] / 2 + rng.uniform(-jitter, jitter) * crop["height"]
    x = int(round(min(max(cx - side / 2, 0), w - side)))
    y = int(round(min(max(cy - side / 2, 0), h - side)))
    return {"x": x, "y": y, "width": side, "height": side}


# --------------------------------------------------------------------------- cache


def _context_region(rgb: np.ndarray, crop: dict, context: float) -> np.ndarray:
    """Square region of side crop*context centred on the crop, edge-padded if needed."""
    h, w = rgb.shape[:2]
    side = int(round(crop["width"] * context))
    cx, cy = crop["x"] + crop["width"] / 2, crop["y"] + crop["height"] / 2
    x0, y0 = int(round(cx - side / 2)), int(round(cy - side / 2))
    pad = max(0, -x0, -y0, x0 + side - w, y0 + side - h)
    if pad:
        rgb = np.pad(rgb, ((pad, pad), (pad, pad), (0, 0)), mode="edge")
        x0, y0 = x0 + pad, y0 + pad
    return rgb[y0 : y0 + side, x0 : x0 + side]


def _canonical_resize_u8(region: np.ndarray, size: int) -> np.ndarray:
    planes = np.ascontiguousarray(region.transpose(2, 0, 1), dtype=np.float64)
    out = bilinear_resize(box_downsample(planes, size, size), size, size)
    return np.ascontiguousarray(np.clip(np.rint(out), 0, 255).astype(np.uint8).transpose(1, 2, 0))


class ImageCache:
    """Crop-context regions resized once to ``size``² uint8 and stored as .npy files."""

    def __init__(self, root: str | Path, size: int, context: float):
        self.root, self.size, self.context = Path(root), size, context
        self.root.mkdir(parents=True, exist_ok=True)

    def path(self, manifest: Manifest, s: Sample) -> Path:
        key = f"{s.image_path}|{s.crop}|{self.size}|{self.context}|{manifest.root.resolve()}"
        return self.root / f"{hashlib.sha1(key.encode()).hexdigest()}.npy"

    def get(self, manifest: Manifest, s: Sample) -> np.ndarray:
        p = self.path(manifest, s)
        if p.is_file():
            return np.load(p)
        rgb = load_image_srgb(manifest.resolve(s))
        crop = sample_crop(s, rgb.shape[1], rgb.shape[0])
        arr = _canonical_resize_u8(_context_region(rgb, crop, self.context), self.size)
        tmp = p.with_suffix(f".{os.getpid()}.tmp.npy")
        np.save(tmp, arr)
        tmp.replace(p)
        return arr

    def inner_crop(self) -> dict:
        side = int(round(self.size / self.context))
        off = (self.size - side) // 2
        return {"x": off, "y": off, "width": side, "height": side}


# --------------------------------------------------------------------------- augmentation


def _procedural_background(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    c1, c2 = rng.uniform(20, 235, 3), rng.uniform(20, 235, 3)
    t = np.linspace(0, 1, h)[:, None, None] if rng.random() < 0.5 else np.linspace(0, 1, w)[None, :, None]
    bg = c1 * (1 - t) + c2 * t
    bg = np.broadcast_to(bg, (h, w, 3)).copy()
    bg += rng.normal(0, rng.uniform(2, 18), (h, w, 1))  # texture
    return np.clip(bg, 0, 255)


def replace_background(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Swap a uniform studio background for a random one (fruit mask by border colour)."""
    f = rgb.astype(np.float32)
    border = np.concatenate([f[0], f[-1], f[:, 0], f[:, -1]])
    bg_col = np.median(border, axis=0)
    fg = np.sqrt(((f - bg_col) ** 2).sum(axis=2)) > 40.0
    if not 0.05 < fg.mean() < 0.9:
        return rgb
    from PIL import Image, ImageFilter

    mask = Image.fromarray((fg * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5))
    m = np.asarray(mask, dtype=np.float32)[..., None] / 255
    new = _procedural_background(*rgb.shape[:2], rng)
    return np.clip(f * m + new * (1 - m), 0, 255).astype(np.uint8)


class Augmenter:
    def __init__(self, cfg: TrainConfig):
        from torchvision.transforms import v2 as T

        self.cfg = cfg
        self.color = T.ColorJitter(cfg.brightness, cfg.contrast, cfg.saturation, cfg.hue)
        self.rotate = T.RandomRotation(cfg.rotation_deg)

    def __call__(self, rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
        from PIL import Image, ImageFilter

        c = self.cfg
        if c.bg_replace_p and rng.random() < c.bg_replace_p:
            rgb = replace_background(rgb, rng)
        im = self.rotate(self.color(Image.fromarray(rgb)))
        if c.blur_p and rng.random() < c.blur_p:
            im = im.filter(ImageFilter.GaussianBlur(float(rng.uniform(0.3, 1.6))))
        if c.jpeg_p and rng.random() < c.jpeg_p:
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=int(rng.integers(35, 92)))
            buf.seek(0)
            im = Image.open(buf).convert("RGB")
        out = np.asarray(im, dtype=np.float32)
        if c.white_balance:
            out = out * rng.uniform(1 - c.white_balance, 1 + c.white_balance, 3)
        if c.noise_p and rng.random() < c.noise_p:
            out = out + rng.normal(0, rng.uniform(2, 8), out.shape)
        return np.clip(out, 0, 255).astype(np.uint8)


class ManifestDataset:
    """Map-style dataset yielding (float32 [3,H,W] tensor, class index)."""

    def __init__(
        self,
        manifest: Manifest,
        samples: list[Sample],
        spec: PreprocessSpec,
        cfg: TrainConfig,
        train: bool,
        cache: ImageCache | None = None,
    ):
        self.manifest = manifest
        self.samples = samples
        self.spec = spec
        self.cfg = cfg
        self.train = train
        self.cache = cache
        self.class_index = {c: i for i, c in enumerate(manifest.labels.ids)}
        self._aug = Augmenter(cfg) if train and cfg.augment else None

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, i: int):
        torch = _torch()
        s = self.samples[i]
        if self.cache is not None:
            rgb = self.cache.get(self.manifest, s)
            crop = self.cache.inner_crop()
        else:
            rgb = load_image_srgb(self.manifest.resolve(s))
            crop = sample_crop(s, rgb.shape[1], rgb.shape[0])
        h, w = rgb.shape[:2]
        if self._aug is not None:
            seed = int(torch.randint(0, 2**31, ()).item())
            rng = np.random.default_rng(seed)
            rgb = self._aug(rgb, rng)
            crop = _jitter_crop(crop, w, h, random.Random(seed), self.cfg.crop_jitter, self.cfg.crop_scale)
        x = preprocess(rgb, crop, self.spec)
        return torch.from_numpy(x), self.class_index[s.label]


def _git_sha() -> str | None:
    try:
        return subprocess.run(
            ["git", "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            cwd=Path(__file__).parent,
            encoding="utf-8",
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def env_versions(device: str | None = None) -> dict:
    torch = _torch()
    import onnx
    import onnxruntime
    import torchvision

    info = {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "numpy": np.__version__,
        "torch": torch.__version__,
        "torchvision": torchvision.__version__,
        "onnx": onnx.__version__,
        "onnxruntime": onnxruntime.__version__,
        "cuda": torch.version.cuda,
    }
    if device == "cuda" and torch.cuda.is_available():
        info["gpu"] = torch.cuda.get_device_name(0)
    return info


def evaluate_logits(model, loader, device: str, channels_last: bool = False) -> tuple[np.ndarray, np.ndarray]:
    torch = _torch()
    model.eval()
    all_logits, all_y = [], []
    with torch.no_grad():
        for x, y in loader:
            x = x.to(device)
            if channels_last:
                x = x.contiguous(memory_format=torch.channels_last)
            all_logits.append(model(x).float().cpu().numpy())
            all_y.append(y.numpy())
    return np.concatenate(all_logits), np.concatenate(all_y)


def train(cfg: TrainConfig) -> Path:
    if cfg.fixed_epochs is not None and not 1 <= cfg.fixed_epochs <= cfg.epochs:
        raise ValueError("fixed_epochs must be between 1 and epochs")
    torch = _torch()
    seed_everything(cfg.seed, cfg.deterministic)
    out = Path(cfg.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    manifest = load_manifest(cfg.manifest)
    leaks = leakage_problems(manifest)
    if leaks:
        raise SystemExit("Refusing to train on a leaky/unsplit manifest:\n" + "\n".join(leaks))
    train_s, val_s = manifest.by_split("train"), manifest.by_split("val")
    if cfg.max_samples:
        rng = random.Random(cfg.seed)
        train_s = rng.sample(train_s, min(cfg.max_samples, len(train_s)))
        val_s = rng.sample(val_s, min(max(cfg.max_samples // 4, 8), len(val_s)))
    if not train_s or not val_s:
        raise SystemExit("train and val splits must both be non-empty")

    n_classes = len(manifest.labels.ids)
    spec = PreprocessSpec(cfg.input_size, cfg.input_size, IMAGENET_MEAN, IMAGENET_STD)
    device = pick_device(cfg.device)
    workers = auto_workers(device) if cfg.workers == "auto" else int(cfg.workers)
    use_amp = bool(cfg.amp and device == "cuda")
    channels_last = device == "cuda"
    cache = ImageCache(cfg.cache_dir, cfg.cache_size, cfg.cache_context) if cfg.cache_dir else None
    g = torch.Generator().manual_seed(cfg.seed)
    labels_train = np.array([manifest.labels.ids.index(s.label) for s in train_s])
    counts = np.bincount(labels_train, minlength=n_classes)

    def loader(samples, is_train):
        ds = ManifestDataset(manifest, samples, spec, cfg, train=is_train, cache=cache)
        sampler = None
        if is_train and cfg.balanced_sampler:
            w = 1.0 / np.maximum(counts[labels_train], 1)
            sampler = torch.utils.data.WeightedRandomSampler(
                torch.as_tensor(w, dtype=torch.double), len(samples), replacement=True, generator=g
            )
        return torch.utils.data.DataLoader(
            ds,
            batch_size=cfg.batch_size,
            shuffle=is_train and sampler is None,
            sampler=sampler,
            num_workers=workers,
            persistent_workers=workers > 0,
            pin_memory=device == "cuda",
            generator=g if is_train and sampler is None else None,
            drop_last=is_train and len(samples) > cfg.batch_size,
        )

    train_dl, val_dl = loader(train_s, True), loader(val_s, False)
    model = build_model(n_classes, cfg.pretrained, cfg.backbone).to(device)
    if channels_last:
        model = model.to(memory_format=torch.channels_last)

    weight = None
    if cfg.class_weighted and not cfg.balanced_sampler:
        w = np.where(counts > 0, counts.sum() / np.maximum(counts, 1) / n_classes, 0.0)
        weight = torch.tensor(w, dtype=torch.float32, device=device)
    loss_fn = torch.nn.CrossEntropyLoss(weight=weight, label_smoothing=cfg.label_smoothing)
    opt = torch.optim.AdamW(model.parameters(), lr=cfg.lr, weight_decay=cfg.weight_decay)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(cfg.epochs, 1))
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    history, best_f1, best_epoch, stale, start_epoch = [], -math.inf, -1, 0, 0
    last_path = out / "last.pt"
    if cfg.resume and last_path.is_file():
        st = torch.load(last_path, map_location=device, weights_only=False)
        model.load_state_dict(st["model"])
        opt.load_state_dict(st["opt"])
        sched.load_state_dict(st["sched"])
        scaler.load_state_dict(st["scaler"])
        history, best_f1, best_epoch, stale = st["history"], st["best_f1"], st["best_epoch"], st["stale"]
        start_epoch = st["epoch"]
        print(f"resumed from epoch {start_epoch}")

    t_start = time.time()
    stop_reason = "completed"
    for epoch in range(start_epoch, cfg.fixed_epochs or cfg.epochs):
        t0 = time.time()
        model.train()
        total, n = 0.0, 0
        for x, y in train_dl:
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            if channels_last:
                x = x.contiguous(memory_format=torch.channels_last)
            opt.zero_grad(set_to_none=True)
            with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=use_amp):
                loss = loss_fn(model(x), y)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            total += loss.item() * len(y)
            n += len(y)
        sched.step()
        logits, y_val = evaluate_logits(model, val_dl, device, channels_last)
        m = confusion(y_val, logits.argmax(1), n_classes)
        f1 = macro(per_class(m)["f1"])
        f1_score = f1 if not math.isnan(f1) else 0.0
        history.append(
            {
                "epoch": epoch + 1,
                "train_loss": total / max(n, 1),
                "val_accuracy": accuracy(m),
                "val_macro_f1": f1,
                "seconds": round(time.time() - t0, 2),
            }
        )
        print(json.dumps(history[-1]), flush=True)
        if f1_score > best_f1:
            best_f1, best_epoch, stale = f1_score, epoch + 1, 0
            torch.save(
                {
                    "state_dict": model.state_dict(),
                    "classes": manifest.labels.classes(),
                    "input_size": cfg.input_size,
                    "mean": IMAGENET_MEAN,
                    "std": IMAGENET_STD,
                    "task": manifest.labels.task,
                    "backbone": cfg.backbone,
                },
                out / "best.pt",
            )
            np.savez(out / "val_logits.npz", logits=logits, labels=y_val)
        else:
            stale += 1
        torch.save(
            {
                "model": model.state_dict(),
                "opt": opt.state_dict(),
                "sched": sched.state_dict(),
                "scaler": scaler.state_dict(),
                "history": history,
                "best_f1": best_f1,
                "best_epoch": best_epoch,
                "stale": stale,
                "epoch": epoch + 1,
            },
            last_path,
        )
        if stale >= cfg.patience:
            stop_reason = f"early stopping at epoch {epoch + 1}"
            break
        if cfg.max_minutes and (time.time() - t_start) / 60 > cfg.max_minutes:
            stop_reason = f"time budget {cfg.max_minutes} min reached at epoch {epoch + 1}"
            break
    print(stop_reason)

    (out / "config.json").write_text(json.dumps(asdict(cfg), indent=2) + "\n", encoding="utf-8")
    (out / "metrics.json").write_text(
        json.dumps(
            {
                "history": history,
                "best_epoch": best_epoch,
                "best_val_macro_f1": best_f1,
                "stop_reason": stop_reason,
                "train_seconds": round(time.time() - t_start, 1),
                "note": "Validation metrics guide training only; they are not test results.",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (out / "run.json").write_text(
        json.dumps(
            {
                "git_sha": _git_sha(),
                "manifest": str(Path(cfg.manifest).resolve()),
                "manifest_sha256": manifest.sha256(),
                "label_task": manifest.labels.task,
                "classes": manifest.labels.classes(),
                "backbone": cfg.backbone,
                "pretrained": cfg.pretrained,
                "train_samples": len(train_s),
                "val_samples": len(val_s),
                "device": device,
                "workers": workers,
                "amp": use_amp,
                "env": env_versions(device),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return out
