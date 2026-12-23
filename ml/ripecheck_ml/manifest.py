"""Dataset manifest (CSV): loading, validation, label derivation and group-aware splits.

One row per photo. Several photos share a ``fruit_id`` (the same physical avocado on
different days), so splits are made by fruit — never by photo — to prevent leakage.
"""

from __future__ import annotations

import csv
import hashlib
import math
import tomllib
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from .paths import CONFIG_DIR

COLUMNS = [
    "sample_id",
    "image_path",
    "fruit_id",
    "session_id",
    "captured_at",
    "device",
    "lighting",
    "cultivar",
    "crop_x",
    "crop_y",
    "crop_size",
    "days_to_ready",
    "days_past_window",
    "firmness_n",
    "cut_check",
    "source",
    "license",
    "provided_stage",
    "label",
    "split",
]
REQUIRED = [
    "sample_id",
    "image_path",
    "fruit_id",
    "session_id",
    "captured_at",
    "days_to_ready",
    "source",
    "license",
]
SPLITS = ("train", "val", "test")


class ManifestError(ValueError):
    def __init__(self, problems: list[str]):
        super().__init__(
            "\n".join(problems[:20]) + (f"\n… and {len(problems) - 20} more" if len(problems) > 20 else "")
        )
        self.problems = problems


@dataclass(frozen=True)
class Stage:
    id: str
    label: str
    description: str
    min_days: float | None = None
    max_days: float | None = None
    min_exclusive: bool = False
    max_inclusive: bool = False

    def contains(self, d: float) -> bool:
        lo_ok = self.min_days is None or (d > self.min_days if self.min_exclusive else d >= self.min_days)
        hi_ok = self.max_days is None or (d <= self.max_days if self.max_inclusive else d < self.max_days)
        return lo_ok and hi_ok


@dataclass(frozen=True)
class LabelConfig:
    """How a manifest row becomes a class.

    ``source = "days"`` (default, our own protocol): label derived from measured
    ``days_to_ready`` via the stage intervals. ``source = "provided"`` (third-party datasets
    that ship their own stage labels): label = ``provided_map[provided_stage]``;
    ``days_to_ready`` is informational and may be empty.
    """

    task: str
    stages: tuple[Stage, ...]
    source: str = "days"
    provided_map: dict = field(default_factory=dict)

    @property
    def ids(self) -> list[str]:
        return [s.id for s in self.stages]

    def classes(self) -> list[dict]:
        return [{"id": s.id, "label": s.label, "description": s.description} for s in self.stages]

    def derive(self, days_to_ready: float, days_past_window: float | None = None) -> str:
        """Label from measured days.

        ``days_past_window`` = days since the end of the fruit's eating window (the last day
        it was still good by firmness/cut check); <= 0 means not past it. When it is known,
        a fruit is "ready" for its whole measured window and "overripe" only after it.
        Without it, the stage intervals approximate the window as ±1 day around the first
        ready day (a documented fallback; see docs/DATA_PROTOCOL.md).
        """
        ids = self.ids
        if days_past_window is not None and "ready" in ids and "overripe" in ids:
            if days_past_window > 0:
                return "overripe"
            if days_to_ready <= 0:
                return "ready"
        matches = [s.id for s in self.stages if s.contains(days_to_ready)]
        if len(matches) != 1:
            raise ValueError(f"days_to_ready={days_to_ready} matches {matches or 'no'} stages; fix labels.toml")
        return matches[0]


def load_label_config(path: Path | None = None) -> LabelConfig:
    data = tomllib.loads((path or CONFIG_DIR / "labels.toml").read_text(encoding="utf-8"))
    stages = tuple(Stage(**s) for s in data["stages"])
    if len({s.id for s in stages}) != len(stages):
        raise ValueError("stage ids must be unique")
    source = data.get("label_source", "days")
    if source not in ("days", "provided"):
        raise ValueError(f"label_source must be 'days' or 'provided', got {source!r}")
    provided = {str(k): str(v) for k, v in data.get("provided_map", {}).items()}
    if source == "provided":
        if not provided:
            raise ValueError("label_source = 'provided' requires a [provided_map] table")
        unknown = sorted(set(provided.values()) - {s.id for s in stages})
        if unknown:
            raise ValueError(f"provided_map targets unknown stage ids: {unknown}")
    return LabelConfig(task=data["task"], stages=stages, source=source, provided_map=provided)


def labels_for_manifest(path: Path) -> LabelConfig:
    """A ``labels.toml`` next to the manifest overrides the project default."""
    local = Path(path).parent / "labels.toml"
    return load_label_config(local if local.is_file() else None)


@dataclass
class Sample:
    sample_id: str
    image_path: str
    fruit_id: str
    session_id: str
    captured_at: str
    days_to_ready: float
    label: str
    source: str
    license: str
    crop: dict | None = None
    split: str | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class Manifest:
    root: Path
    path: Path
    samples: list[Sample]
    labels: LabelConfig

    def sha256(self) -> str:
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def by_split(self, split: str) -> list[Sample]:
        return [s for s in self.samples if s.split == split]

    def resolve(self, s: Sample) -> Path:
        return self.root / s.image_path


def _opt_int(v: str) -> int | None:
    v = (v or "").strip()
    return int(v) if v else None


def load_manifest(path: str | Path, labels: LabelConfig | None = None, *, check_files: bool = True) -> Manifest:
    path = Path(path)
    labels = labels or labels_for_manifest(path)
    provided_mode = labels.source == "provided"
    problems: list[str] = []
    samples: list[Sample] = []
    seen: set[str] = set()
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        missing_cols = [c for c in REQUIRED if c not in (reader.fieldnames or [])]
        if missing_cols:
            raise ManifestError([f"missing required columns: {missing_cols}"])
        for n, row in enumerate(reader, start=2):
            where = f"line {n}"
            for c in REQUIRED:
                if c == "days_to_ready" and provided_mode:
                    continue
                if not (row.get(c) or "").strip():
                    problems.append(f"{where}: empty {c}")
            sid = row.get("sample_id", "")
            if sid in seen:
                problems.append(f"{where}: duplicate sample_id {sid!r}")
            seen.add(sid)
            try:
                datetime.fromisoformat(row["captured_at"].replace("Z", "+00:00"))
            except (ValueError, KeyError, AttributeError):
                problems.append(f"{where}: captured_at is not ISO 8601")
            raw_days = (row.get("days_to_ready") or "").strip()
            provided_stage = (row.get("provided_stage") or "").strip()
            try:
                d = float(raw_days) if raw_days or not provided_mode else math.nan
                if raw_days and not math.isfinite(d):
                    raise ValueError
            except (ValueError, TypeError):
                problems.append(f"{where}: days_to_ready must be a finite number")
                continue
            if provided_mode:
                if provided_stage not in labels.provided_map:
                    problems.append(f"{where}: provided_stage {provided_stage!r} not in labels provided_map")
                    continue
                derived = labels.provided_map[provided_stage]
                basis = f"provided_stage {provided_stage!r}"
            else:
                raw_past = (row.get("days_past_window") or "").strip()
                try:
                    past = float(raw_past) if raw_past else None
                    if past is not None and not math.isfinite(past):
                        raise ValueError
                except ValueError:
                    problems.append(f"{where}: days_past_window must be a finite number or empty")
                    continue
                if past is not None and past > 0 and d > 0:
                    problems.append(
                        f"{where}: days_past_window > 0 but days_to_ready > 0 (window ended before it began)"
                    )
                    continue
                derived = labels.derive(d, past)
                basis = "days_to_ready/days_past_window" if past is not None else "days_to_ready"
            given = (row.get("label") or "").strip()
            if given and given != derived:
                problems.append(f"{where}: label {given!r} disagrees with {basis} → {derived!r}")
            try:
                cx, cy, cs = (_opt_int(row.get(k, "")) for k in ("crop_x", "crop_y", "crop_size"))
            except ValueError:
                problems.append(f"{where}: crop values must be integers")
                continue
            crop = None
            if any(v is not None for v in (cx, cy, cs)):
                if None in (cx, cy, cs) or cs <= 0 or cx < 0 or cy < 0:
                    problems.append(f"{where}: crop_x, crop_y, crop_size must all be set and valid")
                else:
                    crop = {"x": cx, "y": cy, "width": cs, "height": cs}
            split = (row.get("split") or "").strip() or None
            if split and split not in SPLITS:
                problems.append(f"{where}: split must be one of {SPLITS}")
            img = (row.get("image_path") or "").strip()
            if img.startswith("/") or ".." in Path(img).parts:
                problems.append(f"{where}: image_path must be relative to the dataset root")
            elif check_files and img and not (path.parent / img).is_file():
                problems.append(f"{where}: image not found: {img}")
            samples.append(
                Sample(
                    sample_id=sid,
                    image_path=img,
                    fruit_id=row["fruit_id"].strip(),
                    session_id=row["session_id"].strip(),
                    captured_at=row["captured_at"].strip(),
                    days_to_ready=d,
                    label=derived,
                    source=row["source"].strip(),
                    license=row["license"].strip(),
                    crop=crop,
                    split=split,
                    extra={
                        k: row.get(k, "") or ""
                        for k in (
                            "device",
                            "lighting",
                            "cultivar",
                            "firmness_n",
                            "cut_check",
                            "provided_stage",
                        )
                    },
                )
            )
    if problems:
        raise ManifestError(problems)
    return Manifest(root=path.parent, path=path, samples=samples, labels=labels)


def _bucket(key: str, seed: str) -> float:
    h = hashlib.sha256(f"{seed}:{key}".encode()).digest()
    return int.from_bytes(h[:8], "big") / 2**64


def assign_splits(
    manifest: Manifest,
    ratios: tuple[float, float, float] = (0.7, 0.15, 0.15),
    seed: str = "ripecheck-v1",
    *,
    holdout_sessions: list[str] | None = None,
    overwrite: bool = False,
) -> Manifest:
    """Deterministic fruit-level split. Fruits seen in any ``holdout_sessions`` go to test."""
    if abs(sum(ratios) - 1) > 1e-9:
        raise ValueError("ratios must sum to 1")
    holdout = set(holdout_sessions or [])
    held_fruits = {s.fruit_id for s in manifest.samples if s.session_id in holdout}
    fruit_split: dict[str, str] = {}
    for s in manifest.samples:
        if s.split and not overwrite:
            continue
        if s.fruit_id not in fruit_split:
            if s.fruit_id in held_fruits:
                fruit_split[s.fruit_id] = "test"
            else:
                b = _bucket(s.fruit_id, seed)
                fruit_split[s.fruit_id] = "train" if b < ratios[0] else "val" if b < ratios[0] + ratios[1] else "test"
        s.split = fruit_split[s.fruit_id]
    return manifest


def leakage_problems(manifest: Manifest, *, check_sessions: bool = False) -> list[str]:
    out = []
    for key in ("fruit_id",) + (("session_id",) if check_sessions else ()):
        where: dict[str, set[str]] = defaultdict(set)
        for s in manifest.samples:
            if s.split:
                where[getattr(s, key)].add(s.split)
        for k, splits in sorted(where.items()):
            if len(splits) > 1:
                out.append(f"{key} {k!r} appears in splits {sorted(splits)}")
    unsplit = [s.sample_id for s in manifest.samples if not s.split]
    if unsplit:
        out.append(f"{len(unsplit)} samples have no split")
    return out


def split_report(manifest: Manifest) -> dict:
    report: dict = {}
    for split in SPLITS:
        rows = manifest.by_split(split)
        report[split] = {
            "samples": len(rows),
            "fruits": len({s.fruit_id for s in rows}),
            "sessions": sorted({s.session_id for s in rows}),
            "class_samples": dict(Counter(s.label for s in rows)),
            "class_fruits": {c: len({s.fruit_id for s in rows if s.label == c}) for c in manifest.labels.ids},
        }
    train_val_sessions = set(report["train"]["sessions"]) | set(report["val"]["sessions"])
    report["unseen_test_sessions"] = sorted(set(report["test"]["sessions"]) - train_val_sessions)
    return report


def write_manifest(manifest: Manifest, path: Path) -> Path:
    path = Path(path)
    local_labels = manifest.path.parent / "labels.toml"
    if path.parent.resolve() != manifest.path.parent.resolve() and local_labels.is_file():
        (path.parent / "labels.toml").write_text(local_labels.read_text(encoding="utf-8"), encoding="utf-8")
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        for s in manifest.samples:
            crop = s.crop or {}
            w.writerow(
                {
                    "sample_id": s.sample_id,
                    "image_path": s.image_path,
                    "fruit_id": s.fruit_id,
                    "session_id": s.session_id,
                    "captured_at": s.captured_at,
                    "crop_x": crop.get("x", ""),
                    "crop_y": crop.get("y", ""),
                    "crop_size": crop.get("width", ""),
                    "days_to_ready": "" if math.isnan(s.days_to_ready) else s.days_to_ready,
                    "source": s.source,
                    "license": s.license,
                    "label": s.label,
                    "split": s.split or "",
                    **s.extra,
                }
            )
    return path


def is_synthetic(manifest: Manifest) -> bool:
    """A dataset is synthetic if any sample says so or the dataset card is marked synthetic."""
    if any(s.source.strip().lower() == "synthetic" for s in manifest.samples):
        return True
    card = manifest.root / "DATASET_CARD.md"
    return card.is_file() and "synthetic: true" in card.read_text(encoding="utf-8").lower()
