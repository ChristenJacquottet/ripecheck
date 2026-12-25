"""Lightweight single-class avocado detector architecture, training, ONNX & Core ML export.

Pure PyTorch + torchvision (no Ultralytics or non-OSS dependencies). Exports static
opset-17 ONNX (``detector.onnx``) and FLOAT32 Core ML ML Program
(``RipeCheckDetector.mlpackage``) outputting standard YOLO-nano ``[1, 5, N]``
(``cx, cy, w, h, conf`` in letterboxed input pixels) so deterministic NMS and square
auto-crop run identically across Python, Web, and iOS.
"""

from __future__ import annotations

import json
import math
import random
import shutil
import sys
import time
import warnings
from dataclasses import asdict, dataclass, fields
from pathlib import Path
from typing import Any

import numpy as np

from .contract import ContractError, sha256_file
from .detector import (
    LetterboxParams,
    decode_detections,
    letterbox_box,
    letterbox_preprocess,
    select_avocado_detection,
)
from .detector_contract import (
    DEFAULT_CONFIDENCE_THRESHOLD,
    DEFAULT_CROP_PADDING_FRACTION,
    DEFAULT_INPUT_SIZE,
    DEFAULT_LETTERBOX_PAD_VALUE,
    DEFAULT_MAX_BOX_FRACTION,
    DEFAULT_MIN_BOX_FRACTION,
    DEFAULT_NMS_IOU_THRESHOLD,
    DETECTOR_COREML_PACKAGE_FILENAME,
    DETECTOR_COREML_PARITY_FILENAME,
    DETECTOR_ONNX_FILENAME,
    build_detector_metadata,
    load_detector_dir,
    write_detector_metadata,
)
from .detector_data import DetectorManifest, DetectorSample, detector_leakage_problems, load_detector_manifest
from .export_coreml import (
    DEFAULT_DEPLOYMENT_TARGET,
    DEFAULT_PRECISION,
    CoreMLExportError,
    hash_mlpackage,
    import_coremltools,
    resolve_deployment_target,
)
from .preprocess import load_image_srgb
from .train import _git_sha, env_versions, pick_device, seed_everything

DETECTOR_BACKBONES = ("mobilenet_v3_small", "tiny_conv")
DETECTOR_STRIDES = (8, 16, 32)
DETECTOR_PARITY_ATOL = 1e-4


@dataclass
class DetectorTrainConfig:
    manifest: str
    out_dir: str
    backbone: str = "mobilenet_v3_small"
    input_size: int = DEFAULT_INPUT_SIZE
    pad_value: int = DEFAULT_LETTERBOX_PAD_VALUE
    epochs: int = 30
    batch_size: int = 16
    lr: float = 1e-3
    weight_decay: float = 1e-4
    pretrained: bool = False
    device: str = "auto"
    seed: int = 1234
    patience: int = 8
    workers: int = 0
    max_samples: int | None = None
    augment: bool = True
    hflip_p: float = 0.5
    brightness: float = 0.2
    contrast: float = 0.2
    white_balance: float = 0.12
    fpn_channels: int = 64
    deterministic: bool = True

    @classmethod
    def from_dict(cls, d: dict) -> DetectorTrainConfig:
        known = {f.name for f in fields(cls)}
        unknown = sorted(set(d) - known)
        if unknown:
            raise ValueError(f"unknown detector training options: {unknown}")
        return cls(**d)


def _import_onnxruntime():
    if sys.platform == "win32":
        # Ensure up-to-date msvcp140/vcomp140 is loaded before onnxruntime under Windows Conda Python.
        import sklearn._distributor_init  # noqa: F401
    import onnxruntime as ort

    return ort


def _torch():
    try:
        import torch  # noqa: F401
        import torchvision  # noqa: F401
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("Detector training needs a torch extra: uv sync --extra cpu (or cu132 / cu126)") from exc
    import torch

    return torch


def build_detector_model(
    *,
    backbone: str = "mobilenet_v3_small",
    input_size: int = DEFAULT_INPUT_SIZE,
    pretrained: bool = False,
    fpn_channels: int = 64,
):
    """Build pure-PyTorch ``TinyAvocadoDetector`` emitting static ``[B, 5, N]`` detections."""
    torch = _torch()
    import torch.nn as nn
    import torch.nn.functional as F
    import torchvision.models as tvm

    if backbone not in DETECTOR_BACKBONES:
        raise ValueError(f"backbone must be one of {DETECTOR_BACKBONES}, got {backbone!r}")
    if input_size < 64 or input_size > 1024 or input_size % 32 != 0:
        raise ValueError(f"input_size must be a multiple of 32 in [64, 1024], got {input_size!r}")

    class ConvBNAct(nn.Module):
        def __init__(self, c_in: int, c_out: int, k: int = 3, s: int = 1, p: int | None = None, g: int = 1):
            super().__init__()
            self.conv = nn.Conv2d(c_in, c_out, k, stride=s, padding=k // 2 if p is None else p, groups=g, bias=False)
            self.bn = nn.BatchNorm2d(c_out)
            self.act = nn.ReLU(inplace=True)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return self.act(self.bn(self.conv(x)))

    class DepthwiseSepConv(nn.Module):
        def __init__(self, c_in: int, c_out: int, s: int = 1):
            super().__init__()
            self.dw = ConvBNAct(c_in, c_in, k=3, s=s, g=c_in)
            self.pw = ConvBNAct(c_in, c_out, k=1, s=1, p=0)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return self.pw(self.dw(x))

    class TinyConvBackbone(nn.Module):
        def __init__(self):
            super().__init__()
            self.stem = ConvBNAct(3, 16, k=3, s=2)  # /2
            self.s4 = DepthwiseSepConv(16, 24, s=2)  # /4
            self.s8 = nn.Sequential(DepthwiseSepConv(24, 32, s=2), DepthwiseSepConv(32, 32, s=1))  # /8
            self.s16 = nn.Sequential(DepthwiseSepConv(32, 48, s=2), DepthwiseSepConv(48, 48, s=1))  # /16
            self.s32 = nn.Sequential(DepthwiseSepConv(48, 64, s=2), DepthwiseSepConv(64, 64, s=1))  # /32
            self.out_channels = (32, 48, 64)

        def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
            x = self.s4(self.stem(x))
            c3 = self.s8(x)
            c4 = self.s16(c3)
            c5 = self.s32(c4)
            return c3, c4, c5

    class MobileNetV3SmallBackbone(nn.Module):
        def __init__(self, use_pretrained: bool):
            super().__init__()
            weights = tvm.MobileNet_V3_Small_Weights.IMAGENET1K_V1 if use_pretrained else None
            feats = tvm.mobilenet_v3_small(weights=weights).features
            self.stage3 = nn.Sequential(*list(feats[:4]))  # /8 -> 24 ch
            self.stage4 = nn.Sequential(*list(feats[4:9]))  # /16 -> 48 ch
            self.stage5 = nn.Sequential(*list(feats[9:]))  # /32 -> 576 ch
            self.out_channels = (24, 48, 576)
            if not use_pretrained:
                for m in self.modules():
                    if isinstance(m, nn.BatchNorm2d):
                        m.momentum = 0.1

        def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
            c3 = self.stage3(x)
            c4 = self.stage4(c3)
            c5 = self.stage5(c4)
            return c3, c4, c5

    class DecoupledHead(nn.Module):
        def __init__(self, ch: int):
            super().__init__()
            self.box_tower = DepthwiseSepConv(ch, ch, s=1)
            self.obj_tower = DepthwiseSepConv(ch, ch, s=1)
            self.box_pred = nn.Conv2d(ch, 4, kernel_size=1)
            self.obj_pred = nn.Conv2d(ch, 1, kernel_size=1)
            # RetinaNet/FCOS prior bias (p=0.01) stabilizes early background suppression.
            nn.init.constant_(self.obj_pred.bias, -math.log((1.0 - 0.01) / 0.01))

        def forward(self, feat: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
            return self.box_pred(self.box_tower(feat)), self.obj_pred(self.obj_tower(feat))

    class TinyAvocadoDetector(nn.Module):
        def __init__(self, bb_name: str, size: int, use_pretrained: bool, fpn_ch: int):
            super().__init__()
            self.backbone_name = bb_name
            self.input_size = int(size)
            self.fpn_channels = int(fpn_ch)
            self.strides = DETECTOR_STRIDES

            self.backbone = (
                MobileNetV3SmallBackbone(use_pretrained) if bb_name == "mobilenet_v3_small" else TinyConvBackbone()
            )
            c3_ch, c4_ch, c5_ch = self.backbone.out_channels
            self.lat5 = ConvBNAct(c5_ch, fpn_ch, k=1, s=1, p=0)
            self.lat4 = ConvBNAct(c4_ch, fpn_ch, k=1, s=1, p=0)
            self.lat3 = ConvBNAct(c3_ch, fpn_ch, k=1, s=1, p=0)
            self.smooth4 = DepthwiseSepConv(fpn_ch, fpn_ch, s=1)
            self.smooth3 = DepthwiseSepConv(fpn_ch, fpn_ch, s=1)

            self.heads = nn.ModuleList([DecoupledHead(fpn_ch) for _ in DETECTOR_STRIDES])

            # Precompute constant grid tensors for clean static ONNX opset-17 & Core ML tracing.
            for idx, stride in enumerate(DETECTOR_STRIDES):
                gh = self.input_size // stride
                gw = self.input_size // stride
                ys, xs = torch.meshgrid(
                    torch.arange(gh, dtype=torch.float32),
                    torch.arange(gw, dtype=torch.float32),
                    indexing="ij",
                )
                self.register_buffer(f"grid_x_{idx}", xs.reshape(1, gh * gw), persistent=False)
                self.register_buffer(f"grid_y_{idx}", ys.reshape(1, gh * gw), persistent=False)

        def forward_raw(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
            """Return ``(boxes_cxcywh [B, 4, N], obj_logits [B, 1, N])`` for training loss."""
            c3, c4, c5 = self.backbone(x)
            p5 = self.lat5(c5)
            p4 = self.smooth4(self.lat4(c4) + F.interpolate(p5, scale_factor=2.0, mode="nearest"))
            p3 = self.smooth3(self.lat3(c3) + F.interpolate(p4, scale_factor=2.0, mode="nearest"))

            boxes_all = []
            logits_all = []
            size_f = float(self.input_size)
            for idx, (feat, stride) in enumerate(zip((p3, p4, p5), self.strides, strict=True)):
                raw_box, raw_obj = self.heads[idx](feat)
                b = raw_box.shape[0]
                raw_box = raw_box.reshape(b, 4, -1)
                raw_obj = raw_obj.reshape(b, 1, -1)
                gx = getattr(self, f"grid_x_{idx}")
                gy = getattr(self, f"grid_y_{idx}")

                cx = torch.clamp((gx + torch.sigmoid(raw_box[:, 0, :]) * 2.0 - 0.5) * float(stride), 0.0, size_f)
                cy = torch.clamp((gy + torch.sigmoid(raw_box[:, 1, :]) * 2.0 - 0.5) * float(stride), 0.0, size_f)
                bw = torch.sigmoid(raw_box[:, 2, :]) * size_f
                bh = torch.sigmoid(raw_box[:, 3, :]) * size_f
                boxes_all.append(torch.stack((cx, cy, bw, bh), dim=1))
                logits_all.append(raw_obj)

            return torch.cat(boxes_all, dim=2), torch.cat(logits_all, dim=2)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            """Return ``[B, 5, N]`` detections: ``[cx, cy, w, h, conf]`` in letterboxed input pixels."""
            boxes, obj_logits = self.forward_raw(x)
            conf = torch.sigmoid(obj_logits)
            return torch.cat((boxes, conf), dim=1)

    return TinyAvocadoDetector(backbone, input_size, pretrained, fpn_channels)


# --------------------------------------------------------------------------- loss & targets


def _giou_loss(pred_cxcywh, target_cxcywh):
    torch = _torch()
    px1 = pred_cxcywh[:, 0] - pred_cxcywh[:, 2] * 0.5
    py1 = pred_cxcywh[:, 1] - pred_cxcywh[:, 3] * 0.5
    px2 = pred_cxcywh[:, 0] + pred_cxcywh[:, 2] * 0.5
    py2 = pred_cxcywh[:, 1] + pred_cxcywh[:, 3] * 0.5

    tx1 = target_cxcywh[:, 0] - target_cxcywh[:, 2] * 0.5
    ty1 = target_cxcywh[:, 1] - target_cxcywh[:, 3] * 0.5
    tx2 = target_cxcywh[:, 0] + target_cxcywh[:, 2] * 0.5
    ty2 = target_cxcywh[:, 1] + target_cxcywh[:, 3] * 0.5

    ix1 = torch.maximum(px1, tx1)
    iy1 = torch.maximum(py1, ty1)
    ix2 = torch.minimum(px2, tx2)
    iy2 = torch.minimum(py2, ty2)
    inter = torch.clamp(ix2 - ix1, min=0.0) * torch.clamp(iy2 - iy1, min=0.0)

    area_p = torch.clamp(px2 - px1, min=0.0) * torch.clamp(py2 - py1, min=0.0)
    area_t = torch.clamp(tx2 - tx1, min=0.0) * torch.clamp(ty2 - ty1, min=0.0)
    union = area_p + area_t - inter + 1e-7
    iou = inter / union

    cx1 = torch.minimum(px1, tx1)
    cy1 = torch.minimum(py1, ty1)
    cx2 = torch.maximum(px2, tx2)
    cy2 = torch.maximum(py2, ty2)
    c_area = torch.clamp(cx2 - cx1, min=0.0) * torch.clamp(cy2 - cy1, min=0.0) + 1e-7
    giou = iou - (c_area - union) / c_area
    return (1.0 - giou).mean()


def _assign_batch_targets(
    batch_boxes: list[list[tuple[float, float, float, float]]],
    input_size: int,
    device: str,
):
    torch = _torch()
    grid_shapes = [(input_size // s, input_size // s) for s in DETECTOR_STRIDES]
    offsets = []
    acc = 0
    for gh, gw in grid_shapes:
        offsets.append(acc)
        acc += gh * gw
    total_n = acc
    b = len(batch_boxes)

    obj_target = torch.zeros((b, 1, total_n), dtype=torch.float32, device=device)
    box_target = torch.zeros((b, 4, total_n), dtype=torch.float32, device=device)
    pos_mask = torch.zeros((b, total_n), dtype=torch.bool, device=device)

    for bi, boxes in enumerate(batch_boxes):
        for x1, y1, x2, y2 in boxes:
            bw = x2 - x1
            bh = y2 - y1
            if bw <= 1.0 or bh <= 1.0:
                continue
            cx = (x1 + x2) * 0.5
            cy = (y1 + y2) * 0.5
            rel_max = max(bw, bh) / float(input_size)
            level = 0 if rel_max < 0.22 else 1 if rel_max < 0.48 else 2
            stride = DETECTOR_STRIDES[level]
            gh, gw = grid_shapes[level]
            gx = max(0, min(gw - 1, int(cx // stride)))
            gy = max(0, min(gh - 1, int(cy // stride)))
            cell_idx = offsets[level] + gy * gw + gx
            obj_target[bi, 0, cell_idx] = 1.0
            box_target[bi, 0, cell_idx] = cx
            box_target[bi, 1, cell_idx] = cy
            box_target[bi, 2, cell_idx] = bw
            box_target[bi, 3, cell_idx] = bh
            pos_mask[bi, cell_idx] = True

    return obj_target, box_target, pos_mask


def compute_detector_loss(
    pred_boxes,
    obj_logits,
    batch_boxes: list[list[tuple[float, float, float, float]]],
    input_size: int,
):
    """Binary focal objectness loss (handles hard-negative frames cleanly) + GIoU + L1 box loss."""
    torch = _torch()
    import torch.nn.functional as F

    device = obj_logits.device
    obj_target, box_target, pos_mask = _assign_batch_targets(batch_boxes, input_size, str(device))

    bce = F.binary_cross_entropy_with_logits(obj_logits, obj_target, reduction="none")
    prob = torch.sigmoid(obj_logits)
    pt = torch.where(obj_target > 0.5, prob, 1.0 - prob)
    alpha_t = torch.where(obj_target > 0.5, 0.75, 0.25)
    focal = alpha_t * ((1.0 - pt) ** 2.0) * bce
    num_pos = int(pos_mask.sum().item())
    # Keep a non-zero normalizer on all-negative batches so hard-negative frames actively suppress FPs.
    obj_loss = focal.sum() / float(max(num_pos, obj_logits.shape[0]))

    if num_pos > 0:
        # [B, 4, N] -> [B, N, 4] masked by [B, N]
        p_pos = pred_boxes.permute(0, 2, 1)[pos_mask]
        t_pos = box_target.permute(0, 2, 1)[pos_mask]
        giou_l = _giou_loss(p_pos, t_pos)
        l1_l = F.l1_loss(p_pos / float(input_size), t_pos / float(input_size))
        box_loss = giou_l + 2.0 * l1_l
    else:
        box_loss = obj_logits.new_tensor(0.0)

    return obj_loss + 2.5 * box_loss, float(obj_loss.item()), float(box_loss.item())


# --------------------------------------------------------------------------- dataset & augmentation


def _augment_detector_image(
    rgb: np.ndarray,
    boxes: list[tuple[float, float, float, float]],
    cfg: DetectorTrainConfig,
    rng: np.random.Generator,
) -> tuple[np.ndarray, list[tuple[float, float, float, float]]]:
    h, w = rgb.shape[:2]
    out = rgb.astype(np.float32)
    aug_boxes = list(boxes)

    if cfg.hflip_p > 0 and rng.random() < cfg.hflip_p:
        out = out[:, ::-1, :].copy()
        aug_boxes = [(float(w) - x2, y1, float(w) - x1, y2) for x1, y1, x2, y2 in aug_boxes]

    if cfg.brightness > 0:
        gain = float(rng.uniform(1.0 - cfg.brightness, 1.0 + cfg.brightness))
        out = out * gain
    if cfg.contrast > 0:
        mean = out.mean(axis=(0, 1), keepdims=True)
        cf = float(rng.uniform(1.0 - cfg.contrast, 1.0 + cfg.contrast))
        out = (out - mean) * cf + mean
    if cfg.white_balance > 0:
        wb = rng.uniform(1.0 - cfg.white_balance, 1.0 + cfg.white_balance, size=(1, 1, 3)).astype(np.float32)
        out = out * wb

    return np.clip(out, 0.0, 255.0).astype(np.uint8), aug_boxes


class DetectorTorchDataset:
    """Yields ``(float32 [3, S, S], letterboxed_boxes_xyxy, sample_id, params)``."""

    def __init__(
        self,
        manifest: DetectorManifest,
        samples: list[DetectorSample],
        cfg: DetectorTrainConfig,
        *,
        is_train: bool,
    ):
        self.manifest = manifest
        self.samples = samples
        self.cfg = cfg
        self.is_train = is_train

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int):
        torch = _torch()
        s = self.samples[idx]
        rgb = load_image_srgb(self.manifest.resolve(s))
        boxes = list(s.boxes)
        if self.is_train and self.cfg.augment:
            seed = int(torch.randint(0, 2**31, ()).item())
            rgb, boxes = _augment_detector_image(rgb, boxes, self.cfg, np.random.default_rng(seed))
        tensor, params = letterbox_preprocess(rgb, self.cfg.input_size, pad=self.cfg.pad_value)
        lb_boxes = [letterbox_box(b, params) for b in boxes]
        return torch.from_numpy(tensor), lb_boxes, s, params


def _collate_detector(batch):
    torch = _torch()
    xs = torch.stack([item[0] for item in batch], dim=0)
    lb_boxes = [item[1] for item in batch]
    samples = [item[2] for item in batch]
    params = [item[3] for item in batch]
    return xs, lb_boxes, samples, params


def _validate_epoch(
    model, val_samples: list[DetectorSample], manifest: DetectorManifest, cfg: DetectorTrainConfig, device: str
):
    from .detector_gate import compute_detector_metrics

    torch = _torch()
    model.eval()
    gt_by_id: dict[str, list[tuple[float, float, float, float]]] = {}
    neg_cats: dict[str, str | None] = {}
    preds_by_id: dict[str, list] = {}

    with torch.no_grad():
        for s in val_samples:
            rgb = load_image_srgb(manifest.resolve(s))
            tensor, params = letterbox_preprocess(rgb, cfg.input_size, pad=cfg.pad_value)
            raw = model(torch.from_numpy(tensor[None]).to(device)).float().cpu().numpy()
            # Low threshold for AP curve; operating-point recall/FPR use DEFAULT_CONFIDENCE_THRESHOLD.
            dets = decode_detections(
                raw,
                confidence_threshold=0.05,
                nms_iou_threshold=DEFAULT_NMS_IOU_THRESHOLD,
                letterbox=params,
                output_layout="cxcywh_conf_1x5xN",
            )
            gt_by_id[s.sample_id] = list(s.boxes)
            neg_cats[s.sample_id] = s.negative_category if s.is_negative else None
            preds_by_id[s.sample_id] = dets

    return compute_detector_metrics(
        gt_by_id=gt_by_id,
        preds_by_id=preds_by_id,
        neg_categories=neg_cats,
        confidence_threshold=DEFAULT_CONFIDENCE_THRESHOLD,
        image_sizes={s.sample_id: (s.width, s.height) for s in val_samples},
        crop_padding_fraction=DEFAULT_CROP_PADDING_FRACTION,
    )


def train_detector(cfg: DetectorTrainConfig) -> Path:
    """Train ``TinyAvocadoDetector`` on a non-leaky detector manifest (selects on val only)."""
    torch = _torch()
    seed_everything(cfg.seed, cfg.deterministic)
    out = Path(cfg.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    manifest = load_detector_manifest(cfg.manifest)
    leaks = detector_leakage_problems(manifest)
    if leaks:
        raise SystemExit("Refusing to train detector on leaky/unsplit manifest:\n" + "\n".join(leaks))

    train_s = manifest.by_split("train")
    val_s = manifest.by_split("val")
    if cfg.max_samples:
        rng = random.Random(cfg.seed)
        train_s = rng.sample(train_s, min(cfg.max_samples, len(train_s)))
        val_s = rng.sample(val_s, min(max(cfg.max_samples // 3, 4), len(val_s)))
    if not train_s or not val_s:
        raise SystemExit("detector train and val splits must both be non-empty")

    device = pick_device(cfg.device)
    model = build_detector_model(
        backbone=cfg.backbone,
        input_size=cfg.input_size,
        pretrained=cfg.pretrained,
        fpn_channels=cfg.fpn_channels,
    ).to(device)

    g = torch.Generator().manual_seed(cfg.seed)
    train_ds = DetectorTorchDataset(manifest, train_s, cfg, is_train=True)
    train_dl = torch.utils.data.DataLoader(
        train_ds,
        batch_size=min(cfg.batch_size, len(train_s)),
        shuffle=True,
        num_workers=cfg.workers,
        collate_fn=_collate_detector,
        generator=g,
    )

    opt = torch.optim.AdamW(model.parameters(), lr=cfg.lr, weight_decay=cfg.weight_decay)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(cfg.epochs, 1))

    history: list[dict] = []
    best_score = -math.inf
    best_epoch = -1
    stale = 0
    t_start = time.time()
    stop_reason = "completed"

    for epoch in range(cfg.epochs):
        t0 = time.time()
        model.train()
        total_loss = 0.0
        n_batches = 0
        for xs, lb_boxes, _samples, _params in train_dl:
            xs = xs.to(device)
            opt.zero_grad(set_to_none=True)
            pred_boxes, obj_logits = model.forward_raw(xs)
            loss, _ol, _bl = compute_detector_loss(pred_boxes, obj_logits, lb_boxes, cfg.input_size)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=10.0)
            opt.step()
            total_loss += float(loss.item())
            n_batches += 1
        sched.step()

        val_m = _validate_epoch(model, val_s, manifest, cfg, device)
        val_ap50 = val_m["ap50"] if val_m["ap50"] is not None else 0.0
        val_fpr = (
            val_m["false_positive_rate_on_non_avocado"]
            if val_m["false_positive_rate_on_non_avocado"] is not None
            else 0.0
        )
        # Penalize false positives on hard-negative frames alongside AP50.
        score = float(val_ap50) - 0.5 * float(val_fpr)
        row = {
            "epoch": epoch + 1,
            "train_loss": total_loss / max(n_batches, 1),
            "val_ap50": val_m["ap50"],
            "val_recall": val_m["recall"],
            "val_fpr_non_avocado": val_m["false_positive_rate_on_non_avocado"],
            "selection_score": score,
            "seconds": round(time.time() - t0, 2),
        }
        history.append(row)

        if score > best_score or best_epoch == -1:
            best_score = score
            best_epoch = epoch + 1
            stale = 0
            torch.save(
                {
                    "state_dict": model.state_dict(),
                    "backbone": cfg.backbone,
                    "input_size": cfg.input_size,
                    "pad_value": cfg.pad_value,
                    "fpn_channels": cfg.fpn_channels,
                },
                out / "best.pt",
            )
        else:
            stale += 1

        torch.save(
            {
                "state_dict": model.state_dict(),
                "epoch": epoch + 1,
                "best_score": best_score,
                "best_epoch": best_epoch,
            },
            out / "last.pt",
        )
        if stale >= cfg.patience:
            stop_reason = f"early stopping at epoch {epoch + 1}"
            break

    (out / "config.json").write_text(json.dumps(asdict(cfg), indent=2) + "\n", encoding="utf-8")
    (out / "metrics.json").write_text(
        json.dumps(
            {
                "history": history,
                "best_epoch": best_epoch,
                "best_selection_score": best_score,
                "stop_reason": stop_reason,
                "train_seconds": round(time.time() - t_start, 2),
                "note": "Validation metrics guide training only; they are not test or release evidence.",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    _import_onnxruntime()
    (out / "run.json").write_text(
        json.dumps(
            {
                "git_sha": _git_sha(),
                "manifest": str(Path(cfg.manifest).resolve()),
                "manifest_sha256": manifest.sha256(),
                "synthetic": manifest.is_synthetic,
                "backbone": cfg.backbone,
                "input_size": cfg.input_size,
                "pad_value": cfg.pad_value,
                "fpn_channels": cfg.fpn_channels,
                "train_samples": len(train_s),
                "val_samples": len(val_s),
                "device": device,
                "env": env_versions(device),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return out


# --------------------------------------------------------------------------- export (ONNX & Core ML)


def _load_detector_checkpoint(run_dir: Path) -> tuple[Any, dict, dict, str]:
    torch = _torch()
    ckpt_path = run_dir / "best.pt"
    run_path = run_dir / "run.json"
    if not ckpt_path.is_file():
        raise ContractError([f"detector checkpoint not found: {ckpt_path}"])
    if not run_path.is_file():
        raise ContractError([f"detector run metadata not found: {run_path}"])
    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=True)
    run_info = json.loads(run_path.read_text(encoding="utf-8"))
    model = build_detector_model(
        backbone=str(ckpt["backbone"]),
        input_size=int(ckpt["input_size"]),
        pretrained=False,
        fpn_channels=int(ckpt.get("fpn_channels", 64)),
    )
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    return model, ckpt, run_info, sha256_file(ckpt_path)


def _collect_val_parity_inputs(
    manifest: DetectorManifest,
    *,
    input_size: int,
    pad_value: int,
    parity_samples: int,
) -> list[tuple[np.ndarray, LetterboxParams]]:
    val_samples = manifest.by_split("val")
    if not val_samples:
        raise ContractError(
            ["detector export requires validation samples (split == 'val') for parity checks; refusing to use test"]
        )
    out = []
    for s in val_samples[:parity_samples]:
        rgb = load_image_srgb(manifest.resolve(s))
        tensor, params = letterbox_preprocess(rgb, input_size, pad=pad_value)
        out.append((tensor[None], params))
    return out


def verify_detector_raw_parity(
    predict_fn,
    onnx_path: str | Path,
    parity_inputs: list[tuple[np.ndarray, LetterboxParams]],
    *,
    input_name: str = "input",
    output_name: str = "detections",
    confidence_threshold: float = DEFAULT_CONFIDENCE_THRESHOLD,
    nms_iou_threshold: float = DEFAULT_NMS_IOU_THRESHOLD,
    crop_padding_fraction: float = DEFAULT_CROP_PADDING_FRACTION,
    min_box_fraction: float = DEFAULT_MIN_BOX_FRACTION,
    max_box_fraction: float = DEFAULT_MAX_BOX_FRACTION,
    atol: float = DETECTOR_PARITY_ATOL,
) -> dict:
    """Compare candidate predictor raw ``[1, 5, N]`` outputs and final decisions against CPU ONNX Runtime."""
    ort = _import_onnxruntime()

    if not parity_inputs:
        return {"status": "failed", "samples": 0, "pass": False, "reason": "no parity samples"}

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    max_abs_diff = 0.0
    status_agree = 0
    crop_agree = 0

    for x, params in parity_inputs:
        ref_raw = np.asarray(sess.run([output_name], {input_name: x})[0], dtype=np.float32)
        cand_raw = np.asarray(predict_fn(x), dtype=np.float32)
        if ref_raw.shape != cand_raw.shape:
            raise ContractError([f"detector parity shape mismatch: {cand_raw.shape} != {ref_raw.shape}"])
        max_abs_diff = max(max_abs_diff, float(np.abs(cand_raw - ref_raw).max()))

        ref_dets = decode_detections(
            ref_raw,
            confidence_threshold=confidence_threshold,
            nms_iou_threshold=nms_iou_threshold,
            letterbox=params,
            output_layout="cxcywh_conf_1x5xN",
        )
        cand_dets = decode_detections(
            cand_raw,
            confidence_threshold=confidence_threshold,
            nms_iou_threshold=nms_iou_threshold,
            letterbox=params,
            output_layout="cxcywh_conf_1x5xN",
        )
        ref_dec = select_avocado_detection(
            ref_dets,
            params.image_w,
            params.image_h,
            crop_padding_fraction=crop_padding_fraction,
            min_box_fraction=min_box_fraction,
            max_box_fraction=max_box_fraction,
        )
        cand_dec = select_avocado_detection(
            cand_dets,
            params.image_w,
            params.image_h,
            crop_padding_fraction=crop_padding_fraction,
            min_box_fraction=min_box_fraction,
            max_box_fraction=max_box_fraction,
        )
        status_agree += int(ref_dec.status == cand_dec.status)
        crop_agree += int(ref_dec.crop == cand_dec.crop)

    n = len(parity_inputs)
    passed = bool(n > 0 and max_abs_diff <= atol and status_agree == n and crop_agree == n)
    return {
        "status": "passed" if passed else "failed",
        "reference": "onnxruntime-cpu",
        "samples": n,
        "atol": atol,
        "max_abs_diff": max_abs_diff,
        "status_agreement": status_agree / n,
        "crop_agreement": crop_agree / n,
        "pass": passed,
    }


def export_detector_onnx(
    run_dir: str | Path,
    out_dir: str | Path,
    *,
    kind: str,
    model_id: str = "ripecheck-avocado-detector",
    model_version: str = "0.1.0",
    confidence_threshold: float = DEFAULT_CONFIDENCE_THRESHOLD,
    nms_iou_threshold: float = DEFAULT_NMS_IOU_THRESHOLD,
    crop_padding_fraction: float = DEFAULT_CROP_PADDING_FRACTION,
    min_box_fraction: float = DEFAULT_MIN_BOX_FRACTION,
    max_box_fraction: float = DEFAULT_MAX_BOX_FRACTION,
    parity_samples: int = 8,
    manifest_path: str | Path | None = None,
    license_info: dict | None = None,
) -> Path:
    """Export a trained detector run to ``detector.onnx`` (opset 17) + ``detector.json`` + parity report."""
    torch = _torch()
    if kind not in ("fixture", "candidate"):
        raise ContractError(["detector export only emits kind 'fixture' or 'candidate'; use `release` after the gate"])

    run_dir, out_dir = Path(run_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    model, ckpt, run_info, _ckpt_sha = _load_detector_checkpoint(run_dir)
    manifest = load_detector_manifest(manifest_path or run_info["manifest"])
    if kind == "candidate" and manifest.is_synthetic:
        raise ContractError(["a synthetic dataset can only produce a 'fixture' detector"])

    input_size = int(ckpt["input_size"])
    pad_value = int(ckpt.get("pad_value", DEFAULT_LETTERBOX_PAD_VALUE))
    onnx_path = out_dir / DETECTOR_ONNX_FILENAME

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        torch.onnx.export(
            model,
            torch.zeros(1, 3, input_size, input_size, dtype=torch.float32),
            str(onnx_path),
            dynamo=False,
            input_names=["input"],
            output_names=["detections"],
            opset_version=17,
        )

    parity_inputs = _collect_val_parity_inputs(
        manifest,
        input_size=input_size,
        pad_value=pad_value,
        parity_samples=parity_samples,
    )

    def _torch_predict(x: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            return model(torch.from_numpy(x)).detach().cpu().numpy()

    parity = verify_detector_raw_parity(
        _torch_predict,
        onnx_path,
        parity_inputs,
        confidence_threshold=confidence_threshold,
        nms_iou_threshold=nms_iou_threshold,
        crop_padding_fraction=crop_padding_fraction,
        min_box_fraction=min_box_fraction,
        max_box_fraction=max_box_fraction,
    )
    (out_dir / "export_parity.json").write_text(json.dumps(parity, indent=2) + "\n", encoding="utf-8")
    (run_dir / "export_parity.json").write_text(json.dumps(parity, indent=2) + "\n", encoding="utf-8")
    if not parity["pass"]:
        raise ContractError([f"detector PyTorch<->ONNX parity failed: {parity}"])

    unique_licenses = sorted({s.license for s in manifest.samples})
    lic = license_info or {
        "model": "MIT",
        "data": "; ".join(unique_licenses)[:240],
        "attribution": (
            "SYNTHETIC — generated shapes for software verification only."
            if manifest.is_synthetic
            else "See dataset manifest provenance and third-party licences."
        ),
    }
    meta = build_detector_metadata(
        model_id=model_id,
        model_version=model_version,
        kind=kind,
        onnx_path=onnx_path,
        input_size=input_size,
        letterbox_pad_value=pad_value,
        confidence_threshold=confidence_threshold,
        nms_iou_threshold=nms_iou_threshold,
        crop_padding_fraction=crop_padding_fraction,
        min_box_fraction=min_box_fraction,
        max_box_fraction=max_box_fraction,
        input_name="input",
        output_name="detections",
        output_layout="cxcywh_conf_1x5xN",
        license_info=lic,
    )
    write_detector_metadata(meta, out_dir)
    return out_dir


def export_detector_coreml(
    run_dir: str | Path,
    out_dir: str | Path,
    *,
    kind: str,
    model_id: str = "ripecheck-avocado-detector",
    model_version: str = "0.1.0",
    precision: str = DEFAULT_PRECISION,
    deployment_target: str = DEFAULT_DEPLOYMENT_TARGET,
    parity_samples: int = 8,
    onnx_dir: str | Path | None = None,
    manifest_path: str | Path | None = None,
    coremltools_module: Any = None,
) -> Path:
    """Export ``RipeCheckDetector.mlpackage`` (FLOAT32 ML Program) bound inside ``detector.json``."""
    torch = _torch()
    if kind not in ("fixture", "candidate"):
        raise ContractError(["detector export-coreml only emits kind 'fixture' or 'candidate'"])
    if precision != "float32":
        raise CoreMLExportError(f"Core ML detector export requires precision='float32', got {precision!r}")

    run_dir, out_dir = Path(run_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    model, ckpt, run_info, _ckpt_sha = _load_detector_checkpoint(run_dir)
    manifest = load_detector_manifest(manifest_path or run_info["manifest"])
    if kind == "candidate" and manifest.is_synthetic:
        raise ContractError(["a synthetic dataset can only produce a 'fixture' detector"])

    ct = coremltools_module if coremltools_module is not None else import_coremltools()
    target = resolve_deployment_target(ct, deployment_target)
    input_size = int(ckpt["input_size"])
    pad_value = int(ckpt.get("pad_value", DEFAULT_LETTERBOX_PAD_VALUE))

    if onnx_dir is None:
        export_detector_onnx(
            run_dir,
            out_dir,
            kind=kind,
            model_id=model_id,
            model_version=model_version,
            parity_samples=parity_samples,
            manifest_path=manifest.path,
        )
        onnx_meta, onnx_path = load_detector_dir(out_dir)
    else:
        src = Path(onnx_dir)
        onnx_meta, src_onnx = load_detector_dir(src)
        if src.resolve() != out_dir.resolve():
            shutil.copy2(src_onnx, out_dir / src_onnx.name)
            shutil.copy2(src / "detector.json", out_dir / "detector.json")
            if (src / "export_parity.json").is_file():
                shutil.copy2(src / "export_parity.json", out_dir / "export_parity.json")
        onnx_meta, onnx_path = load_detector_dir(out_dir)

    example = torch.zeros(1, 3, input_size, input_size, dtype=torch.float32)
    with warnings.catch_warnings(), torch.no_grad():
        warnings.simplefilter("ignore", (FutureWarning, DeprecationWarning))
        traced = torch.jit.trace(model, example)
        traced.eval()

    mlmodel = ct.convert(
        traced,
        source="pytorch",
        convert_to="mlprogram",
        inputs=[ct.TensorType(name="input", shape=(1, 3, input_size, input_size), dtype=np.float32)],
        outputs=[ct.TensorType(name="detections", dtype=np.float32)],
        minimum_deployment_target=target,
        compute_precision=ct.precision.FLOAT32,
    )
    mlmodel.short_description = f"RipeCheck avocado detector ({kind}, {precision}, {input_size}x{input_size})"
    mlmodel.version = onnx_meta["modelVersion"]
    mlmodel.author = "RipeCheck"
    mlmodel.license = onnx_meta["license"]["model"]

    pkg_path = out_dir / DETECTOR_COREML_PACKAGE_FILENAME
    if pkg_path.exists():
        if pkg_path.is_dir():
            shutil.rmtree(pkg_path)
        else:
            pkg_path.unlink()
    mlmodel.save(str(pkg_path))

    parity_inputs = _collect_val_parity_inputs(
        manifest,
        input_size=input_size,
        pad_value=pad_value,
        parity_samples=parity_samples,
    )

    def _traced_predict(x: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            return traced(torch.from_numpy(x)).detach().cpu().numpy()

    traced_parity = verify_detector_raw_parity(_traced_predict, onnx_path, parity_inputs)

    real_mlmodel_cls = getattr(getattr(ct, "models", None), "MLModel", None)
    if sys.platform != "darwin" and isinstance(real_mlmodel_cls, type) and isinstance(mlmodel, real_mlmodel_cls):
        runtime_parity = {
            "status": "not-run",
            "reference": "onnxruntime-cpu",
            "samples": 0,
            "pass": None,
            "reason": f"Core ML runtime prediction requires macOS (current platform: {sys.platform})",
        }
    elif hasattr(mlmodel, "predict"):

        def _cm_predict(x: np.ndarray) -> np.ndarray:
            pred = mlmodel.predict({"input": x})
            return np.asarray(pred["detections"], dtype=np.float32)

        try:
            runtime_parity = verify_detector_raw_parity(_cm_predict, onnx_path, parity_inputs)
        except Exception as exc:  # noqa: BLE001
            if sys.platform != "darwin":
                runtime_parity = {
                    "status": "not-run",
                    "reference": "onnxruntime-cpu",
                    "samples": 0,
                    "pass": None,
                    "reason": f"Core ML runtime prediction unavailable on {sys.platform}: {exc}",
                }
            else:
                raise
    else:
        runtime_parity = {
            "status": "not-run",
            "reference": "onnxruntime-cpu",
            "samples": 0,
            "pass": None,
            "reason": "Core ML model object does not expose predict()",
        }

    parity_report = {
        "precision": precision,
        "deployment_target": deployment_target,
        "traced_onnx_parity": traced_parity,
        "coreml_runtime_parity": runtime_parity,
    }
    parity_path = out_dir / DETECTOR_COREML_PARITY_FILENAME
    parity_path.write_text(json.dumps(parity_report, indent=2) + "\n", encoding="utf-8")

    if not traced_parity["pass"]:
        raise ContractError([f"traced detector PyTorch<->ONNX parity failed: {traced_parity}"])
    if runtime_parity["pass"] is False:
        raise ContractError([f"Core ML<->ONNX detector runtime parity failed: {runtime_parity}"])

    pkg_sha, pkg_bytes, file_count = hash_mlpackage(pkg_path)
    updated = {
        **onnx_meta,
        "coreml": {
            "packageName": pkg_path.name,
            "packageSha256": pkg_sha,
            "packageBytes": pkg_bytes,
            "fileCount": file_count,
            "precision": precision,
            "deploymentTarget": deployment_target,
            "parityReportSha256": sha256_file(parity_path),
        },
    }
    write_detector_metadata(updated, out_dir)
    return out_dir
