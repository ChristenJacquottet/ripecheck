"""Owner field-collector import and fruit-level split-freeze bridge.

Materializes private field captures from either:
  1. a local exported field bundle (JSONL/JSON + photos from the iOS collector or Web
     field-test export, optionally paired with a ground-truth CSV), or
  2. the owner's private Supabase Postgres + Storage backend authenticated strictly with
     publishable key + owner JWT (``SUPABASE_URL``, ``SUPABASE_PUBLISHABLE_KEY``,
     ``SUPABASE_ACCESS_TOKEN`` — never service-role keys, never signed URLs)

into ``ml/data/field/`` in RipeCheck's canonical manifest format, strictly enforcing:
  - default export of ``train``/``val`` only; explicit ``--include-holdout`` /
    ``--freeze-holdout`` opt-in to export ``phone_test_holdout`` as ``test``,
  - preserved fruit UUID (``fruit_id``) and ``session_id``,
  - retrospective ground-truth derivation via ``days_to_ready = ready_date - local_photo_day``,
    ``days_past_window = local_photo_day - ready_end_date``, and ``LabelConfig.derive``,
  - exact class vocabulary ``('firm', 'breaking', 'ready', 'overripe')``,
  - quarantining incomplete ground truth & simulation captures in ``quarantine.jsonl``
    (never using model predictions as labels),
  - fruit, session, sample, and SHA-256 disjointness across splits plus immutable
    holdout persistence in ``split_freeze.json``.
"""

from __future__ import annotations

import base64
import csv
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import tempfile
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .contract import now_iso
from .datasets import (
    DATA_DIR,
    USER_AGENT,
    DatasetError,
    ImportReport,
    _parse_tz,
    _slug,
    _write_manifest_rows,
    sha256_path,
    write_labels_toml,
)
from .manifest import LabelConfig, leakage_problems, load_label_config, load_manifest, split_report

DEFAULT_FIELD_OUT = DATA_DIR / "field" / "field-collector"
DEFAULT_BUCKET = "field-captures"
FREEZE_FILENAME = "split_freeze.json"
METADATA_FILENAME = "field_metadata.jsonl"
QUARANTINE_FILENAME = "quarantine.jsonl"
MAX_FILENAME_STEM_LEN = 80

FROZEN_HOLDOUT_ROLE = "phone_test_holdout"
VALID_SPLIT_ROLES = ("unassigned", "train", "val", FROZEN_HOLDOUT_ROLE)
SPLIT_ROLE_TO_MANIFEST = {
    "train": "train",
    "val": "val",
    FROZEN_HOLDOUT_ROLE: "test",
}
CANONICAL_STAGES = ("firm", "breaking", "ready", "overripe")
CANONICAL_STAGE_MAP = {s: s for s in CANONICAL_STAGES}
VALID_APP_MODES = ("local", "evaluation")
SUPABASE_CAPTURE_STATUSES = frozenset({"unavailable", "error", "uncertain", "estimate"})
ALLOWED_PREDICTION_STATUSES = frozenset(
    {"unavailable", "error", "uncertain", "estimate", "result", "evaluation-result"}
)
COVERED_PREDICTION_STATUSES = frozenset({"estimate", "result", "evaluation-result"})
INEDIBLE_DEFECT_TOKENS = frozenset({"inedible-defect", "inedible_defect"})
LOCALHOST_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

_SHA256_RE = re.compile(r"^[a-f0-9]{64}$")
_SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")


class FieldSyncError(DatasetError):
    """Raised when field-collector records, credentials, or photo hashes are invalid."""


class SplitFreezeError(FieldSyncError):
    """Raised when fruit, session, sample, or SHA-256 split-freeze/disjointness is violated."""


@dataclass
class FruitRecord:
    fruit_id: str
    session_id: str | None = None
    fruit_code: str | None = None
    cultivar: str = "hass"
    split_role: str = "unassigned"
    frozen_at: str | None = None
    source_context: str = "home"
    perceived_firmness_initial: int | None = None
    ready_date: str | None = None
    ready_end_date: str | None = None
    cut_check_stage: str | None = None
    cut_check_date: str | None = None
    cut_check_notes: str = ""
    inedible_defect: bool = False
    firmness_n: str = ""
    notes: str = ""


@dataclass
class CaptureRecord:
    sample_id: str
    fruit_id: str
    captured_at: str
    image_ref: str
    utc_offset_min: int | None = None
    image_sha256: str | None = None
    crop_x: float | None = None
    crop_y: float | None = None
    crop_size: float | None = None
    image_width: int | None = None
    image_height: int | None = None
    exif_orientation: int = 1
    exposure_s: float | None = None
    iso: float | None = None
    wb_mode: str | None = None
    wb_red: float | None = None
    wb_green: float | None = None
    wb_blue: float | None = None
    device_model: str = "unknown"
    perceived_firmness: int | None = None
    model_id: str | None = None
    model_version: str | None = None
    predicted_stage: str | None = None
    predicted_probs: dict[str, float] | None = None
    prediction_status: str | None = None
    app_mode: str = "local"
    days_to_ready_override: float | None = None
    days_past_window_override: float | None = None
    split_role_override: str | None = None
    session_id_override: str | None = None


@dataclass(frozen=True)
class ResolvedTruth:
    label: str
    days_to_ready: float | None
    days_past_window: float | None
    basis: str
    cut_check: str


@dataclass
class SplitFreezeLedger:
    frozen_holdout_fruits: dict[str, dict[str, Any]] = field(default_factory=dict)
    frozen_holdout_samples: dict[str, dict[str, str]] = field(default_factory=dict)
    fruit_splits: dict[str, str] = field(default_factory=dict)

    @classmethod
    def load(cls, path: Path) -> SplitFreezeLedger:
        if not path.is_file():
            return cls()
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise FieldSyncError(f"corrupt split freeze ledger: {path}")
        raw_samples = raw.get("frozen_holdout_samples") or {}
        if not isinstance(raw_samples, dict):
            raise FieldSyncError(f"corrupt frozen_holdout_samples in split freeze ledger: {path}")
        parsed_samples: dict[str, dict[str, str]] = {}
        for sid, entry in raw_samples.items():
            if not isinstance(entry, dict):
                raise FieldSyncError(f"corrupt frozen_holdout_samples entry for {sid!r}: {path}")
            parsed_samples[str(sid)] = {
                "session_id": str(entry["session_id"]),
                "fruit_id": str(entry["fruit_id"]),
                "image_sha256": str(entry["image_sha256"]).lower(),
                "label": str(entry["label"]),
            }
        return cls(
            frozen_holdout_fruits={str(k): dict(v) for k, v in (raw.get("frozen_holdout_fruits") or {}).items()},
            frozen_holdout_samples=parsed_samples,
            fruit_splits={str(k): str(v) for k, v in (raw.get("fruit_splits") or {}).items()},
        )

    def copy(self) -> SplitFreezeLedger:
        return SplitFreezeLedger(
            frozen_holdout_fruits={
                fid: {
                    **info,
                    "sample_ids": list(info.get("sample_ids", [])),
                    "sha256s": list(info.get("sha256s", [])),
                }
                for fid, info in self.frozen_holdout_fruits.items()
            },
            frozen_holdout_samples={sid: dict(entry) for sid, entry in self.frozen_holdout_samples.items()},
            fruit_splits=dict(self.fruit_splits),
        )

    def frozen_samples_digest(self) -> str | None:
        if not self.frozen_holdout_samples:
            return None
        canonical = json.dumps(
            {sid: self.frozen_holdout_samples[sid] for sid in sorted(self.frozen_holdout_samples)},
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def save(self, path: Path) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema_version": 2,
            "updated_at": now_iso(),
            "frozen_holdout_digest": self.frozen_samples_digest(),
            "frozen_holdout_fruits": {
                fid: {
                    "split_role": FROZEN_HOLDOUT_ROLE,
                    "manifest_split": "test",
                    "session_id": info.get("session_id"),
                    "frozen_at": info.get("frozen_at"),
                    "sample_ids": sorted(set(info.get("sample_ids", []))),
                    "sha256s": sorted(set(info.get("sha256s", []))),
                }
                for fid, info in sorted(self.frozen_holdout_fruits.items())
            },
            "frozen_holdout_samples": {
                sid: {
                    "session_id": entry["session_id"],
                    "fruit_id": entry["fruit_id"],
                    "image_sha256": entry["image_sha256"],
                    "label": entry["label"],
                }
                for sid, entry in sorted(self.frozen_holdout_samples.items())
            },
            "fruit_splits": dict(sorted(self.fruit_splits.items())),
        }
        path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        return path

    def assert_role_allowed(self, fruit_id: str, split_role: str) -> None:
        if split_role not in VALID_SPLIT_ROLES:
            raise FieldSyncError(f"fruit {fruit_id!r} has unknown split_role {split_role!r}")
        if fruit_id in self.frozen_holdout_fruits and split_role != FROZEN_HOLDOUT_ROLE:
            raise SplitFreezeError(
                f"split freeze violation: fruit {fruit_id!r} is frozen as {FROZEN_HOLDOUT_ROLE!r} "
                f"and cannot be reassigned to {split_role!r}"
            )
        prev = self.fruit_splits.get(fruit_id)
        if prev is not None and prev != "unassigned" and prev != split_role:
            raise SplitFreezeError(
                f"split freeze violation: fruit {fruit_id!r} already assigned {prev!r} "
                f"and cannot be reassigned to {split_role!r}"
            )

    def verify_or_pin_holdout_samples(self, current_samples: Mapping[str, dict[str, str]]) -> None:
        """Compare the full immutable ``sample_id -> (session_id, fruit_id, image_sha256, label)`` pin.

        On first freeze/export, records the pin. On replay against an existing pin, fails
        immediately if ANY sample was removed (shrink), added, or mutated in any pinned field.
        """
        normalized = {
            sid: {
                "session_id": str(entry["session_id"]),
                "fruit_id": str(entry["fruit_id"]),
                "image_sha256": str(entry["image_sha256"]).lower(),
                "label": str(entry["label"]),
            }
            for sid, entry in sorted(current_samples.items())
        }
        if not self.frozen_holdout_samples:
            self.frozen_holdout_samples = normalized
            return

        pinned = self.frozen_holdout_samples
        removed = sorted(set(pinned) - set(normalized))
        added = sorted(set(normalized) - set(pinned))
        mutations: list[str] = []
        for sid in sorted(set(pinned) & set(normalized)):
            exp = pinned[sid]
            got = normalized[sid]
            diffs = [
                f"{field}: {exp[field]!r} -> {got[field]!r}"
                for field in ("session_id", "fruit_id", "image_sha256", "label")
                if exp[field] != got[field]
            ]
            if diffs:
                mutations.append(f"{sid} ({', '.join(diffs)})")

        problems: list[str] = []
        if removed:
            problems.append(f"sample(s) removed (shrink): {removed}")
        if added:
            problems.append(f"sample(s) added after freeze: {added}")
        if mutations:
            problems.append(f"sample(s) mutated after freeze: {'; '.join(mutations)}")
        if problems:
            raise SplitFreezeError("holdout replay immutability violation: " + "; ".join(problems))

    def record_fruit(
        self,
        fruit_id: str,
        split_role: str,
        *,
        session_id: str | None,
        sample_ids: set[str],
        sha256s: set[str],
        frozen_at: str | None = None,
        allow_freeze: bool = False,
    ) -> None:
        self.assert_role_allowed(fruit_id, split_role)
        if split_role == FROZEN_HOLDOUT_ROLE:
            existing = self.frozen_holdout_fruits.get(fruit_id)
            if existing is not None:
                prev_sess = existing.get("session_id")
                if prev_sess and session_id and prev_sess != session_id:
                    raise SplitFreezeError(
                        f"holdout replay immutability violation: fruit {fruit_id!r} session_id changed "
                        f"from {prev_sess!r} to {session_id!r}"
                    )
                prev_samples = set(existing.get("sample_ids", []))
                if prev_samples and sample_ids != prev_samples:
                    removed = sorted(prev_samples - sample_ids)
                    added = sorted(sample_ids - prev_samples)
                    raise SplitFreezeError(
                        f"holdout replay immutability violation for fruit {fruit_id!r}: "
                        f"removed={removed}, added={added}"
                    )
                prev_shas = set(existing.get("sha256s", []))
                if prev_shas and sha256s and sha256s != prev_shas:
                    removed_shas = sorted(prev_shas - sha256s)
                    added_shas = sorted(sha256s - prev_shas)
                    raise SplitFreezeError(
                        f"holdout replay immutability violation for fruit {fruit_id!r}: "
                        f"image sha256 set changed (removed={removed_shas}, added={added_shas})"
                    )
                self.frozen_holdout_fruits[fruit_id] = {
                    "split_role": FROZEN_HOLDOUT_ROLE,
                    "manifest_split": "test",
                    "session_id": prev_sess or session_id,
                    "frozen_at": existing.get("frozen_at") or frozen_at,
                    "sample_ids": sorted(prev_samples or sample_ids),
                    "sha256s": sorted(prev_shas or sha256s),
                }
            else:
                if frozen_at is None and not allow_freeze:
                    raise SplitFreezeError(
                        f"unfrozen phone_test_holdout fruit {fruit_id!r} cannot be frozen without "
                        "frozen_at IS NOT NULL or explicit --freeze-holdout"
                    )
                self.frozen_holdout_fruits[fruit_id] = {
                    "split_role": FROZEN_HOLDOUT_ROLE,
                    "manifest_split": "test",
                    "session_id": session_id,
                    "frozen_at": frozen_at or now_iso(),
                    "sample_ids": sorted(sample_ids),
                    "sha256s": sorted(sha256s),
                }
        self.fruit_splits[fruit_id] = split_role


# --------------------------------------------------------------------------- helpers


def _clean_str(val: Any) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    return s or None


def _opt_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    if isinstance(val, bool):
        raise FieldSyncError(f"expected numeric value, got boolean {val!r}")
    f = float(val)
    if not math.isfinite(f):
        raise FieldSyncError(f"non-finite numeric value: {val!r}")
    return f


def _opt_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    if isinstance(val, bool):
        raise FieldSyncError(f"expected integer value, got boolean {val!r}")
    return int(val)


def _opt_bool(val: Any) -> bool:
    if val is None or val == "":
        return False
    if isinstance(val, bool):
        return val
    s = str(val).strip().lower()
    if s in ("true", "1", "yes"):
        return True
    if s in ("false", "0", "no"):
        return False
    raise FieldSyncError(f"expected boolean value, got {val!r}")


def _round_half_up(v: float) -> int:
    return int(math.floor(v + 0.5))


def _safe_filename(stem: str, suffix: str, *, collision_index: int | None = None) -> str:
    clean_suffix = suffix.lower() if suffix and re.fullmatch(r"\.[A-Za-z0-9]{1,8}", suffix) else ".jpg"
    base = _SAFE_STEM_RE.sub("_", stem).strip("._") or "capture"
    if collision_index is None:
        clean_stem = base[:MAX_FILENAME_STEM_LEN] or "capture"
    else:
        tag = f"_{collision_index}"
        max_base = max(1, MAX_FILENAME_STEM_LEN - len(tag))
        trimmed = base[:max_base].rstrip("._") or "capture"[:max_base]
        clean_stem = f"{trimmed}{tag}"
    return f"{clean_stem}{clean_suffix}"


def _contains_inedible_defect_token(text: str) -> bool:
    low = text.lower()
    return any(tok in low for tok in INEDIBLE_DEFECT_TOKENS)


def _parse_cut_check_stage_and_defect(
    raw_stage: Any,
    raw_defect: Any,
    raw_notes: Any,
) -> tuple[str | None, bool, str]:
    """Keep internal/inedible defects separate from the 4-class ripeness stage.

    Accepts ``'inedible-defect'`` / ``'inedible_defect'`` in ``cut_check_stage`` or defect notes
    without crashing or creating a 5th ripeness stage, while still strictly rejecting invalid
    stage names such as ``'underripe'`` or ``'ripe'``.
    """
    notes = _clean_str(raw_notes) or ""
    defect = _opt_bool(raw_defect) or _contains_inedible_defect_token(notes)
    stage_str = _clean_str(raw_stage)
    if stage_str is not None and stage_str.lower() in INEDIBLE_DEFECT_TOKENS:
        defect = True
        stage = None
        if not _contains_inedible_defect_token(notes):
            notes = f"{stage_str}; {notes}" if notes else stage_str
    else:
        stage = validate_stage(stage_str, field_name="cut_check_stage")
    return stage, defect, notes


def _normalize_split_role(raw: Any, *, default: str = "unassigned") -> str:
    val = _clean_str(raw)
    if val is None:
        return default
    role = val.lower()
    if role == "test":
        role = FROZEN_HOLDOUT_ROLE
    if role not in VALID_SPLIT_ROLES:
        raise FieldSyncError(f"invalid split_role {raw!r}; expected one of {VALID_SPLIT_ROLES}")
    return role


def validate_stage(raw: Any, *, field_name: str = "cut_check_stage") -> str | None:
    """Validate an exact contract stage in ``('firm', 'breaking', 'ready', 'overripe')``."""
    val = _clean_str(raw)
    if val is None:
        return None
    stage = val.lower()
    if stage not in CANONICAL_STAGES:
        raise FieldSyncError(f"invalid {field_name} {raw!r}; must be one of {CANONICAL_STAGES}")
    return stage


def capture_local_date(capture: CaptureRecord, fallback_zone: timezone) -> date:
    """Convert ``captured_at`` to the capture's local calendar date (preferring ``utc_offset_min``)."""
    dt = datetime.fromisoformat(capture.captured_at.replace("Z", "+00:00"))
    zone = timezone(timedelta(minutes=capture.utc_offset_min)) if capture.utc_offset_min is not None else fallback_zone
    return dt.astimezone(zone).date()


def resolve_ground_truth(
    capture: CaptureRecord,
    fruit: FruitRecord,
    *,
    fallback_zone: timezone,
    label_cfg: LabelConfig,
    fruit_capture_dates: set[date],
) -> tuple[ResolvedTruth | None, str | None]:
    """Resolve honest retrospective ground truth for one capture (never uses model predictions).

    Resolution order:
      1. Explicit per-capture ``days_to_ready_override`` (+ optional ``days_past_window_override``).
      2. Fruit-level ``ready_date`` (+ optional ``ready_end_date``):
         ``days_to_ready = ready_date - local_photo_day``,
         ``days_past_window = local_photo_day - ready_end_date``,
         then ``label_cfg.derive(days_to_ready, days_past_window)``.
      3. Fruit-level ``cut_check_stage`` in ``('firm', 'breaking', 'ready', 'overripe')``
         without ``ready_date``:
         - if ``cut_check_date`` is set, applies only to captures taken on ``cut_check_date``;
         - otherwise applies only when all captures of this fruit occur on a single local day.
      4. Otherwise returns ``(None, reason)`` so the capture is quarantined.
    """
    local_day = capture_local_date(capture, fallback_zone)
    cut_stage = validate_stage(fruit.cut_check_stage, field_name="cut_check_stage")
    manifest_cut_check = _clean_str(fruit.cut_check_notes) or (cut_stage or "")

    if capture.days_to_ready_override is not None:
        days = float(capture.days_to_ready_override)
        past = float(capture.days_past_window_override) if capture.days_past_window_override is not None else None
        if past is not None and past > 0 and days > 0:
            return None, f"{capture.sample_id}: days_past_window > 0 while days_to_ready > 0"
        return (
            ResolvedTruth(
                label=label_cfg.derive(days, past),
                days_to_ready=days,
                days_past_window=past,
                basis="days_to_ready_override",
                cut_check=manifest_cut_check,
            ),
            None,
        )

    if fruit.ready_date:
        ready_d = date.fromisoformat(fruit.ready_date)
        days = float((ready_d - local_day).days)
        past = None
        if fruit.ready_end_date:
            end_d = date.fromisoformat(fruit.ready_end_date)
            if end_d < ready_d:
                raise FieldSyncError(
                    f"fruit {fruit.fruit_id!r} has ready_end_date {fruit.ready_end_date} "
                    f"< ready_date {fruit.ready_date}"
                )
            past = float((local_day - end_d).days)
        return (
            ResolvedTruth(
                label=label_cfg.derive(days, past),
                days_to_ready=days,
                days_past_window=past,
                basis="ready_date",
                cut_check=manifest_cut_check,
            ),
            None,
        )

    if cut_stage is not None:
        if fruit.cut_check_date:
            cut_d = date.fromisoformat(fruit.cut_check_date)
            if local_day != cut_d:
                return (
                    None,
                    f"{capture.sample_id}: capture day {local_day} != cut_check_date {cut_d} without ready_date",
                )
        elif len(fruit_capture_dates) > 1:
            return (
                None,
                f"{capture.sample_id}: multi-day fruit {fruit.fruit_id!r} has cut_check_stage "
                "without ready_date or cut_check_date",
            )
        return (
            ResolvedTruth(
                label=cut_stage,
                days_to_ready=None,
                days_past_window=None,
                basis="cut_check_stage",
                cut_check=manifest_cut_check,
            ),
            None,
        )

    if fruit.inedible_defect:
        return (
            None,
            f"{capture.sample_id}: fruit {fruit.fruit_id!r} has inedible_defect without 4-class ripeness ground truth",
        )

    return None, f"{capture.sample_id}: incomplete ground truth for fruit {fruit.fruit_id!r}"


# --------------------------------------------------------------------------- parsing records


def parse_fruit_dict(raw: Mapping[str, Any], *, default_split_role: str = "unassigned") -> FruitRecord:
    fid = _clean_str(raw.get("fruit_id")) or _clean_str(raw.get("fruit_uuid"))
    if not fid:
        raise FieldSyncError("fruit record missing non-empty fruit_id")
    firmness = _opt_int(raw.get("perceived_firmness_initial"))
    if firmness is not None and not 1 <= firmness <= 5:
        raise FieldSyncError(f"fruit {fid!r}: perceived_firmness_initial must be 1..5, got {firmness}")
    cut_stage, inedible_defect, cut_notes = _parse_cut_check_stage_and_defect(
        raw.get("cut_check_stage"),
        raw.get("inedible_defect"),
        _clean_str(raw.get("cut_check_notes")) or _clean_str(raw.get("cut_check")),
    )
    raw_role = _clean_str(raw.get("split_role")) or _clean_str(raw.get("split"))
    return FruitRecord(
        fruit_id=fid,
        session_id=_clean_str(raw.get("session_id")),
        fruit_code=_clean_str(raw.get("fruit_code")),
        cultivar=_clean_str(raw.get("cultivar")) or "hass",
        split_role=_normalize_split_role(raw_role, default=default_split_role),
        frozen_at=_clean_str(raw.get("frozen_at")),
        source_context=_clean_str(raw.get("source_context")) or "home",
        perceived_firmness_initial=firmness,
        ready_date=_clean_str(raw.get("ready_date")),
        ready_end_date=_clean_str(raw.get("ready_end_date")),
        cut_check_stage=cut_stage,
        cut_check_date=_clean_str(raw.get("cut_check_date")),
        cut_check_notes=cut_notes,
        inedible_defect=inedible_defect,
        firmness_n=_clean_str(raw.get("firmness_n")) or "",
        notes=_clean_str(raw.get("notes")) or "",
    )


def parse_capture_dict(raw: Mapping[str, Any]) -> CaptureRecord:
    sid = _clean_str(raw.get("capture_id")) or _clean_str(raw.get("sample_id"))
    fid = _clean_str(raw.get("fruit_id")) or _clean_str(raw.get("fruit_uuid"))
    captured_at = _clean_str(raw.get("captured_at"))
    image_ref = (
        _clean_str(raw.get("storage_path")) or _clean_str(raw.get("image_file")) or _clean_str(raw.get("image_path"))
    )
    if not sid or not fid or not captured_at or not image_ref:
        raise FieldSyncError(
            "capture record requires capture_id/sample_id, fruit_id, captured_at, and storage_path/image_file"
        )
    try:
        datetime.fromisoformat(captured_at.replace("Z", "+00:00"))
    except ValueError as exc:
        raise FieldSyncError(f"capture {sid!r}: invalid captured_at {captured_at!r}") from exc

    utc_offset_min = _opt_int(raw.get("utc_offset_min"))
    if utc_offset_min is not None and not -720 <= utc_offset_min <= 840:
        raise FieldSyncError(f"capture {sid!r}: utc_offset_min out of range (-720..840): {utc_offset_min}")

    crop_obj = raw.get("crop")
    if isinstance(crop_obj, Mapping):
        cx = _opt_float(crop_obj.get("x"))
        cy = _opt_float(crop_obj.get("y"))
        raw_cs = crop_obj.get("size") if crop_obj.get("size") is not None else crop_obj.get("width")
        cs = _opt_float(raw_cs)
    else:
        cx = _opt_float(raw.get("crop_x"))
        cy = _opt_float(raw.get("crop_y"))
        cs = _opt_float(raw.get("crop_size"))

    img_sha = _clean_str(raw.get("image_sha256"))
    photo_sha = _clean_str(raw.get("photo_sha256"))
    alias_sha = _clean_str(raw.get("sha256"))
    if img_sha and photo_sha and img_sha.lower() != photo_sha.lower():
        raise FieldSyncError(f"capture {sid!r}: image_sha256 disagrees with photo_sha256")
    sha = img_sha or photo_sha or alias_sha
    if sha is not None:
        sha = sha.lower()
        if not _SHA256_RE.fullmatch(sha):
            raise FieldSyncError(f"capture {sid!r}: invalid image_sha256 {sha!r}")

    firmness = _opt_int(raw.get("perceived_firmness"))
    if firmness is not None and not 1 <= firmness <= 5:
        raise FieldSyncError(f"capture {sid!r}: perceived_firmness must be 1..5, got {firmness}")

    exif_orientation = _opt_int(raw.get("exif_orientation"))
    if exif_orientation is None:
        exif_orientation = 1
    elif not 1 <= exif_orientation <= 8:
        raise FieldSyncError(f"capture {sid!r}: exif_orientation must be 1..8, got {exif_orientation}")

    exif_obj = raw.get("exif")
    iso_val = _opt_float(raw.get("iso"))
    if iso_val is None and isinstance(exif_obj, Mapping):
        iso_val = _opt_float(exif_obj.get("iso"))

    probs = raw.get("predicted_probs")
    if probs is None:
        probs = raw.get("probabilities")
    if probs is not None:
        if not isinstance(probs, dict):
            raise FieldSyncError(f"capture {sid!r}: predicted_probs must be a JSON object or null")
        parsed_probs: dict[str, float] | None = {}
        for k, v in probs.items():
            fv = _opt_float(v)
            if fv is None:
                raise FieldSyncError(f"capture {sid!r}: probability for {k!r} must be a finite number")
            parsed_probs[str(k)] = fv
    else:
        parsed_probs = None

    raw_pred_stage = _clean_str(raw.get("predicted_stage")) or _clean_str(raw.get("top_class"))
    if raw_pred_stage is not None and raw_pred_stage.lower() in CANONICAL_STAGES:
        raw_pred_stage = raw_pred_stage.lower()

    app_mode = _clean_str(raw.get("app_mode")) or "local"
    pred_status = _clean_str(raw.get("status"))

    # Validate exact status + prediction payload consistency for non-simulation records.
    # Simulation captures (app_mode='simulation' or status='simulated-result') are quarantined in sync_field_records.
    if app_mode != "simulation" and pred_status != "simulated-result":
        if pred_status is not None:
            if pred_status not in ALLOWED_PREDICTION_STATUSES:
                raise FieldSyncError(
                    f"capture {sid!r}: invalid status {pred_status!r}; "
                    f"expected one of {sorted(ALLOWED_PREDICTION_STATUSES)}"
                )
            if pred_status in ("unavailable", "error"):
                if raw_pred_stage is not None or parsed_probs is not None:
                    raise FieldSyncError(
                        f"capture {sid!r}: status {pred_status!r} requires null top_class/predicted_stage "
                        "and null probabilities/predicted_probs"
                    )
            elif pred_status in COVERED_PREDICTION_STATUSES:
                if raw_pred_stage is None or not parsed_probs:
                    raise FieldSyncError(
                        f"capture {sid!r}: status {pred_status!r} requires non-null top_class/predicted_stage "
                        "and non-empty probabilities/predicted_probs"
                    )
                if raw_pred_stage not in CANONICAL_STAGES:
                    raise FieldSyncError(
                        f"capture {sid!r}: invalid predicted_stage/top_class {raw_pred_stage!r}; "
                        f"must be one of {CANONICAL_STAGES}"
                    )
        elif raw_pred_stage is not None or parsed_probs is not None:
            raise FieldSyncError(
                f"capture {sid!r}: prediction payload present without explicit status "
                "(refusing to infer a covered prediction from probabilities)"
            )

    raw_role = _clean_str(raw.get("split_role")) or _clean_str(raw.get("split"))
    split_override = _normalize_split_role(raw_role) if raw_role is not None else None

    return CaptureRecord(
        sample_id=sid,
        fruit_id=fid,
        captured_at=captured_at,
        image_ref=image_ref,
        utc_offset_min=utc_offset_min,
        image_sha256=sha,
        crop_x=cx,
        crop_y=cy,
        crop_size=cs,
        image_width=_opt_int(raw.get("image_width")),
        image_height=_opt_int(raw.get("image_height")),
        exif_orientation=exif_orientation,
        exposure_s=_opt_float(raw.get("exposure_s")),
        iso=iso_val,
        wb_mode=_clean_str(raw.get("wb_mode")),
        wb_red=_opt_float(raw.get("wb_red")),
        wb_green=_opt_float(raw.get("wb_green")),
        wb_blue=_opt_float(raw.get("wb_blue")),
        device_model=_clean_str(raw.get("device_model")) or _clean_str(raw.get("device")) or "unknown",
        perceived_firmness=firmness,
        model_id=_clean_str(raw.get("model_id")),
        model_version=_clean_str(raw.get("model_version")),
        predicted_stage=raw_pred_stage,
        predicted_probs=parsed_probs,
        prediction_status=pred_status,
        app_mode=app_mode,
        days_to_ready_override=_opt_float(raw.get("days_to_ready")),
        days_past_window_override=_opt_float(raw.get("days_past_window")),
        split_role_override=split_override,
        session_id_override=_clean_str(raw.get("session_id")),
    )


def _read_json_or_jsonl(path: Path) -> list[dict[str, Any]]:
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        return []
    if path.suffix.lower() == ".json":
        data = json.loads(text)
        if isinstance(data, list):
            return [dict(item) for item in data]
        if isinstance(data, dict):
            return [data]
        raise FieldSyncError(f"{path}: expected JSON array or object")
    rows: list[dict[str, Any]] = []
    for n, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        obj = json.loads(line)
        if not isinstance(obj, dict):
            raise FieldSyncError(f"{path}:{n}: expected JSON object per line")
        rows.append(obj)
    return rows


def _resolve_bundle_photo(bundle_dir: Path, image_ref: str) -> Path | None:
    """Resolve a photo path strictly inside ``bundle_dir`` (blocks path traversal)."""
    root = bundle_dir.resolve()
    ref_norm = image_ref.replace("\\", "/").lstrip("/")
    candidates = [
        bundle_dir / ref_norm,
        bundle_dir / "photos" / ref_norm,
        bundle_dir / "images" / ref_norm,
        bundle_dir / Path(ref_norm).name,
        bundle_dir / "photos" / Path(ref_norm).name,
        bundle_dir / "images" / Path(ref_norm).name,
    ]
    for candidate in candidates:
        resolved = candidate.resolve()
        try:
            resolved.relative_to(root)
        except ValueError:
            continue
        if resolved.is_file():
            return resolved
    return None


def _apply_ground_truth_csv(
    csv_path: Path,
    fruits: dict[str, FruitRecord],
    captures: list[CaptureRecord],
    *,
    default_split_role: str,
) -> None:
    by_sample = {c.sample_id: c for c in captures}
    with csv_path.open("r", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            row = {k: (v or "").strip() for k, v in row.items()}
            sid = row.get("sample_id")
            fid = row.get("fruit_id")
            if sid and sid in by_sample:
                cap = by_sample[sid]
                if row.get("days_to_ready"):
                    cap.days_to_ready_override = float(row["days_to_ready"])
                if row.get("days_past_window"):
                    cap.days_past_window_override = float(row["days_past_window"])
                if row.get("split_role") or row.get("split"):
                    cap.split_role_override = _normalize_split_role(row.get("split_role") or row.get("split"))
                continue
            if not fid:
                continue
            existing = fruits.get(fid)
            if existing is None:
                fruits[fid] = parse_fruit_dict(row, default_split_role=default_split_role)
            else:
                if row.get("session_id") and not existing.session_id:
                    existing.session_id = row["session_id"]
                if row.get("ready_date"):
                    existing.ready_date = row["ready_date"]
                if row.get("ready_end_date"):
                    existing.ready_end_date = row["ready_end_date"]
                if (
                    row.get("cut_check_stage")
                    or row.get("inedible_defect")
                    or row.get("cut_check_notes")
                    or row.get("cut_check")
                ):
                    csv_stage, csv_defect, csv_notes = _parse_cut_check_stage_and_defect(
                        row.get("cut_check_stage"),
                        row.get("inedible_defect"),
                        row.get("cut_check_notes") or row.get("cut_check") or existing.cut_check_notes,
                    )
                    if csv_stage is not None:
                        existing.cut_check_stage = csv_stage
                    if csv_defect:
                        existing.inedible_defect = True
                    if csv_notes:
                        existing.cut_check_notes = csv_notes
                if row.get("cut_check_date"):
                    existing.cut_check_date = row["cut_check_date"]
                if row.get("cultivar"):
                    existing.cultivar = row["cultivar"]
                if row.get("firmness_n"):
                    existing.firmness_n = row["firmness_n"]
                if row.get("split_role") or row.get("split"):
                    role = _normalize_split_role(row.get("split_role") or row.get("split"))
                    if existing.split_role != "unassigned" and existing.split_role != role:
                        raise SplitFreezeError(
                            f"fruit {fid!r} has conflicting split_role values: {existing.split_role!r} vs {role!r}"
                        )
                    existing.split_role = role


def load_local_bundle(
    bundle_dir: str | Path,
    *,
    ground_truth: str | Path | None = None,
    default_split_role: str = "unassigned",
) -> tuple[dict[str, FruitRecord], list[CaptureRecord], Callable[[CaptureRecord, Path], Path | None]]:
    """Read an iOS or Web exported field bundle directory into normalized fruit/capture records."""
    bundle = Path(bundle_dir)
    if not bundle.is_dir():
        raise FieldSyncError(f"field bundle directory not found: {bundle}")

    fruits: dict[str, FruitRecord] = {}
    captures: list[CaptureRecord] = []

    fruit_files = [p for name in ("fruits.jsonl", "fruits.json") if (p := bundle / name).is_file()]
    for fp in fruit_files:
        for raw in _read_json_or_jsonl(fp):
            rec = parse_fruit_dict(raw, default_split_role=default_split_role)
            prev = fruits.get(rec.fruit_id)
            if prev is not None and prev.split_role != rec.split_role:
                raise SplitFreezeError(
                    f"fruit {rec.fruit_id!r} listed with conflicting split_role values: "
                    f"{prev.split_role!r} vs {rec.split_role!r}"
                )
            fruits[rec.fruit_id] = rec

    capture_files = [
        p
        for name in ("captures.jsonl", "captures.json", "field-bundle.jsonl", "field-bundle.json")
        if (p := bundle / name).is_file()
    ]
    if not capture_files:
        capture_files = sorted(bundle.glob("ripecheck-field-log-*.jsonl"))
    if not capture_files:
        raise FieldSyncError(
            f"no captures file found in {bundle} (expected captures.jsonl, field-bundle.jsonl, "
            "or ripecheck-field-log-*.jsonl)"
        )

    for cp in capture_files:
        for raw in _read_json_or_jsonl(cp):
            cap = parse_capture_dict(raw)
            captures.append(cap)
            embedded_role = _clean_str(raw.get("split_role")) or _clean_str(raw.get("split")) or default_split_role
            embedded_fruit = parse_fruit_dict(
                {
                    "fruit_id": cap.fruit_id,
                    "session_id": raw.get("session_id"),
                    "fruit_code": raw.get("fruit_code"),
                    "cultivar": raw.get("cultivar"),
                    "split_role": embedded_role,
                    "frozen_at": raw.get("frozen_at"),
                    "source_context": raw.get("source_context"),
                    "perceived_firmness_initial": raw.get("perceived_firmness_initial"),
                    "ready_date": raw.get("ready_date"),
                    "ready_end_date": raw.get("ready_end_date"),
                    "cut_check_stage": raw.get("cut_check_stage"),
                    "cut_check_date": raw.get("cut_check_date"),
                    "cut_check_notes": _clean_str(raw.get("cut_check_notes")) or _clean_str(raw.get("cut_check")),
                    "inedible_defect": raw.get("inedible_defect"),
                    "firmness_n": raw.get("firmness_n"),
                    "notes": raw.get("notes"),
                },
                default_split_role=default_split_role,
            )
            if cap.fruit_id not in fruits:
                fruits[cap.fruit_id] = embedded_fruit
            else:
                existing = fruits[cap.fruit_id]
                if existing.ready_date is None and embedded_fruit.ready_date is not None:
                    existing.ready_date = embedded_fruit.ready_date
                if existing.ready_end_date is None and embedded_fruit.ready_end_date is not None:
                    existing.ready_end_date = embedded_fruit.ready_end_date
                if existing.cut_check_stage is None and embedded_fruit.cut_check_stage is not None:
                    existing.cut_check_stage = embedded_fruit.cut_check_stage
                if existing.cut_check_date is None and embedded_fruit.cut_check_date is not None:
                    existing.cut_check_date = embedded_fruit.cut_check_date
                if not existing.cut_check_notes and embedded_fruit.cut_check_notes:
                    existing.cut_check_notes = embedded_fruit.cut_check_notes
                if embedded_fruit.inedible_defect:
                    existing.inedible_defect = True
                if existing.frozen_at is None and embedded_fruit.frozen_at is not None:
                    existing.frozen_at = embedded_fruit.frozen_at

    gt_path = Path(ground_truth) if ground_truth else (bundle / "ground-truth.csv")
    if gt_path.is_file():
        _apply_ground_truth_csv(gt_path, fruits, captures, default_split_role=default_split_role)
    elif ground_truth is not None:
        raise FieldSyncError(f"ground-truth CSV not found: {ground_truth}")

    def _fetch_local(cap: CaptureRecord, dest: Path) -> Path | None:
        src = _resolve_bundle_photo(bundle, cap.image_ref)
        if src is None:
            return None
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        return dest

    return fruits, captures, _fetch_local


# --------------------------------------------------------------------------- Supabase REST + Storage client


def _decode_b64url_json(segment: str) -> dict[str, Any] | None:
    if not segment:
        return None
    try:
        padded = segment + "=" * (-len(segment) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
        obj = json.loads(decoded.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return obj if isinstance(obj, dict) else None


def _decode_jwt_payload(token: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) not in (2, 3) or not parts[0] or not parts[1]:
        return None
    return _decode_b64url_json(parts[1])


def _validate_supabase_url(url: str) -> str:
    clean = url.strip().rstrip("/")
    if not clean:
        raise FieldSyncError("SUPABASE_URL environment variable is required for --from-supabase")
    parsed = urllib.parse.urlparse(clean)
    if parsed.scheme not in ("https", "http") or not parsed.netloc or not parsed.hostname:
        raise FieldSyncError("SUPABASE_URL must be a valid https:// URL (or http://localhost for local dev)")
    if parsed.username is not None or parsed.password is not None:
        raise FieldSyncError("SUPABASE_URL must not embed credentials")
    if parsed.scheme == "http" and parsed.hostname.lower() not in LOCALHOST_HOSTS:
        raise FieldSyncError(
            f"SUPABASE_URL must use https:// for non-localhost remote host {parsed.hostname!r}; "
            "plain http:// is allowed only for localhost / 127.0.0.1 / ::1"
        )
    return clean


def _validate_publishable_key(key: str, *, var_name: str = "SUPABASE_PUBLISHABLE_KEY") -> str:
    clean = key.strip()
    if not clean:
        raise FieldSyncError(
            f"{var_name} (or SUPABASE_ANON_KEY) is required for --from-supabase "
            "(publishable/anon key + owner user JWT only; never service-role or secret keys)"
        )
    if clean.lower().startswith("sb_secret_"):
        raise FieldSyncError(
            f"{var_name} uses a forbidden sb_secret_ key; use a publishable/anon key + owner user JWT under RLS"
        )
    payload = _decode_jwt_payload(clean)
    if payload is not None and str(payload.get("role", "")).lower() == "service_role":
        raise FieldSyncError(
            f"{var_name} carries a forbidden service_role JWT; use a publishable/anon key + owner user JWT under RLS"
        )
    return clean


def _validate_owner_jwt(token: str, *, var_name: str = "SUPABASE_OWNER_JWT") -> str:
    clean = token.strip()
    if not clean:
        raise FieldSyncError(
            f"{var_name} (or SUPABASE_ACCESS_TOKEN) is required for --from-supabase "
            "(publishable/anon key + signed-in owner user JWT only; never service-role or secret keys)"
        )
    if clean.lower().startswith("sb_secret_"):
        raise FieldSyncError(
            f"{var_name} uses a forbidden sb_secret_ key; authenticate with a signed-in owner user JWT"
        )
    if clean.lower().startswith("sb_publishable_"):
        raise FieldSyncError(f"{var_name} must be a signed-in owner user JWT, not a publishable key")
    parts = clean.split(".")
    if len(parts) != 3 or not all(parts):
        raise FieldSyncError(f"{var_name} must be a signed-in owner user JWT (header.payload.signature)")
    header = _decode_b64url_json(parts[0])
    payload = _decode_b64url_json(parts[1])
    if header is None or payload is None:
        raise FieldSyncError(f"{var_name} must be a valid JWT with JSON header and payload")
    role = str(payload.get("role", "")).lower()
    if role == "service_role":
        raise FieldSyncError(
            f"{var_name} carries a forbidden service_role JWT; authenticate strictly as the owner user under RLS"
        )
    if role == "anon":
        raise FieldSyncError(f"{var_name} carries an anon JWT; authenticate with a signed-in owner user JWT")
    return clean


@dataclass(frozen=True)
class SupabaseConfig:
    """Owner-RLS Supabase configuration using HTTPS + publishable/anon key + owner user JWT only."""

    url: str
    publishable_key: str
    access_token: str
    bucket: str = DEFAULT_BUCKET

    def __post_init__(self) -> None:
        clean_url = _validate_supabase_url(self.url)
        clean_key = _validate_publishable_key(self.publishable_key)
        clean_tok = _validate_owner_jwt(self.access_token)
        if clean_tok == clean_key:
            raise FieldSyncError("owner user JWT must be distinct from the publishable/anon key")
        object.__setattr__(self, "url", clean_url)
        object.__setattr__(self, "publishable_key", clean_key)
        object.__setattr__(self, "access_token", clean_tok)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None, *, bucket: str = DEFAULT_BUCKET) -> SupabaseConfig:
        source = os.environ if env is None else env
        url = _validate_supabase_url(source.get("SUPABASE_URL") or "")

        for forbidden_var in ("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"):
            if (source.get(forbidden_var) or "").strip():
                raise FieldSyncError(
                    f"{forbidden_var} is forbidden in pull-field; authenticate strictly under owner RLS "
                    "using SUPABASE_PUBLISHABLE_KEY/SUPABASE_ANON_KEY + SUPABASE_OWNER_JWT"
                )

        raw_pub = (source.get("SUPABASE_PUBLISHABLE_KEY") or "").strip()
        raw_anon = (source.get("SUPABASE_ANON_KEY") or "").strip()
        if raw_pub:
            _validate_publishable_key(raw_pub, var_name="SUPABASE_PUBLISHABLE_KEY")
        if raw_anon:
            _validate_publishable_key(raw_anon, var_name="SUPABASE_ANON_KEY")
        publishable_key = raw_pub or raw_anon
        if not publishable_key:
            raise FieldSyncError(
                "SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) environment variable is required "
                "for --from-supabase (publishable/anon key + owner JWT only; never service-role keys)"
            )

        raw_owner_jwt = (source.get("SUPABASE_OWNER_JWT") or "").strip()
        raw_access_token = (source.get("SUPABASE_ACCESS_TOKEN") or "").strip()
        if raw_owner_jwt:
            _validate_owner_jwt(raw_owner_jwt, var_name="SUPABASE_OWNER_JWT")
        if raw_access_token:
            _validate_owner_jwt(raw_access_token, var_name="SUPABASE_ACCESS_TOKEN")
        access_token = raw_owner_jwt or raw_access_token
        if not access_token:
            raise FieldSyncError(
                "SUPABASE_OWNER_JWT (or SUPABASE_ACCESS_TOKEN) environment variable is required "
                "for --from-supabase (never hardcode credentials or use service-role keys)"
            )
        return cls(url=url, publishable_key=publishable_key, access_token=access_token, bucket=bucket)


class SupabaseFieldClient:
    """Thin stdlib client for owner-RLS PostgREST tables and private Storage downloads (no signed URLs)."""

    def __init__(
        self,
        config: SupabaseConfig,
        *,
        timeout: int = 60,
        page_size: int = 1000,
        urlopen: Callable[..., Any] = urllib.request.urlopen,
    ):
        self.config = config
        self.timeout = timeout
        self.page_size = page_size
        self._urlopen = urlopen

    def _headers(self, extra: Mapping[str, str] | None = None) -> dict[str, str]:
        headers = {
            "User-Agent": USER_AGENT,
            "apikey": self.config.publishable_key,
            "Authorization": f"Bearer {self.config.access_token}",
        }
        if extra:
            headers.update(extra)
        return headers

    def fetch_table(self, table: str, *, order: str) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        offset = 0
        while True:
            query = urllib.parse.urlencode({"select": "*", "order": order})
            url = f"{self.config.url}/rest/v1/{table}?{query}"
            headers = self._headers(
                {
                    "Accept": "application/json",
                    "Range-Unit": "items",
                    "Range": f"{offset}-{offset + self.page_size - 1}",
                }
            )
            req = urllib.request.Request(url, headers=headers)
            with self._urlopen(req, timeout=self.timeout) as resp:
                chunk = json.loads(resp.read().decode("utf-8"))
            if not isinstance(chunk, list):
                raise FieldSyncError(f"unexpected PostgREST response for {table}: expected list")
            rows.extend(chunk)
            if len(chunk) < self.page_size:
                break
            offset += self.page_size
        return rows

    def download_object(self, storage_path: str, dest: Path, *, expected_sha256: str | None = None) -> Path:
        clean_path = storage_path.lstrip("/")
        if not clean_path or ".." in Path(clean_path).parts:
            raise FieldSyncError(f"unsafe storage_path: {storage_path!r}")
        if dest.is_file() and expected_sha256 and sha256_path(dest) == expected_sha256.lower():
            return dest

        dest.parent.mkdir(parents=True, exist_ok=True)
        quoted = "/".join(urllib.parse.quote(part, safe="") for part in clean_path.split("/"))
        url = f"{self.config.url}/storage/v1/object/{urllib.parse.quote(self.config.bucket, safe='')}/{quoted}"
        req = urllib.request.Request(url, headers=self._headers())
        tmp = dest.with_suffix(dest.suffix + ".part")
        with self._urlopen(req, timeout=self.timeout) as resp, tmp.open("wb") as out:
            while buf := resp.read(1 << 20):
                out.write(buf)
        tmp.replace(dest)
        return dest


def load_supabase_source(
    client: SupabaseFieldClient,
) -> tuple[dict[str, FruitRecord], list[CaptureRecord], Callable[[CaptureRecord, Path], Path | None]]:
    raw_fruits = client.fetch_table("field_fruits", order="fruit_id.asc")
    raw_captures = client.fetch_table("field_captures", order="captured_at.asc,capture_id.asc")
    fruits = {rec.fruit_id: rec for rec in (parse_fruit_dict(r) for r in raw_fruits)}
    captures: list[CaptureRecord] = []
    for raw in raw_captures:
        cap = parse_capture_dict(raw)
        if cap.prediction_status not in SUPABASE_CAPTURE_STATUSES:
            raise FieldSyncError(
                f"Supabase capture {cap.sample_id!r} must have status in "
                f"{sorted(SUPABASE_CAPTURE_STATUSES)}, got {cap.prediction_status!r}"
            )
        if cap.prediction_status == "uncertain" and cap.predicted_stage is not None:
            raise FieldSyncError(
                f"Supabase capture {cap.sample_id!r} with status='uncertain' must have null predicted_stage"
            )
        if cap.image_sha256 is None:
            raise FieldSyncError(f"Supabase capture {cap.sample_id!r} is missing required image_sha256")
        captures.append(cap)

    def _fetch_remote(cap: CaptureRecord, dest: Path) -> Path | None:
        return client.download_object(cap.image_ref, dest, expected_sha256=cap.image_sha256)

    return fruits, captures, _fetch_remote


# --------------------------------------------------------------------------- core sync engine


def _resolve_crop(cap: CaptureRecord, width: int, height: int) -> tuple[dict[str, int] | None, str | None]:
    vals = (cap.crop_x, cap.crop_y, cap.crop_size)
    if all(v is None for v in vals):
        return None, None
    if any(v is None for v in vals):
        return None, f"{cap.sample_id}: partial crop fields ignored (using default crop)"
    cx = _round_half_up(float(cap.crop_x))
    cy = _round_half_up(float(cap.crop_y))
    cs = _round_half_up(float(cap.crop_size))
    if cx >= 0 and cy >= 0 and cs > 0 and cx + cs <= width and cy + cs <= height:
        return {"x": cx, "y": cy, "size": cs}, None
    return None, f"{cap.sample_id}: out-of-bounds crop ({cx},{cy},{cs}) for {width}x{height} image (default crop used)"


def _fruit_session_id(fruit: FruitRecord, cap: CaptureRecord, fallback_zone: timezone) -> str:
    if fruit.session_id:
        return fruit.session_id
    if cap.session_id_override:
        return cap.session_id_override
    local_iso = capture_local_date(cap, fallback_zone).isoformat()
    return f"{local_iso}-{_slug(fruit.source_context)}-{_slug(cap.device_model)}"


def _atomic_swap_directory(stage_dir: Path, target_dir: Path) -> None:
    """Atomically publish ``stage_dir`` into ``target_dir`` with rollback if ``target_dir`` exists."""
    if not target_dir.exists():
        stage_dir.rename(target_dir)
        return
    backup_dir = target_dir.parent / f".{target_dir.name}.backup-{secrets.token_hex(6)}"
    target_dir.rename(backup_dir)
    try:
        stage_dir.rename(target_dir)
    except Exception:
        if not target_dir.exists() and backup_dir.exists():
            backup_dir.rename(target_dir)
        raise
    shutil.rmtree(backup_dir, ignore_errors=True)


def _atomic_write_ledger(ledger: SplitFreezeLedger, target_path: Path) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.parent / f".{target_path.name}.tmp-{secrets.token_hex(6)}"
    try:
        ledger.save(tmp_path)
        os.replace(tmp_path, target_path)
    finally:
        tmp_path.unlink(missing_ok=True)


def sync_field_records(
    fruits: Mapping[str, FruitRecord],
    captures: list[CaptureRecord],
    materialize_photo: Callable[[CaptureRecord, Path], Path | None],
    out_dir: str | Path,
    *,
    tz: str = "+00:00",
    license: str = "owner — not for redistribution",
    freeze_path: str | Path | None = None,
    include_holdout: bool = False,
    freeze_holdout: bool = False,
    source_summary: str = "field-collector",
) -> ImportReport:
    """Materialize field-collector fruits & captures into a split-frozen RipeCheck manifest.

    By default (``include_holdout=False``), only ``train`` and ``val`` splits are exported
    so development runs never touch ``phone_test_holdout``, while pre-indexing ALL splits
    (``train``, ``val``, ``phone_test_holdout``, ``unassigned``) before filtering so a first
    pull can never overlap a holdout fruit, session, sample ID, or image SHA-256.

    Pass ``include_holdout=True`` to export already-frozen ``phone_test_holdout`` fruits
    (``frozen_at IS NOT NULL`` or already pinned in ``split_freeze.json``) as ``test``. Pass
    ``freeze_holdout=True`` (CLI ``--freeze-holdout``) to snapshot and record an immutable
    pin for unfrozen holdout rows. Replays against an existing frozen pin enforce full
    immutability of ``sample_id -> (session_id, fruit_id, image_sha256, label)``.

    All outputs are written to a staging temp directory and swapped into ``out_dir`` only
    after all validations succeed, leaving zero partial manifests on failure and zero stale
    test predictions on default train/val pulls.
    """
    from PIL import Image

    if freeze_holdout:
        include_holdout = True

    fallback_zone = _parse_tz(tz)
    label_cfg = load_label_config()
    out = Path(out_dir)
    out.parent.mkdir(parents=True, exist_ok=True)

    ledger_file = Path(freeze_path) if freeze_path is not None else (out / FREEZE_FILENAME)
    ledger = SplitFreezeLedger.load(ledger_file)
    working_ledger = ledger.copy()

    # 1. Verify fruit-level split consistency and holdout split-freeze BEFORE touching any rows.
    resolved_roles: dict[str, str] = {}
    for fid, fruit in fruits.items():
        working_ledger.assert_role_allowed(fid, fruit.split_role)
        resolved_roles[fid] = fruit.split_role

    for cap in captures:
        if cap.fruit_id not in fruits:
            continue
        if cap.split_role_override is not None and cap.split_role_override != resolved_roles[cap.fruit_id]:
            raise SplitFreezeError(
                f"fruit {cap.fruit_id!r} has conflicting split_role on capture {cap.sample_id!r}: "
                f"{cap.split_role_override!r} vs fruit {resolved_roles[cap.fruit_id]!r}"
            )

    # Group capture local calendar dates per fruit for honest cut_check_stage-only resolution.
    fruit_dates: dict[str, set[date]] = defaultdict(set)
    for cap in captures:
        fruit_dates[cap.fruit_id].add(capture_local_date(cap, fallback_zone))

    ordered_captures = sorted(captures, key=lambda c: (c.captured_at, c.sample_id))

    # 2. Pre-seed frozen holdout indexes from existing split_freeze.json (fruits + pinned samples).
    frozen_sessions: dict[str, str] = {}
    frozen_samples: dict[str, str] = {}
    frozen_sha256: dict[str, tuple[str, str]] = {}
    for fid, info in working_ledger.frozen_holdout_fruits.items():
        if info.get("session_id"):
            frozen_sessions[str(info["session_id"])] = fid
        for sample_id in info.get("sample_ids", []):
            frozen_samples[str(sample_id)] = fid
        for digest in info.get("sha256s", []):
            frozen_sha256[str(digest).lower()] = (fid, f"frozen:{fid}")
    for sample_id, entry in working_ledger.frozen_holdout_samples.items():
        fid = entry["fruit_id"]
        frozen_sessions[entry["session_id"]] = fid
        frozen_samples[sample_id] = fid
        frozen_sha256[entry["image_sha256"].lower()] = (fid, sample_id)

    # 3. Pre-index ALL splits (train, val, phone_test_holdout, unassigned) BEFORE filtering out holdout.
    pre_session_roles: dict[str, set[tuple[str, str]]] = defaultdict(set)
    pre_sample_roles: dict[str, set[tuple[str, str]]] = defaultdict(set)
    pre_sha_roles: dict[str, set[tuple[str, str, str]]] = defaultdict(set)
    pre_holdout_samples_by_fruit: dict[str, set[str]] = defaultdict(set)
    pre_holdout_hashes_by_fruit: dict[str, set[str]] = defaultdict(set)
    fruit_session_map: dict[str, str] = {}

    for fid, fruit in fruits.items():
        role = resolved_roles[fid]
        if fruit.session_id:
            pre_session_roles[fruit.session_id].add((role, fid))
            fruit_session_map[fid] = fruit.session_id

    for cap in ordered_captures:
        fruit = fruits.get(cap.fruit_id)
        if fruit is None:
            continue
        if cap.app_mode not in VALID_APP_MODES or cap.prediction_status == "simulated-result":
            continue
        role = resolved_roles[fruit.fruit_id]
        session_id = _fruit_session_id(fruit, cap, fallback_zone)
        fruit_session_map[fruit.fruit_id] = session_id
        pre_session_roles[session_id].add((role, fruit.fruit_id))
        pre_sample_roles[cap.sample_id].add((role, fruit.fruit_id))
        if role == FROZEN_HOLDOUT_ROLE:
            if not include_holdout and cap.image_sha256 is None:
                raise FieldSyncError(
                    f"phone_test_holdout capture {cap.sample_id!r} (fruit {fruit.fruit_id!r}) is missing "
                    "required image_sha256 digest; holdout digests are required to prevent cross-split leakage"
                )
            pre_holdout_samples_by_fruit[fruit.fruit_id].add(cap.sample_id)
            if cap.image_sha256 is not None:
                pre_holdout_hashes_by_fruit[fruit.fruit_id].add(cap.image_sha256)
        if cap.image_sha256 is not None:
            pre_sha_roles[cap.image_sha256].add((role, fruit.fruit_id, cap.sample_id))

    # Enforce cross-split disjointness against frozen ledger AND across ALL current splits.
    for session_id, entries in sorted(pre_session_roles.items()):
        roles = {r for r, _ in entries}
        non_holdout_entries = [(r, fid) for r, fid in entries if r != FROZEN_HOLDOUT_ROLE]
        if session_id in frozen_sessions and non_holdout_entries:
            bad_role, bad_fid = sorted(non_holdout_entries)[0]
            raise SplitFreezeError(
                f"cross-split session leakage: session_id {session_id!r} on fruit {bad_fid!r} "
                f"(split {bad_role!r}) belongs to frozen holdout fruit {frozen_sessions[session_id]!r}"
            )
        assigned_roles = roles & {"train", "val", FROZEN_HOLDOUT_ROLE}
        if len(assigned_roles) > 1:
            raise SplitFreezeError(
                f"cross-split session leakage: session_id {session_id!r} spans splits {sorted(assigned_roles)}"
            )
        if FROZEN_HOLDOUT_ROLE in roles and "unassigned" in roles:
            raise SplitFreezeError(
                f"cross-split session leakage: session_id {session_id!r} spans 'unassigned' and {FROZEN_HOLDOUT_ROLE!r}"
            )

    for sample_id, entries in sorted(pre_sample_roles.items()):
        roles = {r for r, _ in entries}
        non_holdout_entries = [(r, fid) for r, fid in entries if r != FROZEN_HOLDOUT_ROLE]
        if sample_id in frozen_samples and non_holdout_entries:
            raise SplitFreezeError(
                f"cross-split sample leakage: sample_id {sample_id!r} belongs to frozen holdout fruit "
                f"{frozen_samples[sample_id]!r}"
            )
        if len(roles) > 1:
            raise SplitFreezeError(f"cross-split sample leakage: sample_id {sample_id!r} spans splits {sorted(roles)}")

    for digest, entries in sorted(pre_sha_roles.items()):
        roles = {r for r, _, _ in entries}
        non_holdout_entries = [(r, fid, sid) for r, fid, sid in entries if r != FROZEN_HOLDOUT_ROLE]
        if digest in frozen_sha256 and non_holdout_entries:
            bad_role, bad_fid, bad_sid = sorted(non_holdout_entries)[0]
            prev_fid, prev_sid = frozen_sha256[digest]
            raise SplitFreezeError(
                f"cross-split duplicate photo sha256 {digest[:12]}: capture {bad_sid!r} "
                f"(fruit {bad_fid!r}, split {bad_role!r}) matches {prev_sid!r} "
                f"(fruit {prev_fid!r}, split 'test')"
            )
        if len(roles) > 1:
            raise SplitFreezeError(f"cross-split duplicate photo sha256 {digest[:12]}: spans splits {sorted(roles)}")

    # 4. Authoritative holdout freeze gate: reject unfrozen phone_test_holdout rows unless
    #    frozen_at IS NOT NULL, already pinned in split_freeze.json, or --freeze-holdout is passed.
    if include_holdout and not freeze_holdout:
        for fid, role in sorted(resolved_roles.items()):
            if role != FROZEN_HOLDOUT_ROLE:
                continue
            fruit_obj = fruits[fid]
            if fruit_obj.frozen_at is None and fid not in working_ledger.frozen_holdout_fruits:
                raise SplitFreezeError(
                    f"unfrozen phone_test_holdout fruit {fid!r} has frozen_at=NULL; "
                    "freeze the fruit first (frozen_at IS NOT NULL) or pass --freeze-holdout "
                    "to snapshot and pin an immutable holdout manifest"
                )

    # 5. Materialize and validate EVERYTHING inside an isolated staging temp directory.
    stage_dir = Path(tempfile.mkdtemp(prefix=f".{out.name or 'field'}.staging-", dir=out.parent))
    stage_images_dir = stage_dir / "images"
    stage_images_dir.mkdir(parents=True, exist_ok=True)
    existing_images_dir = out / "images"

    try:
        rows: list[dict[str, Any]] = []
        meta_records: list[dict[str, Any]] = []
        preds: list[dict[str, Any]] = []
        quarantined: list[dict[str, Any]] = []
        skipped: list[str] = []
        notes: list[str] = []
        seen_sample_ids: set[str] = set()
        materialized_sha256: dict[str, tuple[str, str, str]] = {}
        holdout_hashes_by_fruit: dict[str, set[str]] = defaultdict(set)
        holdout_samples_by_fruit: dict[str, set[str]] = defaultdict(set)
        label_bases: Counter[str] = Counter()
        used_filenames: set[str] = set()
        excluded_holdout_count = 0

        def _quarantine(cap: CaptureRecord, role: str, session_id: str | None, reason: str) -> None:
            quarantined.append(
                {
                    "sample_id": cap.sample_id,
                    "fruit_id": cap.fruit_id,
                    "session_id": session_id,
                    "split_role": role,
                    "reason": reason,
                }
            )
            skipped.append(reason)

        for cap in ordered_captures:
            sid = cap.sample_id
            if sid in seen_sample_ids:
                _quarantine(cap, "unknown", None, f"{sid}: duplicate sample_id")
                continue
            seen_sample_ids.add(sid)

            fruit = fruits.get(cap.fruit_id)
            if fruit is None:
                _quarantine(cap, "unknown", None, f"{sid}: unknown fruit_id {cap.fruit_id!r}")
                continue

            role = resolved_roles[fruit.fruit_id]
            session_id = _fruit_session_id(fruit, cap, fallback_zone)

            if cap.app_mode not in VALID_APP_MODES:
                _quarantine(
                    cap,
                    role,
                    session_id,
                    f"{sid}: app_mode {cap.app_mode!r} not in {VALID_APP_MODES} (quarantined)",
                )
                continue

            if cap.prediction_status == "simulated-result":
                _quarantine(
                    cap,
                    role,
                    session_id,
                    f"{sid}: status 'simulated-result' is quarantined",
                )
                continue

            if role == "unassigned":
                _quarantine(cap, role, session_id, f"{sid}: fruit {fruit.fruit_id!r} has split_role='unassigned'")
                continue

            manifest_split = SPLIT_ROLE_TO_MANIFEST[role]

            if role == FROZEN_HOLDOUT_ROLE and not include_holdout:
                excluded_holdout_count += 1
                continue

            truth, skip_reason = resolve_ground_truth(
                cap,
                fruit,
                fallback_zone=fallback_zone,
                label_cfg=label_cfg,
                fruit_capture_dates=fruit_dates[fruit.fruit_id],
            )
            if truth is None:
                _quarantine(cap, role, session_id, skip_reason or f"{sid}: incomplete ground truth")
                continue

            dest_name = _safe_filename(sid, Path(cap.image_ref).suffix)
            collision_idx = 1
            while dest_name in used_filenames:
                dest_name = _safe_filename(sid, Path(cap.image_ref).suffix, collision_index=collision_idx)
                collision_idx += 1
            dest_path = stage_images_dir / dest_name

            # Reuse verified cached download from existing out/images when SHA-256 matches,
            # avoiding redundant network fetches while still building a clean staged output.
            cached_src = existing_images_dir / dest_name
            if cap.image_sha256 is not None and cached_src.is_file() and sha256_path(cached_src) == cap.image_sha256:
                shutil.copy2(cached_src, dest_path)
                staged: Path | None = dest_path
            else:
                staged = materialize_photo(cap, dest_path)
            if staged is None or not staged.is_file():
                _quarantine(cap, role, session_id, f"{sid}: photo {cap.image_ref!r} not found")
                continue

            actual_sha = sha256_path(staged)
            if cap.image_sha256 is not None and actual_sha != cap.image_sha256:
                staged.unlink(missing_ok=True)
                raise FieldSyncError(
                    f"capture {sid!r}: photo sha256 mismatch (actual {actual_sha} != declared {cap.image_sha256})"
                )

            # Check actual photo digest against frozen holdout & pre-indexed cross-split digests
            # (catches undeclared train/val photos whose bytes match a holdout or other-split photo).
            if manifest_split != "test" and actual_sha in frozen_sha256:
                prev_fid, prev_sid = frozen_sha256[actual_sha]
                staged.unlink(missing_ok=True)
                raise SplitFreezeError(
                    f"cross-split duplicate photo sha256 {actual_sha[:12]}: capture {sid!r} "
                    f"(fruit {fruit.fruit_id!r}, split {manifest_split!r}) matches "
                    f"{prev_sid!r} (fruit {prev_fid!r}, split 'test')"
                )
            other_pre_roles = {r for r, _, _ in pre_sha_roles.get(actual_sha, set()) if r != role}
            if other_pre_roles:
                staged.unlink(missing_ok=True)
                raise SplitFreezeError(
                    f"cross-split duplicate photo sha256 {actual_sha[:12]}: capture {sid!r} "
                    f"(fruit {fruit.fruit_id!r}, split {role!r}) matches other split(s) {sorted(other_pre_roles)}"
                )

            prev_sha = materialized_sha256.get(actual_sha)
            if prev_sha is not None:
                prev_split, prev_fruit, prev_sid = prev_sha
                staged.unlink(missing_ok=True)
                if prev_split != manifest_split:
                    raise SplitFreezeError(
                        f"cross-split duplicate photo sha256 {actual_sha[:12]}: capture {sid!r} "
                        f"(fruit {fruit.fruit_id!r}, split {manifest_split!r}) matches "
                        f"{prev_sid!r} (fruit {prev_fruit!r}, split {prev_split!r})"
                    )
                _quarantine(
                    cap,
                    role,
                    session_id,
                    f"{sid}: duplicate sha256 {actual_sha[:12]} (matches {prev_sid})",
                )
                continue

            with Image.open(staged) as im:
                w, h = im.size
            dims_set = cap.image_width is not None and cap.image_height is not None
            if dims_set and (w, h) != (cap.image_width, cap.image_height):
                staged.unlink(missing_ok=True)
                _quarantine(
                    cap,
                    role,
                    session_id,
                    f"{sid}: photo is {w}x{h}, record says {cap.image_width}x{cap.image_height}",
                )
                continue

            materialized_sha256[actual_sha] = (manifest_split, fruit.fruit_id, sid)
            used_filenames.add(dest_name)
            fruit_session_map[fruit.fruit_id] = session_id
            if role == FROZEN_HOLDOUT_ROLE:
                holdout_hashes_by_fruit[fruit.fruit_id].add(actual_sha)
                holdout_samples_by_fruit[fruit.fruit_id].add(sid)

            crop, crop_note = _resolve_crop(cap, w, h)
            if crop_note:
                notes.append(crop_note)

            label_bases[truth.basis] += 1
            rows.append(
                {
                    "sample_id": sid,
                    "image_path": f"images/{dest_name}",
                    "fruit_id": fruit.fruit_id,
                    "session_id": session_id,
                    "captured_at": cap.captured_at,
                    "device": cap.device_model,
                    "lighting": fruit.source_context,
                    "cultivar": fruit.cultivar,
                    "crop_x": crop["x"] if crop else "",
                    "crop_y": crop["y"] if crop else "",
                    "crop_size": crop["size"] if crop else "",
                    "days_to_ready": "" if truth.days_to_ready is None else truth.days_to_ready,
                    "days_past_window": "" if truth.days_past_window is None else truth.days_past_window,
                    "firmness_n": fruit.firmness_n,
                    "cut_check": truth.cut_check,
                    "source": "field-collector",
                    "license": license,
                    "provided_stage": truth.label,
                    "label": truth.label,
                    "split": manifest_split,
                }
            )
            meta_records.append(
                {
                    "sample_id": sid,
                    "fruit_id": fruit.fruit_id,
                    "fruit_code": fruit.fruit_code,
                    "session_id": session_id,
                    "split_role": role,
                    "manifest_split": manifest_split,
                    "image_sha256": actual_sha,
                    "utc_offset_min": cap.utc_offset_min,
                    "exif_orientation": cap.exif_orientation,
                    "source_context": fruit.source_context,
                    "label": truth.label,
                    "label_basis": truth.basis,
                    "inedible_defect": fruit.inedible_defect,
                    "cut_check_notes": fruit.cut_check_notes,
                    "exposure_s": cap.exposure_s,
                    "iso": cap.iso,
                    "wb_mode": cap.wb_mode,
                    "wb_red": cap.wb_red,
                    "wb_green": cap.wb_green,
                    "wb_blue": cap.wb_blue,
                    "device_model": cap.device_model,
                    "perceived_firmness": cap.perceived_firmness,
                    "perceived_firmness_initial": fruit.perceived_firmness_initial,
                    "app_mode": cap.app_mode,
                }
            )

            # Exact status preservation: NEVER infer an answered/covered prediction when status
            # is missing or 'uncertain'. Missing-status records with prediction payloads were
            # already rejected in parse_capture_dict.
            if cap.prediction_status is not None:
                pred_top = (
                    None if cap.prediction_status in ("unavailable", "error", "uncertain") else cap.predicted_stage
                )
                pred_probs = None if cap.prediction_status in ("unavailable", "error") else cap.predicted_probs
                preds.append(
                    {
                        "sample_id": sid,
                        "source": "field",
                        "status": cap.prediction_status,
                        "top_class": pred_top,
                        "probabilities": pred_probs,
                        "model_id": cap.model_id,
                        "model_version": cap.model_version,
                    }
                )

        if excluded_holdout_count > 0:
            notes.append(
                f"excluded {excluded_holdout_count} phone_test_holdout capture(s) by default "
                "(pass --include-holdout to export test split)"
            )

        if not rows:
            detail = "\n".join(skipped[:20]) or (
                "only phone_test_holdout captures present; pass --include-holdout"
                if excluded_holdout_count
                else "empty source"
            )
            raise FieldSyncError("no field records could be imported:\n" + detail)

        # Write quarantine log into staging dir only when ready to validate & publish.
        with (stage_dir / QUARANTINE_FILENAME).open("w", encoding="utf-8") as f:
            for q in quarantined:
                f.write(json.dumps(q, ensure_ascii=False) + "\n")

        # Write labels.toml honestly: never invent fake days_to_ready for cut_check_stage-only rows.
        has_cut_only = any(r["days_to_ready"] == "" for r in rows)
        write_labels_toml(
            stage_dir / "labels.toml",
            task="ripeness-stage-v1",
            provided_map=CANONICAL_STAGE_MAP if has_cut_only else None,
            note=(
                "Field collector captures: retrospective labels derived from ready_date/days_to_ready "
                "and/or cut_check_stage (docs/DATA_PROTOCOL.md)."
            ),
        )
        stage_manifest_path = _write_manifest_rows(stage_dir / "manifest.csv", rows)

        # Strict 4-way disjointness verification on staged manifest: fruit_id, session_id, sample_id, image_sha256.
        manifest = load_manifest(stage_manifest_path)
        leaks = leakage_problems(manifest, check_sessions=True)
        if leaks:
            raise SplitFreezeError("manifest split disjointness violation:\n" + "\n".join(leaks))

        # 6. Authoritative holdout replay immutability & ledger update (before atomic swap).
        if include_holdout:
            current_holdout_samples = {
                m["sample_id"]: {
                    "session_id": m["session_id"],
                    "fruit_id": m["fruit_id"],
                    "image_sha256": m["image_sha256"],
                    "label": m["label"],
                }
                for m in meta_records
                if m["manifest_split"] == "test"
            }
            if working_ledger.frozen_holdout_samples or current_holdout_samples:
                working_ledger.verify_or_pin_holdout_samples(current_holdout_samples)

            present_holdout_fruits = {fid for fid, role in resolved_roles.items() if role == FROZEN_HOLDOUT_ROLE}
            missing_frozen = sorted(set(working_ledger.frozen_holdout_fruits) - present_holdout_fruits)
            if missing_frozen:
                raise SplitFreezeError(
                    f"holdout replay immutability violation: frozen holdout fruit(s) removed (shrink): {missing_frozen}"
                )

        tracked_fruits = {r["fruit_id"] for r in rows} | set(pre_holdout_samples_by_fruit)
        for fid in sorted(tracked_fruits):
            fruit_obj = fruits[fid]
            role = resolved_roles[fid]
            if role == FROZEN_HOLDOUT_ROLE:
                combined_sids = pre_holdout_samples_by_fruit.get(fid, set()) | holdout_samples_by_fruit.get(fid, set())
                combined_shas = pre_holdout_hashes_by_fruit.get(fid, set()) | holdout_hashes_by_fruit.get(fid, set())
                if fruit_obj.frozen_at is not None or freeze_holdout or fid in working_ledger.frozen_holdout_fruits:
                    working_ledger.record_fruit(
                        fid,
                        role,
                        session_id=fruit_session_map.get(fid) or fruit_obj.session_id,
                        sample_ids=combined_sids,
                        sha256s=combined_shas,
                        frozen_at=fruit_obj.frozen_at,
                        allow_freeze=freeze_holdout,
                    )
                else:
                    # Excluded unfrozen holdout fruit on default train/val pull: record role only
                    # without stamping a fake frozen_at timestamp.
                    working_ledger.assert_role_allowed(fid, role)
                    working_ledger.fruit_splits[fid] = role
            else:
                working_ledger.record_fruit(
                    fid,
                    role,
                    session_id=fruit_session_map.get(fid) or fruit_obj.session_id,
                    sample_ids=set(),
                    sha256s=set(),
                    frozen_at=fruit_obj.frozen_at,
                )

        if freeze_path is None:
            working_ledger.save(stage_dir / FREEZE_FILENAME)

        with (stage_dir / METADATA_FILENAME).open("w", encoding="utf-8") as f:
            for rec in meta_records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        models = sorted({f"{p['model_id']}@{p['model_version']}" for p in preds if p["model_id"]})
        if preds:
            with (stage_dir / "predictions.field.jsonl").open("w", encoding="utf-8") as f:
                for p in preds:
                    f.write(json.dumps(p) + "\n")
            if len(models) > 1:
                notes.append(f"field predictions come from several models {models}; filter before evaluating")

        test_pairs = sorted((m["sample_id"], m["image_sha256"]) for m in meta_records if m["manifest_split"] == "test")
        test_digest = hashlib.sha256(json.dumps(test_pairs).encode("utf-8")).hexdigest() if test_pairs else "none"
        pin_digest = working_ledger.frozen_samples_digest() or "none"
        srep = split_report(manifest)
        split_summary = ", ".join(
            f"{sp}: {srep[sp]['samples']} photos / {srep[sp]['fruits']} fruits" for sp in ("train", "val", "test")
        )
        holdout_export_desc = (
            "yes (--freeze-holdout)"
            if freeze_holdout
            else ("yes (--include-holdout)" if include_holdout else "no (train/val only)")
        )
        (stage_dir / "DATASET_CARD.md").write_text(
            f"# Data card: field collector captures ({out.name})\n\n"
            "synthetic: false\n\n"
            f"- Source: {source_summary} (owner-only private field collection)\n"
            f"- Holdout exported: {holdout_export_desc}\n"
            f"- Splits (fruit- and session-disjoint): {split_summary}\n"
            f"- Frozen phone_test_holdout fruits tracked: {len(working_ledger.frozen_holdout_fruits)} "
            f"(exported test subset digest: `{test_digest}`, frozen manifest pin digest: `{pin_digest}`)\n"
            f"- Label bases: {dict(sorted(label_bases.items()))}\n"
            f"- Devices: {sorted({r['device'] for r in rows})}\n"
            f"- Cultivars: {sorted({r['cultivar'] for r in rows})}\n"
            f"- Fallback timezone offset: {tz}\n"
            f"- Licence: {license}\n"
            f"- In-app predictions recorded for: {models or 'none'}\n"
            f"- Quarantined: {len(quarantined)}\n",
            encoding="utf-8",
        )

        # 7. Atomically publish staged directory (and external ledger file if distinct) ONLY after
        #    every validation and replay-immutability check has passed.
        _atomic_swap_directory(stage_dir, out)
        if freeze_path is not None:
            _atomic_write_ledger(working_ledger, ledger_file)
    finally:
        if stage_dir.exists():
            shutil.rmtree(stage_dir, ignore_errors=True)

    return ImportReport(out / "manifest.csv", len(rows), len({r["fruit_id"] for r in rows}), skipped, notes)


def pull_field(
    *,
    out: str | Path = DEFAULT_FIELD_OUT,
    bundle: str | Path | None = None,
    from_supabase: bool = False,
    ground_truth: str | Path | None = None,
    bucket: str = DEFAULT_BUCKET,
    tz: str = "+00:00",
    license: str = "owner — not for redistribution",
    freeze_file: str | Path | None = None,
    include_holdout: bool = False,
    freeze_holdout: bool = False,
    default_split_role: str = "unassigned",
    env: Mapping[str, str] | None = None,
    supabase_client: SupabaseFieldClient | None = None,
) -> ImportReport:
    """High-level entry point for ``ripecheck-ml datasets pull-field``."""
    if bool(bundle) == bool(from_supabase):
        raise FieldSyncError("specify exactly one source: --bundle <dir> OR --from-supabase")

    if bundle is not None:
        fruits, captures, fetch_fn = load_local_bundle(
            bundle,
            ground_truth=ground_truth,
            default_split_role=default_split_role,
        )
        source_summary = f"local bundle ({Path(bundle).name})"
    else:
        client = supabase_client or SupabaseFieldClient(SupabaseConfig.from_env(env, bucket=bucket))
        fruits, captures, fetch_fn = load_supabase_source(client)
        source_summary = f"supabase ({bucket})"

    return sync_field_records(
        fruits,
        captures,
        fetch_fn,
        out,
        tz=tz,
        license=license,
        freeze_path=freeze_file,
        include_holdout=include_holdout,
        freeze_holdout=freeze_holdout,
        source_summary=source_summary,
    )
