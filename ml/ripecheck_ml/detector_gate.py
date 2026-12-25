"""Stage-1 avocado detector evaluation metrics, release gate, and guarded promotion.

Computes single-class AP@50, AP@75, precision, recall, non-avocado false-positive rate
(with per-category breakdown), auto-crop containment rate, CPU ONNX Runtime latency, and
PyTorch<->ONNX parity. Synthetic datasets NEVER pass the release gate.
"""

from __future__ import annotations

import json
import platform
import shutil
import sys
import time
import tomllib
from collections import defaultdict
from pathlib import Path

import numpy as np

from .contract import ContractError
from .detector import (
    Detection,
    bbox_to_square_crop,
    box_iou,
    decode_detections,
    letterbox_preprocess,
)
from .detector_contract import (
    DETECTOR_COREML_PARITY_FILENAME,
    load_detector_dir,
    validate_detector_metadata,
    write_detector_metadata,
)
from .detector_data import load_detector_manifest
from .paths import CONFIG_DIR
from .preprocess import load_image_srgb

DETECTOR_GATE_CONFIG_PATH = CONFIG_DIR / "detector_release_gate.toml"
SYNTHETIC_DETECTOR_BANNER = "SYNTHETIC — NOT EVIDENCE OF AVOCADO DETECTION ACCURACY"


def compute_single_class_ap(
    gt_by_id: dict[str, list[tuple[float, float, float, float]]],
    preds_by_id: dict[str, list[Detection]],
    *,
    iou_threshold: float = 0.50,
) -> float | None:
    """All-point interpolated single-class Average Precision at ``iou_threshold``."""
    total_gt = sum(len(boxes) for boxes in gt_by_id.values())
    if total_gt == 0:
        return None

    # Gather all predictions across all images (including negative images as false positives!).
    flat: list[tuple[float, str, Detection]] = []
    for sample_id, dets in preds_by_id.items():
        for d in dets:
            flat.append((d.confidence, sample_id, d))
    # Deterministic descending confidence sort.
    flat.sort(
        key=lambda item: (-item[0], item[1], item[2].x1, item[2].y1, item[2].x2, item[2].y2, item[2].source_index)
    )

    if not flat:
        return 0.0

    matched: dict[str, list[bool]] = {sid: [False] * len(boxes) for sid, boxes in gt_by_id.items()}
    tp = np.zeros(len(flat), dtype=np.float64)
    fp = np.zeros(len(flat), dtype=np.float64)

    for idx, (_conf, sid, det) in enumerate(flat):
        gts = gt_by_id.get(sid, [])
        best_iou = -1.0
        best_j = -1
        for j, gt_box in enumerate(gts):
            if matched[sid][j]:
                continue
            iou = box_iou(det, gt_box)
            if iou > best_iou:
                best_iou = iou
                best_j = j
        if best_iou >= iou_threshold and best_j >= 0:
            matched[sid][best_j] = True
            tp[idx] = 1.0
        else:
            fp[idx] = 1.0

    tp_cum = np.cumsum(tp)
    fp_cum = np.cumsum(fp)
    recalls = tp_cum / float(total_gt)
    precisions = tp_cum / np.maximum(tp_cum + fp_cum, 1e-12)

    # All-point interpolation envelope.
    mrec = np.concatenate(([0.0], recalls, [1.0]))
    mpre = np.concatenate(([0.0], precisions, [0.0]))
    for i in range(len(mpre) - 2, -1, -1):
        mpre[i] = max(mpre[i], mpre[i + 1])
    change_idx = np.where(mrec[1:] != mrec[:-1])[0]
    ap = float(np.sum((mrec[change_idx + 1] - mrec[change_idx]) * mpre[change_idx + 1]))
    return max(0.0, min(1.0, ap))


def _crop_containment_fraction(crop: dict[str, int], gt_box: tuple[float, float, float, float]) -> float:
    cx1, cy1 = float(crop["x"]), float(crop["y"])
    cx2, cy2 = cx1 + float(crop["width"]), cy1 + float(crop["height"])
    gx1, gy1, gx2, gy2 = gt_box
    gt_area = max(0.0, gx2 - gx1) * max(0.0, gy2 - gy1)
    if gt_area <= 0.0:
        return 0.0
    inter = max(0.0, min(cx2, gx2) - max(cx1, gx1)) * max(0.0, min(cy2, gy2) - max(cy1, gy1))
    return inter / gt_area


def compute_detector_metrics(
    *,
    gt_by_id: dict[str, list[tuple[float, float, float, float]]],
    preds_by_id: dict[str, list[Detection]],
    neg_categories: dict[str, str | None],
    confidence_threshold: float,
    image_sizes: dict[str, tuple[int, int]],
    crop_padding_fraction: float,
    iou_threshold: float = 0.50,
) -> dict:
    """Compute AP50, AP75, operating-point precision/recall, negative FPR, and crop containment."""
    ap50 = compute_single_class_ap(gt_by_id, preds_by_id, iou_threshold=0.50)
    ap75 = compute_single_class_ap(gt_by_id, preds_by_id, iou_threshold=0.75)

    tp = 0
    fp = 0
    fn = 0
    crop_contained = 0
    pos_images = 0
    neg_images = 0
    neg_fp_images = 0
    neg_cat_totals: dict[str, int] = defaultdict(int)
    neg_cat_fps: dict[str, int] = defaultdict(int)

    for sid, gts in gt_by_id.items():
        op_dets = [d for d in preds_by_id.get(sid, []) if d.confidence >= confidence_threshold]
        if not gts:
            neg_images += 1
            cat = neg_categories.get(sid) or "uncategorized"
            neg_cat_totals[cat] += 1
            if op_dets:
                neg_fp_images += 1
                neg_cat_fps[cat] += 1
                fp += len(op_dets)
            continue

        pos_images += 1
        used = [False] * len(gts)
        w, h = image_sizes[sid]
        for det in op_dets:
            best_iou = -1.0
            best_j = -1
            for j, gt_box in enumerate(gts):
                if used[j]:
                    continue
                iou = box_iou(det, gt_box)
                if iou > best_iou:
                    best_iou = iou
                    best_j = j
            if best_iou >= iou_threshold and best_j >= 0:
                used[best_j] = True
                tp += 1
                crop = bbox_to_square_crop(det.bbox_xyxy, w, h, pad_fraction=crop_padding_fraction)
                if _crop_containment_fraction(crop, gts[best_j]) >= 0.90:
                    crop_contained += 1
            else:
                fp += 1
        fn += sum(1 for u in used if not u)

    precision = (tp / (tp + fp)) if (tp + fp) > 0 else (1.0 if pos_images == 0 and fp == 0 else 0.0)
    recall = (tp / (tp + fn)) if (tp + fn) > 0 else None
    fpr = (neg_fp_images / neg_images) if neg_images > 0 else None
    per_cat_fpr = {
        cat: {
            "images": neg_cat_totals[cat],
            "false_positive_images": neg_cat_fps[cat],
            "false_positive_rate": neg_cat_fps[cat] / neg_cat_totals[cat],
        }
        for cat in sorted(neg_cat_totals)
    }

    return {
        "positive_images": pos_images,
        "negative_images": neg_images,
        "total_gt_boxes": tp + fn,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "ap50": ap50,
        "ap75": ap75,
        "precision": precision,
        "recall": recall,
        "false_positive_rate_on_non_avocado": fpr,
        "false_positive_rate_by_category": per_cat_fpr,
        "crop_containment_rate": (crop_contained / tp) if tp > 0 else None,
    }


def load_detector_gate_config(path: str | Path | None = None) -> dict:
    p = Path(path) if path is not None else DETECTOR_GATE_CONFIG_PATH
    return tomllib.loads(p.read_text(encoding="utf-8"))["gate"]


def check_detector_gate(
    *,
    metrics: dict,
    latency_ms: dict,
    onnx_parity: dict | None,
    synthetic: bool,
    phone_positive_images: int,
    gate_cfg: dict,
) -> dict:
    """Evaluate every Stage-1 detector release-gate criterion honestly."""
    checks: list[dict] = []

    def add(name: str, ok: bool, observed, threshold: str) -> None:
        checks.append({"name": name, "pass": bool(ok), "observed": observed, "threshold": threshold})

    if gate_cfg.get("require_non_synthetic", True):
        add("non_synthetic_data", not synthetic, "synthetic" if synthetic else "real", "must be real (non-synthetic)")

    if gate_cfg.get("require_phone_domain", True):
        add("phone_domain_present", phone_positive_images > 0, phone_positive_images, ">= 1 held-out phone positive")

    min_pos = int(gate_cfg.get("min_test_positive_images", 50))
    add("min_test_positive_images", metrics["positive_images"] >= min_pos, metrics["positive_images"], f">= {min_pos}")

    min_neg = int(gate_cfg.get("min_test_negative_images", 50))
    add("min_test_negative_images", metrics["negative_images"] >= min_neg, metrics["negative_images"], f">= {min_neg}")

    min_ap50 = float(gate_cfg.get("min_ap50", 0.85))
    ap50 = metrics["ap50"]
    add("ap50", ap50 is not None and ap50 >= min_ap50, ap50, f">= {min_ap50:.2f}")

    min_recall = float(gate_cfg.get("min_recall", 0.90))
    recall = metrics["recall"]
    add("recall", recall is not None and recall >= min_recall, recall, f">= {min_recall:.2f}")

    max_fpr = float(gate_cfg.get("max_false_positive_rate_non_avocado", 0.05))
    fpr = metrics["false_positive_rate_on_non_avocado"]
    add("false_positive_rate_non_avocado", fpr is not None and fpr <= max_fpr, fpr, f"<= {max_fpr:.2f}")

    max_lat = float(gate_cfg.get("max_mean_latency_ms", 80.0))
    mean_lat = latency_ms.get("mean_ms")
    add("mean_latency_ms", mean_lat is not None and mean_lat <= max_lat, mean_lat, f"<= {max_lat:.1f} ms")

    if gate_cfg.get("require_onnx_parity", True):
        max_diff = float(gate_cfg.get("max_onnx_parity_abs_diff", 1e-4))
        obs_diff = onnx_parity.get("max_abs_diff") if isinstance(onnx_parity, dict) else None
        parity_ok = bool(
            isinstance(onnx_parity, dict)
            and onnx_parity.get("pass") is True
            and obs_diff is not None
            and float(obs_diff) <= max_diff
        )
        add(
            "onnx_pytorch_parity", parity_ok, obs_diff if obs_diff is not None else "not-run", f"pass & <= {max_diff:g}"
        )

    return {"pass": all(c["pass"] for c in checks), "checks": checks}


def _render_report_md(report: dict) -> str:
    lines: list[str] = []
    if report["banner"]:
        lines.append(f"> **WARNING: {report['banner']}**\n")
    lines.append(
        f"# Avocado Detector Gate Report — `{report['model']['modelId']}` v{report['model']['modelVersion']}\n"
    )
    lines.append(f"- **Verdict:** `{'PASS' if report['gate']['pass'] else 'FAIL'}`")
    lines.append(f"- **Dataset:** `{report['dataset']}` (`split={report['split']}`, synthetic=`{report['synthetic']}`)")
    lines.append(f"- **ONNX SHA-256:** `{report['model']['sha256']}`")
    lines.append(
        f"- **Summary:** AP50={report['metrics']['ap50']}, Recall={report['metrics']['recall']}, "
        f"Non-avocado FPR={report['metrics']['false_positive_rate_on_non_avocado']}, "
        f"Mean CPU ONNX latency={report['latency_ms']['mean_ms']} ms\n"
    )
    lines.append("## Gate Criteria\n")
    lines.append("| Criterion | Observed | Threshold | Result |")
    lines.append("| --- | --- | --- | --- |")
    for c in report["gate"]["checks"]:
        lines.append(f"| `{c['name']}` | `{c['observed']}` | `{c['threshold']}` | {'PASS' if c['pass'] else 'FAIL'} |")
    return "\n".join(lines) + "\n"


def evaluate_detector(
    model_dir: str | Path,
    manifest_path: str | Path,
    out_dir: str | Path,
    *,
    split: str = "test",
    gate_path: str | Path | None = None,
    parity_path: str | Path | None = None,
    warmup_runs: int = 1,
    max_samples: int | None = None,
    ap_score_floor: float = 0.05,
) -> dict:
    """Run ONNX detector evaluation over ``split`` and emit ``detector_report.json`` + ``.md``."""
    if sys.platform == "win32":
        import sklearn._distributor_init  # noqa: F401
    import onnxruntime as ort

    model_dir = Path(model_dir)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    meta, onnx_path = load_detector_dir(model_dir)
    manifest = load_detector_manifest(manifest_path)

    samples = manifest.by_split(split) if split else list(manifest.samples)
    if max_samples is not None:
        samples = samples[:max_samples]
    if not samples:
        raise ContractError([f"no detector samples found in split {split!r}"])

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    in_name = meta["inputName"]
    out_name = meta["outputName"]
    input_size = int(meta["inputSize"])
    pad_value = int(meta["letterboxPadValue"])

    # Warmup ORT CPU session before timing.
    dummy = np.zeros((1, 3, input_size, input_size), dtype=np.float32)
    for _ in range(max(0, warmup_runs)):
        sess.run([out_name], {in_name: dummy})

    gt_by_id: dict[str, list[tuple[float, float, float, float]]] = {}
    preds_by_id: dict[str, list[Detection]] = {}
    neg_cats: dict[str, str | None] = {}
    image_sizes: dict[str, tuple[int, int]] = {}
    latencies_ms: list[float] = []
    phone_pos = 0

    for s in samples:
        rgb = load_image_srgb(manifest.resolve(s))
        tensor, params = letterbox_preprocess(rgb, input_size, pad=pad_value)
        batch = tensor[None]
        t0 = time.perf_counter()
        raw = sess.run([out_name], {in_name: batch})[0]
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        dets = decode_detections(
            raw,
            confidence_threshold=min(ap_score_floor, float(meta["confidenceThreshold"])),
            nms_iou_threshold=float(meta["nmsIouThreshold"]),
            letterbox=params,
            output_layout=meta["outputLayout"],
        )
        gt_by_id[s.sample_id] = list(s.boxes)
        preds_by_id[s.sample_id] = dets
        neg_cats[s.sample_id] = s.negative_category if s.is_negative else None
        image_sizes[s.sample_id] = (s.width, s.height)
        if not s.is_negative and s.domain == "phone":
            phone_pos += 1

    metrics = compute_detector_metrics(
        gt_by_id=gt_by_id,
        preds_by_id=preds_by_id,
        neg_categories=neg_cats,
        confidence_threshold=float(meta["confidenceThreshold"]),
        image_sizes=image_sizes,
        crop_padding_fraction=float(meta["cropPaddingFraction"]),
    )

    lat_arr = np.asarray(latencies_ms, dtype=np.float64)
    latency_summary = {
        "samples": len(latencies_ms),
        "provider": "CPUExecutionProvider",
        "platform": platform.platform(),
        "mean_ms": round(float(lat_arr.mean()), 3),
        "p50_ms": round(float(np.percentile(lat_arr, 50)), 3),
        "p95_ms": round(float(np.percentile(lat_arr, 95)), 3),
    }

    resolved_parity = Path(parity_path) if parity_path is not None else (model_dir / "export_parity.json")
    onnx_parity = json.loads(resolved_parity.read_text(encoding="utf-8")) if resolved_parity.is_file() else None

    gate_cfg = load_detector_gate_config(gate_path)
    synthetic = manifest.is_synthetic or meta["kind"] == "fixture"
    gate = check_detector_gate(
        metrics=metrics,
        latency_ms=latency_summary,
        onnx_parity=onnx_parity,
        synthetic=synthetic,
        phone_positive_images=phone_pos,
        gate_cfg=gate_cfg,
    )

    banner = SYNTHETIC_DETECTOR_BANNER if synthetic else None
    report = {
        "banner": banner,
        "synthetic": synthetic,
        "dataset": f"{manifest.path.name} sha256:{manifest.sha256()}",
        "split": split or "all",
        "phone_positive_images": phone_pos,
        "model": {
            "modelId": meta["modelId"],
            "modelVersion": meta["modelVersion"],
            "kind": meta["kind"],
            "filename": meta["filename"],
            "sha256": meta["sha256"],
        },
        "metrics": metrics,
        "latency_ms": latency_summary,
        "onnx_parity": onnx_parity,
        "gate": gate,
        "summary": (
            f"gate={'PASS' if gate['pass'] else 'FAIL'} "
            f"ap50={metrics['ap50']} recall={metrics['recall']} "
            f"fpr_non_avocado={metrics['false_positive_rate_on_non_avocado']} "
            f"mean_ms={latency_summary['mean_ms']}"
        ),
    }

    (out_dir / "detector_report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    (out_dir / "detector_report.md").write_text(_render_report_md(report), encoding="utf-8")
    return report


def release_detector(
    model_dir: str | Path,
    report_path: str | Path,
    out_dir: str | Path,
    *,
    model_version: str | None = None,
) -> Path:
    """Promote a ``candidate`` detector to ``kind='released'`` ONLY if its real-data gate passed."""
    model_dir = Path(model_dir)
    report_path = Path(report_path)
    out_dir = Path(out_dir)

    meta, onnx_path = load_detector_dir(model_dir)
    report = json.loads(report_path.read_text(encoding="utf-8"))

    problems: list[str] = []
    if meta["kind"] != "candidate":
        problems.append(f"only candidate detectors can be released (got {meta['kind']!r})")
    if report.get("synthetic"):
        problems.append("detector gate report was computed on synthetic data")
    if not report.get("gate", {}).get("pass"):
        problems.append("detector release gate did not pass")
    if report.get("model", {}).get("sha256") != meta["sha256"]:
        problems.append("detector gate report sha256 does not match detector.onnx")
    if problems:
        raise ContractError(problems)

    out_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(onnx_path, out_dir / onnx_path.name)
    shutil.copy2(report_path, out_dir / "detector_report.json")
    if (model_dir / "export_parity.json").is_file():
        shutil.copy2(model_dir / "export_parity.json", out_dir / "export_parity.json")

    coreml = meta.get("coreml")
    if coreml is not None:
        src_pkg = model_dir / coreml["packageName"]
        dst_pkg = out_dir / coreml["packageName"]
        if dst_pkg.exists():
            shutil.rmtree(dst_pkg)
        shutil.copytree(src_pkg, dst_pkg)
        src_cm_parity = model_dir / DETECTOR_COREML_PARITY_FILENAME
        if src_cm_parity.is_file():
            shutil.copy2(src_cm_parity, out_dir / DETECTOR_COREML_PARITY_FILENAME)

    m = report["metrics"]
    released = {
        **meta,
        "kind": "released",
        "modelVersion": model_version or meta["modelVersion"],
        "evaluation": {
            "status": "passed",
            "dataset": report.get("dataset"),
            "report": "detector_report.json",
            "map50": m["ap50"],
            "recall": m["recall"],
            "falsePositiveRateOnNonAvocado": m["false_positive_rate_on_non_avocado"],
        },
    }
    write_detector_metadata(validate_detector_metadata(released), out_dir)
    return out_dir
