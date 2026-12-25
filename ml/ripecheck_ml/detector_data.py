"""Detector dataset manifest, importers (Open Images v7, YOLO, hard negatives), and synthetic smoke generator.

Unified detector manifest format (``detector_manifest.jsonl``, UTF-8, one JSON object per line)::

    {
      "sample_id": "oid-0001",
      "image_path": "images/0001.jpg",
      "width": 640,
      "height": 480,
      "split": "train",
      "domain": "open-images",
      "group_id": "oid-0001",
      "source": "open-images-v7",
      "license": "CC BY 2.0 / CC BY 4.0 annotations",
      "is_negative": false,
      "negative_category": null,
      "synthetic": false,
      "boxes": [[120.0, 80.0, 310.0, 340.0]]
    }

Open Images v7 MID notes (verified against ``oidv7-class-descriptions*.csv``):
* ``/m/01645p`` is ``Avocado`` (present in ``oidv7-class-descriptions.csv``).
* ``/m/09qck`` is ``Banana`` in ``oidv7-class-descriptions-boxable.csv`` — useful as a
  hard-negative distractor, NOT as an avocado positive. When ``class_descriptions`` is
  supplied, ``import_openimages`` verifies the requested positive MID's display name.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
from collections import defaultdict
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from .datasets import DatasetError
from .preprocess import load_image_srgb

OID_AVOCADO_MID = "/m/01645p"
OID_FRUIT_BOXABLE_MID = "/m/02xwb"
OID_HARD_NEGATIVE_MIDS: dict[str, str] = {
    "/m/0k65p": "hands",
    "/m/0b3fp9": "kitchen-counters",
    "/m/0h8n5zk": "kitchen-counters",
    "/m/09qck": "bananas",
    "/m/014j1m": "apples",
    "/m/09k_b": "lemons",
    "/m/061_f": "pears",
    "/m/0fldg": "mangoes",
    "/m/01mt0b": "limes",
}

VALID_SPLITS = {"", "train", "val", "test"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


@dataclass(frozen=True)
class DetectorSample:
    sample_id: str
    image_path: str
    width: int
    height: int
    split: str
    domain: str
    group_id: str
    source: str
    license: str
    is_negative: bool
    negative_category: str | None
    synthetic: bool
    boxes: tuple[tuple[float, float, float, float], ...]

    def to_dict(self) -> dict:
        d = asdict(self)
        d["boxes"] = [list(b) for b in self.boxes]
        return d


@dataclass
class DetectorManifest:
    path: Path
    root: Path
    samples: list[DetectorSample]

    def resolve(self, sample: DetectorSample) -> Path:
        p = Path(sample.image_path)
        return p if p.is_absolute() else (self.root / p)

    def by_split(self, split: str) -> list[DetectorSample]:
        return [s for s in self.samples if s.split == split]

    def sha256(self) -> str:
        h = hashlib.sha256()
        h.update(self.path.read_bytes())
        return h.hexdigest()

    @property
    def is_synthetic(self) -> bool:
        return any(s.synthetic for s in self.samples)


def _validate_box(box: list | tuple, w: int, h: int, ctx: str) -> tuple[float, float, float, float]:
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        raise DatasetError(f"{ctx}: box must have 4 coordinates [x1, y1, x2, y2], got {box!r}")
    vals = [float(v) for v in box]
    if not all(math.isfinite(v) for v in vals):
        raise DatasetError(f"{ctx}: box contains non-finite values: {box!r}")
    x1, y1, x2, y2 = vals
    if not (0.0 <= x1 < x2 <= float(w) and 0.0 <= y1 < y2 <= float(h)):
        raise DatasetError(f"{ctx}: box {vals} out of bounds for image ({w}, {h})")
    return (x1, y1, x2, y2)


def load_detector_manifest(path: str | Path) -> DetectorManifest:
    """Load and validate a ``detector_manifest.jsonl`` file."""
    manifest_path = Path(path)
    if not manifest_path.is_file():
        raise DatasetError(f"detector manifest not found: {manifest_path}")
    root = manifest_path.parent
    samples: list[DetectorSample] = []
    seen_ids: set[str] = set()

    for lineno, line in enumerate(manifest_path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        ctx = f"{manifest_path.name}:{lineno}"
        try:
            rec = json.loads(line)
        except json.JSONDecodeError as exc:
            raise DatasetError(f"{ctx}: invalid JSON: {exc}") from exc
        if not isinstance(rec, dict):
            raise DatasetError(f"{ctx}: expected JSON object")

        sample_id = str(rec.get("sample_id", "")).strip()
        if not sample_id:
            raise DatasetError(f"{ctx}: missing sample_id")
        if sample_id in seen_ids:
            raise DatasetError(f"{ctx}: duplicate sample_id {sample_id!r}")
        seen_ids.add(sample_id)

        image_path = str(rec.get("image_path", "")).strip()
        if not image_path:
            raise DatasetError(f"{ctx}: missing image_path")
        resolved = Path(image_path) if Path(image_path).is_absolute() else (root / image_path)
        if not resolved.is_file():
            raise DatasetError(f"{ctx}: image file not found: {resolved}")

        width = int(rec.get("width", 0))
        height = int(rec.get("height", 0))
        if width <= 0 or height <= 0:
            raise DatasetError(f"{ctx}: width and height must be positive, got ({width}, {height})")

        split = str(rec.get("split", ""))
        if split not in VALID_SPLITS:
            raise DatasetError(f"{ctx}: invalid split {split!r}; expected one of {sorted(VALID_SPLITS)}")

        raw_boxes = rec.get("boxes", [])
        if not isinstance(raw_boxes, list):
            raise DatasetError(f"{ctx}: boxes must be a list")
        boxes = tuple(_validate_box(b, width, height, ctx) for b in raw_boxes)
        is_neg = bool(rec.get("is_negative", len(boxes) == 0))
        if is_neg and boxes:
            raise DatasetError(f"{ctx}: negative sample cannot contain positive boxes")
        if not is_neg and not boxes:
            raise DatasetError(f"{ctx}: positive sample must contain at least one box")

        group_id = str(rec.get("group_id") or sample_id)
        samples.append(
            DetectorSample(
                sample_id=sample_id,
                image_path=image_path,
                width=width,
                height=height,
                split=split,
                domain=str(rec.get("domain", "unknown")),
                group_id=group_id,
                source=str(rec.get("source", "unknown")),
                license=str(rec.get("license", "unspecified")),
                is_negative=is_neg,
                negative_category=(str(rec["negative_category"]) if rec.get("negative_category") is not None else None),
                synthetic=bool(rec.get("synthetic", False)),
                boxes=boxes,
            )
        )

    if not samples:
        raise DatasetError(f"{manifest_path}: detector manifest is empty")
    return DetectorManifest(path=manifest_path, root=root, samples=samples)


def write_detector_manifest(samples: list[DetectorSample], path: str | Path) -> Path:
    """Write ``detector_manifest.jsonl`` with explicit UTF-8 encoding."""
    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps(s.to_dict(), ensure_ascii=False) for s in samples]
    dest.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return dest


def detector_leakage_problems(manifest: DetectorManifest) -> list[str]:
    """Return split-leakage errors (unassigned splits or groups spanning multiple splits)."""
    problems: list[str] = []
    unsplit = [s.sample_id for s in manifest.samples if not s.split]
    if unsplit:
        problems.append(f"{len(unsplit)} samples have no split assigned (e.g. {unsplit[0]!r})")
    group_splits: dict[str, set[str]] = defaultdict(set)
    for s in manifest.samples:
        if s.split:
            group_splits[s.group_id].add(s.split)
    for gid, splits in sorted(group_splits.items()):
        if len(splits) > 1:
            problems.append(f"group {gid!r} spans splits {sorted(splits)}")
    return problems


def assign_detector_splits(
    samples: list[DetectorSample],
    *,
    ratios: tuple[float, float, float] = (0.7, 0.15, 0.15),
    seed: str = "ripecheck-detector-v1",
    overwrite: bool = False,
) -> list[DetectorSample]:
    """Deterministically assign ``train``/``val``/``test`` splits at ``group_id`` granularity.

    Stratifies positive and negative groups separately so every split receives both
    avocados and hard negatives when enough groups exist.
    """
    r_train, r_val, r_test = ratios
    if not (r_train > 0 and r_val >= 0 and r_test >= 0 and math.isclose(r_train + r_val + r_test, 1.0, abs_tol=1e-6)):
        raise DatasetError(f"ratios must sum to 1.0 with train > 0, got {ratios}")

    by_group: dict[str, list[DetectorSample]] = defaultdict(list)
    for s in samples:
        by_group[s.group_id].append(s)

    group_split: dict[str, str] = {}
    for is_neg in (False, True):
        gids = [
            gid
            for gid, items in by_group.items()
            if (all(x.is_negative for x in items) == is_neg) and (overwrite or all(not x.split for x in items))
        ]
        # Deterministic hash-order shuffle by seed + group_id.
        gids.sort(key=lambda g: hashlib.sha256(f"{seed}:{int(is_neg)}:{g}".encode()).hexdigest())
        n = len(gids)
        if n == 0:
            continue
        n_test = int(math.floor(n * r_test + 0.5)) if r_test > 0 and n >= 3 else 0
        n_val = int(math.floor(n * r_val + 0.5)) if r_val > 0 and n >= 2 else 0
        if n_train := n - n_val - n_test:
            if n_train <= 0:
                n_test = max(0, n_test - 1)
        else:
            n_val = max(0, n_val - 1)
        for idx, gid in enumerate(gids):
            if idx < n_test:
                group_split[gid] = "test"
            elif idx < n_test + n_val:
                group_split[gid] = "val"
            else:
                group_split[gid] = "train"

    out: list[DetectorSample] = []
    for s in samples:
        new_split = group_split.get(s.group_id, s.split)
        out.append(
            DetectorSample(
                sample_id=s.sample_id,
                image_path=s.image_path,
                width=s.width,
                height=s.height,
                split=new_split,
                domain=s.domain,
                group_id=s.group_id,
                source=s.source,
                license=s.license,
                is_negative=s.is_negative,
                negative_category=s.negative_category,
                synthetic=s.synthetic,
                boxes=s.boxes,
            )
        )
    return out


def _image_dimensions(path: Path) -> tuple[int, int]:
    """Return upright (width, height) after applying EXIF orientation (matching ``load_image_srgb``)."""
    arr = load_image_srgb(path)
    return int(arr.shape[1]), int(arr.shape[0])


def _rel_or_abs(img_path: Path, out_dir: Path) -> str:
    try:
        return img_path.resolve().relative_to(out_dir.resolve()).as_posix()
    except ValueError:
        return str(img_path.resolve())


def _read_oid_class_map(path: Path) -> dict[str, str]:
    mapping: dict[str, str] = {}
    with path.open("r", encoding="utf-8", newline="") as f:
        for row in csv.reader(f):
            if len(row) >= 2 and row[0].strip().startswith("/"):
                mapping[row[0].strip()] = row[1].strip()
    return mapping


def _find_image_by_stem(images_dir: Path, stem: str) -> Path | None:
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        cand = images_dir / f"{stem}{ext}"
        if cand.is_file():
            return cand
    return None


def import_openimages(
    *,
    annotations_csv: str | Path,
    images_dir: str | Path,
    out_manifest: str | Path,
    positive_mid: str = OID_AVOCADO_MID,
    negative_mids: dict[str, str] | None = None,
    class_descriptions_csv: str | Path | None = None,
    image_labels_csv: str | Path | None = None,
    fruit_fallback_mid: str = OID_FRUIT_BOXABLE_MID,
    split: str = "",
    exclude_group_of: bool = True,
    exclude_depiction: bool = True,
    max_negatives: int | None = None,
    allow_non_avocado_mid: bool = False,
    license_text: str = "Open Images v7 (CC BY 4.0 annotations; images CC BY 2.0)",
) -> Path:
    """Import Open Images v7 positive avocado boxes and hard-negative background frames.

    Supports two positive-box modes:
    1. Direct bbox rows where ``LabelName == positive_mid`` (e.g. ``/m/01645p`` in a
       curated/extended OID bbox table).
    2. Optional ``image_labels_csv`` fallback: images with positive image-level label
       ``positive_mid`` (``Confidence == 1``) and zero distractor fruit labels, paired with
       ``fruit_fallback_mid`` (``/m/02xwb``) bounding boxes.

    Hard negatives are collected from images containing any MID in ``negative_mids``
    (default: hands, kitchen counters, bananas, apples, lemons, pears, mangoes, limes)
    while strictly excluding any image that has an avocado box or avocado image-level label.
    """
    annotations_csv = Path(annotations_csv)
    images_dir = Path(images_dir)
    out_manifest = Path(out_manifest)
    if not annotations_csv.is_file():
        raise DatasetError(f"Open Images annotations CSV not found: {annotations_csv}")
    if not images_dir.is_dir():
        raise DatasetError(f"Open Images image directory not found: {images_dir}")

    if class_descriptions_csv is not None:
        class_map = _read_oid_class_map(Path(class_descriptions_csv))
        if positive_mid in class_map:
            display = class_map[positive_mid]
            if "avocado" not in display.lower() and not allow_non_avocado_mid:
                raise DatasetError(
                    f"positive_mid {positive_mid!r} resolves to {display!r} in {class_descriptions_csv}, "
                    f"not Avocado (Open Images v7 Avocado MID is {OID_AVOCADO_MID!r}; "
                    "/m/09qck is Banana). Pass allow_non_avocado_mid=True to override."
                )

    neg_map = dict(OID_HARD_NEGATIVE_MIDS if negative_mids is None else negative_mids)
    neg_map.pop(positive_mid, None)

    image_level_pos: set[str] = set()
    image_level_neg_cats: dict[str, set[str]] = defaultdict(set)
    if image_labels_csv is not None:
        il_path = Path(image_labels_csv)
        if not il_path.is_file():
            raise DatasetError(f"Open Images image labels CSV not found: {il_path}")
        with il_path.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                img_id = (row.get("ImageID") or "").strip()
                mid = (row.get("LabelName") or "").strip()
                conf = float(row.get("Confidence") or "0")
                if not img_id or conf < 0.5:
                    continue
                if mid == positive_mid:
                    image_level_pos.add(img_id)
                elif mid in neg_map:
                    image_level_neg_cats[img_id].add(neg_map[mid])

    pos_norm_boxes: dict[str, list[tuple[float, float, float, float]]] = defaultdict(list)
    fruit_norm_boxes: dict[str, list[tuple[float, float, float, float]]] = defaultdict(list)
    neg_candidates: dict[str, list[str]] = defaultdict(list)
    excluded_from_neg: set[str] = set(image_level_pos)

    with annotations_csv.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            img_id = (row.get("ImageID") or "").strip()
            mid = (row.get("LabelName") or "").strip()
            if not img_id or not mid:
                continue
            if mid == positive_mid:
                excluded_from_neg.add(img_id)
                if exclude_group_of and (row.get("IsGroupOf") or "0").strip() == "1":
                    continue
                if exclude_depiction and (row.get("IsDepiction") or "0").strip() == "1":
                    continue
                x1, x2 = float(row["XMin"]), float(row["XMax"])
                y1, y2 = float(row["YMin"]), float(row["YMax"])
                if x2 > x1 and y2 > y1:
                    pos_norm_boxes[img_id].append((x1, y1, x2, y2))
            elif image_labels_csv is not None and mid == fruit_fallback_mid and img_id in image_level_pos:
                if exclude_group_of and (row.get("IsGroupOf") or "0").strip() == "1":
                    continue
                if exclude_depiction and (row.get("IsDepiction") or "0").strip() == "1":
                    continue
                x1, x2 = float(row["XMin"]), float(row["XMax"])
                y1, y2 = float(row["YMin"]), float(row["YMax"])
                if x2 > x1 and y2 > y1:
                    fruit_norm_boxes[img_id].append((x1, y1, x2, y2))
            elif mid in neg_map:
                cat = neg_map[mid]
                if cat not in neg_candidates[img_id]:
                    neg_candidates[img_id].append(cat)

    # Fallback: use /m/02xwb Fruit boxes only for images positively labelled Avocado and free of other fruit MIDs.
    fruit_distractors = {"bananas", "apples", "lemons", "pears", "mangoes", "limes"}
    for img_id, boxes in fruit_norm_boxes.items():
        if img_id in pos_norm_boxes:
            continue
        if image_level_neg_cats.get(img_id, set()) & fruit_distractors:
            continue
        pos_norm_boxes[img_id].extend(boxes)

    out_dir = out_manifest.parent
    samples: list[DetectorSample] = []

    for img_id in sorted(pos_norm_boxes):
        img_file = _find_image_by_stem(images_dir, img_id)
        if img_file is None:
            continue
        w, h = _image_dimensions(img_file)
        px_boxes = []
        for nx1, ny1, nx2, ny2 in pos_norm_boxes[img_id]:
            x1 = min(max(nx1 * w, 0.0), float(w))
            y1 = min(max(ny1 * h, 0.0), float(h))
            x2 = min(max(nx2 * w, 0.0), float(w))
            y2 = min(max(ny2 * h, 0.0), float(h))
            if x2 > x1 and y2 > y1:
                px_boxes.append((x1, y1, x2, y2))
        if not px_boxes:
            continue
        samples.append(
            DetectorSample(
                sample_id=f"oid-{img_id}",
                image_path=_rel_or_abs(img_file, out_dir),
                width=w,
                height=h,
                split=split,
                domain="open-images",
                group_id=f"oid-{img_id}",
                source="open-images-v7",
                license=license_text,
                is_negative=False,
                negative_category=None,
                synthetic=False,
                boxes=tuple(px_boxes),
            )
        )

    neg_ids = [iid for iid in sorted(neg_candidates) if iid not in excluded_from_neg]
    if max_negatives is not None:
        neg_ids = neg_ids[:max_negatives]
    for img_id in neg_ids:
        img_file = _find_image_by_stem(images_dir, img_id)
        if img_file is None:
            continue
        w, h = _image_dimensions(img_file)
        samples.append(
            DetectorSample(
                sample_id=f"oid-neg-{img_id}",
                image_path=_rel_or_abs(img_file, out_dir),
                width=w,
                height=h,
                split=split,
                domain="open-images",
                group_id=f"oid-neg-{img_id}",
                source="open-images-v7-hard-neg",
                license=license_text,
                is_negative=True,
                negative_category=neg_candidates[img_id][0],
                synthetic=False,
                boxes=(),
            )
        )

    if not samples:
        raise DatasetError("no matching Open Images samples found (check image filenames, positive_mid, and CSV paths)")
    return write_detector_manifest(samples, out_manifest)


def import_negative_dir(
    *,
    images_dir: str | Path,
    out_manifest: str | Path,
    category: str = "background",
    domain: str = "phone",
    split: str = "",
    source: str = "hard-negative-local",
    license_text: str = "owner — not for redistribution",
) -> Path:
    """Import a directory (or categorized subdirectories) of verified non-avocado hard negatives."""
    images_dir = Path(images_dir)
    out_manifest = Path(out_manifest)
    if not images_dir.is_dir():
        raise DatasetError(f"negative image directory not found: {images_dir}")

    out_dir = out_manifest.parent
    samples: list[DetectorSample] = []
    for img_file in sorted(p for p in images_dir.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS):
        rel_sub = img_file.relative_to(images_dir)
        cat = rel_sub.parts[0] if len(rel_sub.parts) > 1 else category
        w, h = _image_dimensions(img_file)
        stem_key = rel_sub.with_suffix("").as_posix().replace("/", "_")
        samples.append(
            DetectorSample(
                sample_id=f"neg-{stem_key}",
                image_path=_rel_or_abs(img_file, out_dir),
                width=w,
                height=h,
                split=split,
                domain=domain,
                group_id=f"neg-{stem_key}",
                source=source,
                license=license_text,
                is_negative=True,
                negative_category=cat,
                synthetic=False,
                boxes=(),
            )
        )
    if not samples:
        raise DatasetError(f"no images found in {images_dir}")
    return write_detector_manifest(samples, out_manifest)


def import_yolo(
    *,
    images_dir: str | Path,
    labels_dir: str | Path,
    out_manifest: str | Path,
    avocado_class_id: int = 0,
    domain: str = "phone",
    split: str = "",
    source: str = "field-collector-yolo",
    license_text: str = "owner — not for redistribution",
    include_empty_as_negative: bool = True,
    metadata_csv: str | Path | None = None,
) -> Path:
    """Import YOLO-format bounding-box labels (e.g. annotated Field Collector phone photos).

    Each label file ``<labels_dir>/<image_stem>.txt`` has lines ``class_id cx cy w h``
    normalized in ``[0, 1]``. Empty label files (or missing files when
    ``include_empty_as_negative=True``) are recorded as verified hard-negative frames.

    Optional ``metadata_csv`` with columns ``image_file`` (or ``sample_id``), ``group_id``
    (or ``fruit_id``), ``split``, ``negative_category`` preserves fruit/session grouping.
    """
    images_dir = Path(images_dir)
    labels_dir = Path(labels_dir)
    out_manifest = Path(out_manifest)
    if not images_dir.is_dir():
        raise DatasetError(f"YOLO images directory not found: {images_dir}")
    if not labels_dir.is_dir():
        raise DatasetError(f"YOLO labels directory not found: {labels_dir}")

    meta_by_key: dict[str, dict[str, str]] = {}
    if metadata_csv is not None:
        mpath = Path(metadata_csv)
        if not mpath.is_file():
            raise DatasetError(f"metadata CSV not found: {mpath}")
        with mpath.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                key = (row.get("image_file") or row.get("sample_id") or "").strip()
                if key:
                    meta_by_key[key] = row
                    meta_by_key[Path(key).stem] = row

    out_dir = out_manifest.parent
    samples: list[DetectorSample] = []
    for img_file in sorted(p for p in images_dir.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS):
        rel = img_file.relative_to(images_dir)
        label_file = labels_dir / rel.with_suffix(".txt")
        if not label_file.is_file():
            label_file = labels_dir / f"{img_file.stem}.txt"

        w, h = _image_dimensions(img_file)
        boxes: list[tuple[float, float, float, float]] = []
        if label_file.is_file():
            for lineno, raw in enumerate(label_file.read_text(encoding="utf-8").splitlines(), start=1):
                line = raw.strip()
                if not line or line.startswith("#"):
                    continue
                parts = line.split()
                if len(parts) < 5:
                    raise DatasetError(f"{label_file}:{lineno}: expected 'class cx cy w h', got {line!r}")
                cls_id = int(float(parts[0]))
                if cls_id != avocado_class_id:
                    continue
                cx, cy, bw, bh = (float(v) for v in parts[1:5])
                if not (0.0 <= cx <= 1.0 and 0.0 <= cy <= 1.0 and 0.0 < bw <= 1.0 and 0.0 < bh <= 1.0):
                    raise DatasetError(f"{label_file}:{lineno}: YOLO box out of [0, 1] range: {line!r}")
                x1 = min(max((cx - bw * 0.5) * w, 0.0), float(w))
                y1 = min(max((cy - bh * 0.5) * h, 0.0), float(h))
                x2 = min(max((cx + bw * 0.5) * w, 0.0), float(w))
                y2 = min(max((cy + bh * 0.5) * h, 0.0), float(h))
                if x2 > x1 and y2 > y1:
                    boxes.append((x1, y1, x2, y2))
        elif not include_empty_as_negative:
            continue

        if not boxes and not include_empty_as_negative:
            continue

        meta = meta_by_key.get(img_file.name) or meta_by_key.get(img_file.stem) or {}
        sample_id = (meta.get("sample_id") or rel.with_suffix("").as_posix().replace("/", "_")).strip()
        group_id = (meta.get("group_id") or meta.get("fruit_id") or sample_id).strip()
        row_split = (meta.get("split") or split).strip()
        neg_cat = (meta.get("negative_category") or ("non-avocado" if not boxes else "")).strip() or None
        samples.append(
            DetectorSample(
                sample_id=sample_id,
                image_path=_rel_or_abs(img_file, out_dir),
                width=w,
                height=h,
                split=row_split,
                domain=domain,
                group_id=group_id,
                source=source,
                license=license_text,
                is_negative=len(boxes) == 0,
                negative_category=neg_cat if len(boxes) == 0 else None,
                synthetic=False,
                boxes=tuple(boxes),
            )
        )

    if not samples:
        raise DatasetError(f"no YOLO samples imported from {images_dir}")
    return write_detector_manifest(samples, out_manifest)


def merge_detector_manifests(manifest_paths: list[str | Path], out_manifest: str | Path) -> Path:
    """Merge multiple detector manifests, resolving relative image paths cleanly."""
    out_manifest = Path(out_manifest)
    out_dir = out_manifest.parent
    merged: list[DetectorSample] = []
    seen: set[str] = set()
    for p in manifest_paths:
        m = load_detector_manifest(p)
        for s in m.samples:
            sid = s.sample_id
            if sid in seen:
                raise DatasetError(f"duplicate sample_id across manifests: {sid!r}")
            seen.add(sid)
            resolved = m.resolve(s)
            merged.append(
                DetectorSample(
                    sample_id=sid,
                    image_path=_rel_or_abs(resolved, out_dir),
                    width=s.width,
                    height=s.height,
                    split=s.split,
                    domain=s.domain,
                    group_id=s.group_id,
                    source=s.source,
                    license=s.license,
                    is_negative=s.is_negative,
                    negative_category=s.negative_category,
                    synthetic=s.synthetic,
                    boxes=s.boxes,
                )
            )
    return write_detector_manifest(merged, out_manifest)


# --------------------------------------------------------------------------- synthetic smoke dataset


def _draw_synthetic_avocado(
    draw: ImageDraw.ImageDraw, box: tuple[float, float, float, float], rng: np.random.Generator
):
    x1, y1, x2, y2 = box
    # Dark bumpy avocado-like oval with slight highlight.
    base = (int(rng.integers(25, 65)), int(rng.integers(55, 105)), int(rng.integers(20, 48)))
    outline = (max(0, base[0] - 12), max(0, base[1] - 15), max(0, base[2] - 10))
    draw.ellipse([x1, y1, x2, y2], fill=base, outline=outline, width=2)
    hx1 = x1 + (x2 - x1) * 0.28
    hy1 = y1 + (y2 - y1) * 0.22
    hx2 = x1 + (x2 - x1) * 0.52
    hy2 = y1 + (y2 - y1) * 0.48
    hl = (min(255, base[0] + 35), min(255, base[1] + 45), min(255, base[2] + 25))
    draw.ellipse([hx1, hy1, hx2, hy2], fill=hl)


def _draw_synthetic_distractor(
    draw: ImageDraw.ImageDraw,
    w: int,
    h: int,
    category: str,
    rng: np.random.Generator,
) -> None:
    if category == "bananas":
        x0 = int(rng.integers(w // 6, w // 2))
        y0 = int(rng.integers(h // 6, h // 2))
        draw.rectangle([x0, y0, x0 + w // 3, y0 + h // 6], fill=(230, 205, 45))
    elif category == "limes":
        r = int(rng.integers(min(w, h) // 10, min(w, h) // 5))
        cx = int(rng.integers(r + 8, w - r - 8))
        cy = int(rng.integers(r + 8, h - r - 8))
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(95, 195, 55))
    elif category == "green-apples":
        r = int(rng.integers(min(w, h) // 8, min(w, h) // 4))
        cx = int(rng.integers(r + 8, w - r - 8))
        cy = int(rng.integers(r + 8, h - r - 8))
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(125, 190, 70))
    elif category == "hands":
        x0 = int(rng.integers(w // 8, w // 2))
        y0 = int(rng.integers(h // 4, h // 2))
        draw.rectangle([x0, y0, x0 + w // 3, y0 + h // 3], fill=(210, 165, 135))
    else:
        # Plain textured kitchen counter.
        draw.line([(0, h // 2), (w, h // 2)], fill=(185, 180, 175), width=3)


def generate_synthetic_detector_dataset(
    out_dir: str | Path,
    *,
    positives: int = 24,
    negatives: int = 12,
    width: int = 240,
    height: int = 180,
    seed: int = 7,
) -> Path:
    """Generate a deterministic SYNTHETIC detector dataset for pipeline smoke tests.

    SYNTHETIC — proves software plumbing only, never real-world avocado detection accuracy.
    """
    out = Path(out_dir)
    img_dir = out / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    samples: list[DetectorSample] = []

    for i in range(positives):
        bg = tuple(int(v) for v in rng.integers(160, 240, size=3))
        im = Image.new("RGB", (width, height), bg)
        draw = ImageDraw.Draw(im)
        bw = float(rng.uniform(width * 0.22, width * 0.42))
        bh = float(min(height * 0.72, bw * rng.uniform(1.15, 1.45)))
        x1 = float(rng.uniform(10.0, max(12.0, width - bw - 10.0)))
        y1 = float(rng.uniform(10.0, max(12.0, height - bh - 10.0)))
        box = (round(x1, 2), round(y1, 2), round(x1 + bw, 2), round(y1 + bh, 2))
        _draw_synthetic_avocado(draw, box, rng)

        fname = f"pos_{i:04d}.png"
        im.save(img_dir / fname)
        samples.append(
            DetectorSample(
                sample_id=f"synth-pos-{i:04d}",
                image_path=f"images/{fname}",
                width=width,
                height=height,
                split="",
                domain="synthetic",
                group_id=f"synth-pos-{i:04d}",
                source="synthetic-detector-smoke",
                license="synthetic — not real photos",
                is_negative=False,
                negative_category=None,
                synthetic=True,
                boxes=(box,),
            )
        )

    neg_categories = ("hands", "kitchen-counters", "bananas", "limes", "green-apples")
    for i in range(negatives):
        cat = neg_categories[i % len(neg_categories)]
        bg = tuple(int(v) for v in rng.integers(150, 235, size=3))
        im = Image.new("RGB", (width, height), bg)
        draw = ImageDraw.Draw(im)
        _draw_synthetic_distractor(draw, width, height, cat, rng)

        fname = f"neg_{i:04d}.png"
        im.save(img_dir / fname)
        samples.append(
            DetectorSample(
                sample_id=f"synth-neg-{i:04d}",
                image_path=f"images/{fname}",
                width=width,
                height=height,
                split="",
                domain="synthetic",
                group_id=f"synth-neg-{i:04d}",
                source="synthetic-detector-smoke",
                license="synthetic — not real photos",
                is_negative=True,
                negative_category=cat,
                synthetic=True,
                boxes=(),
            )
        )

    split_samples = assign_detector_splits(samples, seed=f"synth-detector-{seed}", overwrite=True)
    return write_detector_manifest(split_samples, out / "detector_manifest.jsonl")
