"""Unit tests for field_sync: holdout opt-in, 4-way split disjointness, quarantine, RLS auth, and UTF-8."""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from typing import Any

import pytest
from PIL import Image
from test_text_encoding import unspecified_encoding

from ripecheck_ml import field_sync as fs
from ripecheck_ml.cli import main
from ripecheck_ml.datasets import sha256_path
from ripecheck_ml.manifest import leakage_problems, load_manifest
from ripecheck_ml.paths import REPO_ROOT


def _make_test_jwt(payload: dict[str, Any], header: dict[str, Any] | None = None) -> str:
    hdr = header or {"alg": "HS256", "typ": "JWT"}

    def _b64(obj: dict[str, Any]) -> str:
        return base64.urlsafe_b64encode(json.dumps(obj).encode("utf-8")).decode("ascii").rstrip("=")

    return f"{_b64(hdr)}.{_b64(payload)}.test-signature"


OWNER_UUID = "11111111-1111-4111-8111-111111111111"
FRUIT_HOLD = "22222222-2222-4222-8222-222222222221"
FRUIT_TRAIN = "22222222-2222-4222-8222-222222222222"
FRUIT_VAL = "22222222-2222-4222-8222-222222222223"
FRUIT_UNASSIGNED = "22222222-2222-4222-8222-222222222224"
FRUIT_UNLABELED = "22222222-2222-4222-8222-222222222225"

CAP_H1 = "33333333-3333-4333-8333-333333333301"
CAP_H2 = "33333333-3333-4333-8333-333333333302"
CAP_T1 = "33333333-3333-4333-8333-333333333303"
CAP_V1 = "33333333-3333-4333-8333-333333333304"
CAP_U1 = "33333333-3333-4333-8333-333333333305"
CAP_NO_GT = "33333333-3333-4333-8333-333333333306"
CAP_SIM = "33333333-3333-4333-8333-333333333307"


def _write_jpeg(path: Path, color: tuple[int, int, int], size: tuple[int, int] = (160, 120)) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path, format="JPEG", quality=92)
    return sha256_path(path)


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> Path:
    path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
    return path


def _make_collector_bundle(bundle: Path) -> tuple[Path, dict[str, str]]:
    """Build a local collector bundle with UUIDs, distinct sessions, holdout, unassigned, unlabeled, and simulation."""
    photos = bundle / "photos"
    paths = {
        "h1": f"{OWNER_UUID}/{FRUIT_HOLD}/{CAP_H1}.jpg",
        "h2": f"{OWNER_UUID}/{FRUIT_HOLD}/{CAP_H2}.jpg",
        "t1": f"{OWNER_UUID}/{FRUIT_TRAIN}/{CAP_T1}.jpg",
        "v1": f"{OWNER_UUID}/{FRUIT_VAL}/{CAP_V1}.jpg",
        "u1": f"{OWNER_UUID}/{FRUIT_UNASSIGNED}/{CAP_U1}.jpg",
        "no_gt": f"{OWNER_UUID}/{FRUIT_UNLABELED}/{CAP_NO_GT}.jpg",
        "sim": f"{OWNER_UUID}/{FRUIT_TRAIN}/{CAP_SIM}.jpg",
    }
    hashes = {
        "h1": _write_jpeg(photos / paths["h1"], (50, 110, 45)),
        "h2": _write_jpeg(photos / paths["h2"], (60, 95, 45)),
        "t1": _write_jpeg(photos / paths["t1"], (55, 60, 40)),
        "v1": _write_jpeg(photos / paths["v1"], (40, 35, 35)),
        "u1": _write_jpeg(photos / paths["u1"], (70, 130, 50)),
        "no_gt": _write_jpeg(photos / paths["no_gt"], (62, 108, 44)),
        "sim": _write_jpeg(photos / paths["sim"], (88, 92, 52)),
    }
    fruits = [
        {
            "fruit_id": FRUIT_HOLD,
            "fruit_code": "H01",
            "session_id": "sess-holdout-kitchen",
            "cultivar": "hass",
            "split_role": "phone_test_holdout",
            "frozen_at": "2026-11-11T12:00:00Z",
            "source_context": "home",
            "perceived_firmness_initial": 1,
            "ready_date": "2026-11-08",
            "ready_end_date": "2026-11-10",
            "cut_check_stage": "ready",
            "notes": "Tracked at 20 °C — café light → steady ripening",
        },
        {
            "fruit_id": FRUIT_TRAIN,
            "fruit_code": "T01",
            "session_id": "sess-train-store",
            "cultivar": "hass",
            "split_role": "train",
            "source_context": "store",
            "perceived_firmness_initial": 3,
            "ready_date": "2026-11-06",
            "notes": "Grocery capture",
        },
        {
            "fruit_id": FRUIT_VAL,
            "fruit_code": "V01",
            "session_id": "sess-val-home",
            "cultivar": "hass",
            "split_role": "val",
            "source_context": "home",
            "cut_check_stage": "overripe",
            "notes": "Single-day cut check only",
        },
        {
            "fruit_id": FRUIT_UNASSIGNED,
            "fruit_code": "U01",
            "session_id": "sess-unassigned",
            "cultivar": "hass",
            "split_role": "unassigned",
            "source_context": "home",
            "ready_date": "2026-11-12",
        },
        {
            "fruit_id": FRUIT_UNLABELED,
            "fruit_code": "Q01",
            "session_id": "sess-train-store",
            "cultivar": "hass",
            "split_role": "train",
            "source_context": "store",
            # No ready_date and no cut_check_stage -> MUST be quarantined even if capture has predicted_stage!
        },
    ]
    captures = [
        {
            "capture_id": CAP_H1,
            "fruit_id": FRUIT_HOLD,
            "captured_at": "2026-11-05T23:30:00Z",
            "utc_offset_min": -300,  # local = 2026-11-05 -> days_to_ready = 3 -> firm
            "storage_path": paths["h1"],
            "image_sha256": hashes["h1"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 20,
            "crop_y": 10,
            "crop_size": 100,
            "exif_orientation": 1,
            "exposure_s": 0.01,
            "iso": 125.0,
            "wb_mode": "auto",
            "wb_red": 1.8,
            "wb_green": 1.0,
            "wb_blue": 1.4,
            "device_model": "iPhone 16 Pro",
            "perceived_firmness": 1,
            "model_id": "ripecheck-stage",
            "model_version": "0.1.0",
            "status": "estimate",
            "predicted_stage": "firm",
            "predicted_probs": {"firm": 0.8, "breaking": 0.1, "ready": 0.05, "overripe": 0.05},
            "app_mode": "evaluation",
        },
        {
            "capture_id": CAP_H2,
            "fruit_id": FRUIT_HOLD,
            "captured_at": "2026-11-09T18:00:00Z",
            "utc_offset_min": -300,  # local = 2026-11-09 -> inside [Nov 8, Nov 10] -> ready
            "storage_path": paths["h2"],
            "image_sha256": hashes["h2"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 20,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 16 Pro",
            "perceived_firmness": 4,
            "app_mode": "local",
        },
        {
            "capture_id": CAP_T1,
            "fruit_id": FRUIT_TRAIN,
            "captured_at": "2026-11-04T15:00:00Z",
            "utc_offset_min": -300,  # local = 2026-11-04 -> days_to_ready = 2 -> breaking
            "storage_path": paths["t1"],
            "image_sha256": hashes["t1"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 15",
            "app_mode": "local",
        },
        {
            "capture_id": CAP_V1,
            "fruit_id": FRUIT_VAL,
            "captured_at": "2026-11-07T16:00:00Z",
            "utc_offset_min": -300,
            "storage_path": paths["v1"],
            "image_sha256": hashes["v1"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 15",
            "app_mode": "local",
        },
        {
            "capture_id": CAP_U1,
            "fruit_id": FRUIT_UNASSIGNED,
            "captured_at": "2026-11-05T16:00:00Z",
            "utc_offset_min": -300,
            "storage_path": paths["u1"],
            "image_sha256": hashes["u1"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 16 Pro",
            "app_mode": "local",
        },
        {
            # Has high-confidence model prediction but NO measured ground truth -> MUST be quarantined!
            "capture_id": CAP_NO_GT,
            "fruit_id": FRUIT_UNLABELED,
            "captured_at": "2026-11-05T16:00:00Z",
            "utc_offset_min": -300,
            "storage_path": paths["no_gt"],
            "image_sha256": hashes["no_gt"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 15",
            "model_id": "ripecheck-stage",
            "model_version": "0.1.0",
            "status": "estimate",
            "predicted_stage": "ready",
            "predicted_probs": {"firm": 0.02, "breaking": 0.03, "ready": 0.93, "overripe": 0.02},
            "app_mode": "evaluation",
        },
        {
            # Simulation capture MUST be quarantined and never enter manifest.csv or predictions.field.jsonl.
            "capture_id": CAP_SIM,
            "fruit_id": FRUIT_TRAIN,
            "captured_at": "2026-11-04T16:00:00Z",
            "utc_offset_min": -300,
            "storage_path": paths["sim"],
            "image_sha256": hashes["sim"],
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 15",
            "app_mode": "simulation",
        },
    ]
    _write_jsonl(bundle / "fruits.jsonl", fruits)
    _write_jsonl(bundle / "captures.jsonl", captures)
    return bundle, hashes


# --------------------------------------------------------------------------- holdout default, truth & quarantine tests


def test_default_pull_exports_train_val_only_and_quarantines_incomplete_and_simulation(tmp_path):
    bundle, hashes = _make_collector_bundle(tmp_path / "bundle")
    out = tmp_path / "out-default"

    # Default include_holdout=False -> train & val only; holdout excluded cleanly.
    rep = fs.pull_field(out=out, bundle=bundle)
    assert rep.rows == 2
    assert rep.fruits == 2
    assert any("phone_test_holdout" in n for n in rep.notes)

    manifest = load_manifest(rep.manifest)
    assert leakage_problems(manifest, check_sessions=True) == []
    by_id = {s.sample_id: s for s in manifest.samples}
    assert set(by_id) == {CAP_T1, CAP_V1}
    assert by_id[CAP_T1].fruit_id == FRUIT_TRAIN
    assert by_id[CAP_T1].session_id == "sess-train-store"
    assert by_id[CAP_T1].split == "train" and by_id[CAP_T1].label == "breaking"
    assert by_id[CAP_V1].fruit_id == FRUIT_VAL
    assert by_id[CAP_V1].session_id == "sess-val-home"
    assert by_id[CAP_V1].split == "val" and by_id[CAP_V1].label == "overripe"

    # Verify incomplete ground truth (CAP_NO_GT despite model prediction!), unassigned (CAP_U1),
    # and simulation (CAP_SIM) are quarantined and NEVER enter manifest.csv.
    quarantined = [json.loads(line) for line in (out / fs.QUARANTINE_FILENAME).read_text(encoding="utf-8").splitlines()]
    q_ids = {q["sample_id"] for q in quarantined}
    assert {CAP_NO_GT, CAP_U1, CAP_SIM} <= q_ids
    assert CAP_NO_GT not in by_id and CAP_SIM not in by_id

    # Holdout fruit hashes/sessions are still tracked in split_freeze.json to guard future pulls.
    ledger = json.loads((out / fs.FREEZE_FILENAME).read_text(encoding="utf-8"))
    assert FRUIT_HOLD in ledger["frozen_holdout_fruits"]
    assert set(ledger["frozen_holdout_fruits"][FRUIT_HOLD]["sha256s"]) == {hashes["h1"], hashes["h2"]}


def test_include_holdout_exports_test_split_preserves_uuids_and_utc_offset(tmp_path):
    bundle, hashes = _make_collector_bundle(tmp_path / "bundle")
    out = tmp_path / "out-with-holdout"

    rep = fs.pull_field(out=out, bundle=bundle, include_holdout=True)
    assert rep.rows == 4 and rep.fruits == 3

    manifest = load_manifest(rep.manifest)
    assert leakage_problems(manifest, check_sessions=True) == []
    by_id = {s.sample_id: s for s in manifest.samples}

    # CAP_H1: 2026-11-05T23:30Z with utc_offset_min=-300 -> Nov 5 -> ready_date Nov 8 -> d=3 -> firm.
    assert by_id[CAP_H1].fruit_id == FRUIT_HOLD
    assert by_id[CAP_H1].session_id == "sess-holdout-kitchen"
    assert by_id[CAP_H1].split == "test"
    assert by_id[CAP_H1].days_to_ready == 3.0
    assert by_id[CAP_H1].label == "firm"
    assert by_id[CAP_H1].crop == {"x": 20, "y": 10, "width": 100, "height": 100}

    # CAP_H2: Nov 9 -> days_to_ready = -1, days_past_window = -1 (inside [Nov 8, Nov 10]) -> ready!
    assert by_id[CAP_H2].split == "test"
    assert by_id[CAP_H2].days_to_ready == -1.0
    assert by_id[CAP_H2].label == "ready"

    preds = [json.loads(line) for line in (out / "predictions.field.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [p["sample_id"] for p in preds] == [CAP_H1]
    assert preds[0]["status"] == "estimate"
    assert preds[0]["top_class"] == "firm"

    meta_rows = [json.loads(line) for line in (out / fs.METADATA_FILENAME).read_text(encoding="utf-8").splitlines()]
    h1_meta = next(m for m in meta_rows if m["sample_id"] == CAP_H1)
    assert h1_meta["utc_offset_min"] == -300
    assert h1_meta["exposure_s"] == 0.01
    assert h1_meta["wb_mode"] == "auto"
    assert h1_meta["wb_red"] == 1.8
    assert h1_meta["image_sha256"] == hashes["h1"]


def test_exact_stage_enum_rejects_underripe_and_ripe(tmp_path):
    with pytest.raises(fs.FieldSyncError, match="must be one of"):
        fs.validate_stage("underripe")
    with pytest.raises(fs.FieldSyncError, match="must be one of"):
        fs.validate_stage("ripe")
    for stage in ("firm", "breaking", "ready", "overripe"):
        assert fs.validate_stage(stage) == stage


def test_retrospective_cut_check_stage_rules(tmp_path):
    bundle = tmp_path / "bundle"
    photos = bundle / "photos"
    h_f = _write_jpeg(photos / "f.jpg", (60, 120, 40))
    h_r = _write_jpeg(photos / "r.jpg", (50, 50, 40))
    h_m1 = _write_jpeg(photos / "m1.jpg", (70, 110, 45))
    h_m2 = _write_jpeg(photos / "m2.jpg", (45, 40, 35))
    h_d1 = _write_jpeg(photos / "d1.jpg", (75, 115, 45))
    h_d2 = _write_jpeg(photos / "d2.jpg", (40, 35, 35))

    _write_jsonl(
        bundle / "fruits.jsonl",
        [
            {"fruit_id": "F-FIRM", "session_id": "s-train", "split_role": "train", "cut_check_stage": "firm"},
            {"fruit_id": "F-READY", "session_id": "s-val", "split_role": "val", "cut_check_stage": "ready"},
            # Multi-day fruit WITHOUT ready_date or cut_check_date -> quarantined.
            {
                "fruit_id": "F-MULTI-NO-DATE",
                "session_id": "s-train",
                "split_role": "train",
                "cut_check_stage": "overripe",
            },
            # Multi-day fruit WITH cut_check_date -> labels ONLY captures on cut_check_date.
            {
                "fruit_id": "F-MULTI-DATE",
                "session_id": "s-holdout",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-06T12:00:00Z",
                "cut_check_stage": "breaking",
                "cut_check_date": "2026-11-05",
            },
        ],
    )
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "f1",
                "fruit_id": "F-FIRM",
                "captured_at": "2026-11-01T12:00:00Z",
                "storage_path": "f.jpg",
                "image_sha256": h_f,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "r1",
                "fruit_id": "F-READY",
                "captured_at": "2026-11-02T12:00:00Z",
                "storage_path": "r.jpg",
                "image_sha256": h_r,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "m1",
                "fruit_id": "F-MULTI-NO-DATE",
                "captured_at": "2026-11-01T12:00:00Z",
                "storage_path": "m1.jpg",
                "image_sha256": h_m1,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "m2",
                "fruit_id": "F-MULTI-NO-DATE",
                "captured_at": "2026-11-04T12:00:00Z",
                "storage_path": "m2.jpg",
                "image_sha256": h_m2,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "d1",
                "fruit_id": "F-MULTI-DATE",
                "captured_at": "2026-11-03T12:00:00Z",
                "storage_path": "d1.jpg",
                "image_sha256": h_d1,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "d2",
                "fruit_id": "F-MULTI-DATE",
                "captured_at": "2026-11-05T12:00:00Z",
                "storage_path": "d2.jpg",
                "image_sha256": h_d2,
                "device_model": "iPhone",
                "app_mode": "local",
            },
        ],
    )

    rep = fs.pull_field(out=tmp_path / "out", bundle=bundle, include_holdout=True)
    m = load_manifest(rep.manifest)
    by_id = {s.sample_id: s for s in m.samples}
    assert set(by_id) == {"f1", "r1", "d2"}
    assert by_id["f1"].label == "firm"
    assert by_id["r1"].label == "ready"
    assert by_id["d2"].label == "breaking"


# --------------------------------------------------------------------------- 4-way split disjointness & freeze tests


def test_split_freeze_blocks_reassignment_and_session_and_sample_and_sha256_leakage(tmp_path):
    bundle, hashes = _make_collector_bundle(tmp_path / "bundle")
    out = tmp_path / "out"
    fs.pull_field(out=out, bundle=bundle, include_holdout=True)

    # Idempotent re-sync succeeds.
    assert fs.pull_field(out=out, bundle=bundle, include_holdout=True).rows == 4

    # 1. Fruit reassignment from frozen phone_test_holdout -> train raises SplitFreezeError.
    fruits_path = bundle / "fruits.jsonl"
    orig_fruits = [json.loads(line) for line in fruits_path.read_text(encoding="utf-8").splitlines()]
    mutated = [dict(r, split_role="train") if r["fruit_id"] == FRUIT_HOLD else r for r in orig_fruits]
    _write_jsonl(fruits_path, mutated)
    with pytest.raises(fs.SplitFreezeError, match="frozen as 'phone_test_holdout'"):
        fs.pull_field(out=out, bundle=bundle, include_holdout=True)

    # 2. Session leakage: new train fruit sharing frozen holdout session_id raises SplitFreezeError.
    _write_jsonl(
        fruits_path,
        orig_fruits
        + [
            {
                "fruit_id": "22222222-2222-4222-8222-222222222299",
                "session_id": "sess-holdout-kitchen",  # collides with holdout session!
                "split_role": "train",
                "ready_date": "2026-11-08",
            }
        ],
    )
    caps_path = bundle / "captures.jsonl"
    orig_caps = [json.loads(line) for line in caps_path.read_text(encoding="utf-8").splitlines()]
    h_extra = _write_jpeg(bundle / "photos" / "extra.jpg", (52, 88, 42))
    _write_jsonl(
        caps_path,
        orig_caps
        + [
            {
                "capture_id": "33333333-3333-4333-8333-333333333399",
                "fruit_id": "22222222-2222-4222-8222-222222222299",
                "captured_at": "2026-11-05T12:00:00Z",
                "storage_path": "extra.jpg",
                "image_sha256": h_extra,
                "device_model": "iPhone 15",
                "app_mode": "local",
            }
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="cross-split session leakage"):
        fs.pull_field(out=out, bundle=bundle, include_holdout=False)

    # 3. Sample ID leakage: frozen holdout capture_id reused under a train fruit raises SplitFreezeError.
    _write_jsonl(fruits_path, [r for r in orig_fruits if r["fruit_id"] != FRUIT_HOLD])
    _write_jsonl(
        caps_path,
        [
            {
                "capture_id": CAP_H1,  # frozen holdout sample_id!
                "fruit_id": FRUIT_TRAIN,
                "captured_at": "2026-11-04T12:00:00Z",
                "storage_path": "extra.jpg",
                "image_sha256": h_extra,
                "device_model": "iPhone 15",
                "app_mode": "local",
            }
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="cross-split sample leakage"):
        fs.pull_field(out=out, bundle=bundle, include_holdout=False)

    # 4. SHA-256 leakage: frozen holdout photo bytes reused in train raises SplitFreezeError.
    hold_src = bundle / "photos" / f"{OWNER_UUID}/{FRUIT_HOLD}/{CAP_H1}.jpg"
    (bundle / "photos" / "leaked.jpg").write_bytes(hold_src.read_bytes())
    _write_jsonl(
        caps_path,
        [
            {
                "capture_id": "33333333-3333-4333-8333-333333333398",
                "fruit_id": FRUIT_TRAIN,
                "captured_at": "2026-11-04T12:00:00Z",
                "storage_path": "leaked.jpg",
                "image_sha256": hashes["h1"],
                "device_model": "iPhone 15",
                "app_mode": "local",
            }
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="cross-split duplicate photo sha256"):
        fs.pull_field(out=out, bundle=bundle, include_holdout=False)


def test_duplicate_sha256_within_split_is_quarantined_and_mismatch_rejected(tmp_path):
    bundle = tmp_path / "bundle"
    photos = bundle / "photos"
    h_same = _write_jpeg(photos / "a1.jpg", (55, 100, 45))
    (photos / "a1_copy.jpg").write_bytes((photos / "a1.jpg").read_bytes())

    _write_jsonl(
        bundle / "fruits.jsonl",
        [{"fruit_id": "T1", "session_id": "s-train", "split_role": "train", "ready_date": "2026-11-05"}],
    )
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "t-early",
                "fruit_id": "T1",
                "captured_at": "2026-11-02T10:00:00Z",
                "storage_path": "a1.jpg",
                "image_sha256": h_same,
                "device_model": "iPhone",
                "app_mode": "local",
            },
            {
                "capture_id": "t-dup",
                "fruit_id": "T1",
                "captured_at": "2026-11-02T10:05:00Z",
                "storage_path": "a1_copy.jpg",
                "image_sha256": h_same,
                "device_model": "iPhone",
                "app_mode": "local",
            },
        ],
    )

    out = tmp_path / "out"
    rep = fs.pull_field(out=out, bundle=bundle)
    assert rep.rows == 1
    assert any("t-dup" in s and "duplicate sha256" in s for s in rep.skipped)

    # Declared sha256 mismatch is rejected outright.
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "t-bad",
                "fruit_id": "T1",
                "captured_at": "2026-11-02T10:00:00Z",
                "storage_path": "a1.jpg",
                "image_sha256": "0" * 64,
                "device_model": "iPhone",
                "app_mode": "local",
            },
        ],
    )
    with pytest.raises(fs.FieldSyncError, match="sha256 mismatch"):
        fs.pull_field(out=tmp_path / "out2", bundle=bundle)


# --------------------------------------------------------------------------- Web export & Supabase RLS auth


def test_web_field_export_bundle_with_ground_truth_csv(tmp_path):
    bundle = tmp_path / "web-export"
    _write_jpeg(bundle / "images" / "A07-1.jpg", (65, 110, 45), size=(320, 240))
    _write_jsonl(
        bundle / "ripecheck-field-log-2026-11-05.jsonl",
        [
            {
                "sample_id": "A07-1",
                "source": "field",
                "status": "evaluation-result",
                "top_class": "firm",
                "probabilities": {"firm": 0.7, "breaking": 0.2, "ready": 0.05, "overripe": 0.05},
                "model_id": "ripecheck-stage",
                "model_version": "0.1.0",
                "fruit_id": "A07",
                "captured_at": "2026-11-04T15:00:00.000Z",
                "device": "iPhone; Safari 19",
                "notes": "",
                "image_file": "A07-1.jpg",
                "image_width": 320,
                "image_height": 240,
                "crop": {"x": 40, "y": 0, "size": 240},
                "app_mode": "evaluation",
                "image_source": "camera",
            }
        ],
    )
    (bundle / "ground-truth.csv").write_text(
        "fruit_id,ready_date,firmness_n,cut_check,cultivar\nA07,2026-11-07,11.5,ok,hass\n",
        encoding="utf-8",
    )
    rep = fs.pull_field(
        out=tmp_path / "out",
        bundle=bundle,
        freeze_holdout=True,
        default_split_role="phone_test_holdout",
    )
    assert rep.rows == 1
    m = load_manifest(rep.manifest)
    assert m.samples[0].split == "test"
    assert m.samples[0].label == "firm"
    assert m.samples[0].extra["cut_check"] == "ok"
    assert m.samples[0].crop == {"x": 40, "y": 0, "width": 240, "height": 240}


def test_supabase_config_requires_https_publishable_key_and_owner_jwt_and_forbids_service_role():
    owner_jwt = _make_test_jwt({"role": "authenticated", "sub": OWNER_UUID})
    anon_jwt = _make_test_jwt({"role": "anon"})
    service_jwt = _make_test_jwt({"role": "service_role"})

    with pytest.raises(fs.FieldSyncError, match="SUPABASE_URL"):
        fs.SupabaseConfig.from_env({})
    with pytest.raises(fs.FieldSyncError, match="https://"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "http://example.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
                "SUPABASE_OWNER_JWT": owner_jwt,
            }
        )
    with pytest.raises(fs.FieldSyncError, match="https://"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "http://192.168.1.50:54321",
                "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
                "SUPABASE_OWNER_JWT": owner_jwt,
            }
        )
    with pytest.raises(fs.FieldSyncError, match="SUPABASE_SERVICE_ROLE_KEY is forbidden"):
        fs.SupabaseConfig.from_env(
            {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "svc-key"}
        )
    with pytest.raises(fs.FieldSyncError, match="SUPABASE_SECRET_KEY is forbidden"):
        fs.SupabaseConfig.from_env(
            {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_SECRET_KEY": "sb_secret_xxx"}
        )
    with pytest.raises(fs.FieldSyncError, match="SUPABASE_PUBLISHABLE_KEY"):
        fs.SupabaseConfig.from_env({"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_OWNER_JWT": owner_jwt})
    with pytest.raises(fs.FieldSyncError, match="SUPABASE_OWNER_JWT"):
        fs.SupabaseConfig.from_env(
            {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx"}
        )

    # Reject service_role JWT or sb_secret_ in BOTH publishable/anon key and owner JWT.
    with pytest.raises(fs.FieldSyncError, match="service_role"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
                "SUPABASE_OWNER_JWT": service_jwt,
            }
        )
    with pytest.raises(fs.FieldSyncError, match="service_role"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_ANON_KEY": service_jwt,
                "SUPABASE_OWNER_JWT": owner_jwt,
            }
        )
    with pytest.raises(fs.FieldSyncError, match="sb_secret_"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "sb_secret_leaked",
                "SUPABASE_OWNER_JWT": owner_jwt,
            }
        )
    with pytest.raises(fs.FieldSyncError, match="sb_secret_"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
                "SUPABASE_ACCESS_TOKEN": "sb_secret_leaked",
            }
        )
    with pytest.raises(fs.FieldSyncError, match="anon JWT"):
        fs.SupabaseConfig.from_env(
            {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
                "SUPABASE_OWNER_JWT": anon_jwt,
            }
        )

    # Localhost http:// is permitted for local Supabase dev; HTTPS required for remote.
    local_cfg = fs.SupabaseConfig.from_env(
        {
            "SUPABASE_URL": "http://localhost:54321/",
            "SUPABASE_ANON_KEY": anon_jwt,
            "SUPABASE_OWNER_JWT": owner_jwt,
        }
    )
    assert local_cfg.url == "http://localhost:54321"
    assert local_cfg.publishable_key == anon_jwt
    assert local_cfg.access_token == owner_jwt

    cfg = fs.SupabaseConfig.from_env(
        {
            "SUPABASE_URL": "https://example.supabase.co/",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_xxx",
            "SUPABASE_ACCESS_TOKEN": owner_jwt,
        }
    )
    assert cfg.url == "https://example.supabase.co"
    assert cfg.publishable_key == "sb_publishable_xxx"
    assert cfg.access_token == owner_jwt


def test_supabase_pull_owner_jwt_pagination_caching_and_no_secret_leak(tmp_path):
    img1 = tmp_path / "src1.jpg"
    img2 = tmp_path / "src2.jpg"
    h1 = _write_jpeg(img1, (60, 125, 45))
    h2 = _write_jpeg(img2, (45, 45, 40))
    p1 = f"{OWNER_UUID}/{FRUIT_TRAIN}/{CAP_T1}.jpg"
    p2 = f"{OWNER_UUID}/{FRUIT_HOLD}/{CAP_H1}.jpg"
    img_bytes = {p1: img1.read_bytes(), p2: img2.read_bytes()}

    fruit_rows = [
        {
            "fruit_id": FRUIT_TRAIN,
            "session_id": "sess-train-1",
            "cultivar": "hass",
            "split_role": "train",
            "source_context": "home",
            "ready_date": "2026-11-08",
        },
        {
            "fruit_id": FRUIT_HOLD,
            "session_id": "sess-holdout-1",
            "cultivar": "hass",
            "split_role": "phone_test_holdout",
            "frozen_at": "2026-11-06T00:00:00Z",
            "source_context": "store",
            "ready_date": "2026-11-05",
        },
    ]
    capture_rows = [
        {
            "capture_id": CAP_T1,
            "fruit_id": FRUIT_TRAIN,
            "captured_at": "2026-11-05T12:00:00Z",
            "utc_offset_min": 0,
            "storage_path": p1,
            "image_sha256": h1,
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 16 Pro",
            "status": "unavailable",
            "predicted_stage": None,
            "predicted_probs": None,
            "app_mode": "local",
        },
        {
            "capture_id": CAP_H1,
            "fruit_id": FRUIT_HOLD,
            "captured_at": "2026-11-05T12:00:00Z",
            "utc_offset_min": 0,
            "storage_path": p2,
            "image_sha256": h2,
            "image_width": 160,
            "image_height": 120,
            "crop_x": 10,
            "crop_y": 10,
            "crop_size": 100,
            "device_model": "iPhone 16 Pro",
            "status": "uncertain",
            "predicted_stage": None,
            "predicted_probs": {"firm": 0.4, "breaking": 0.3, "ready": 0.2, "overripe": 0.1},
            "app_mode": "evaluation",
        },
    ]

    pub_key = "sb_publishable_demo_key"
    owner_jwt = _make_test_jwt({"role": "authenticated", "sub": OWNER_UUID})
    storage_downloads: list[str] = []

    class _FakeResp:
        def __init__(self, body: bytes):
            self._bio = io.BytesIO(body)

        def read(self, n: int = -1) -> bytes:
            return self._bio.read(n)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def _fake_urlopen(req, timeout=60):
        assert req.get_header("Authorization") == f"Bearer {owner_jwt}"
        assert req.get_header("Apikey") == pub_key
        url = req.full_url
        assert "sign" not in url  # never mint or use signed URLs
        if "/rest/v1/field_fruits" in url:
            lo, hi = (int(x) for x in req.get_header("Range").split("-"))
            return _FakeResp(json.dumps(fruit_rows[lo : hi + 1]).encode("utf-8"))
        if "/rest/v1/field_captures" in url:
            lo, hi = (int(x) for x in req.get_header("Range").split("-"))
            return _FakeResp(json.dumps(capture_rows[lo : hi + 1]).encode("utf-8"))
        if "/storage/v1/object/field-captures/" in url:
            rel = url.split("/storage/v1/object/field-captures/", 1)[1]
            storage_downloads.append(rel)
            return _FakeResp(img_bytes[rel])
        raise AssertionError(f"unexpected URL: {url}")

    cfg = fs.SupabaseConfig.from_env(
        {
            "SUPABASE_URL": "https://demo.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": pub_key,
            "SUPABASE_ACCESS_TOKEN": owner_jwt,
        }
    )
    client = fs.SupabaseFieldClient(cfg, page_size=1, urlopen=_fake_urlopen)

    out = tmp_path / "synced"
    # Default pull downloads ONLY train/val photo (does NOT download holdout photo!).
    rep_default = fs.pull_field(out=out, from_supabase=True, supabase_client=client)
    assert rep_default.rows == 1
    assert storage_downloads == [p1]

    # Opt-in --include-holdout reuses cached p1 and downloads only p2.
    storage_downloads.clear()
    rep_all = fs.pull_field(out=out, from_supabase=True, include_holdout=True, supabase_client=client)
    assert rep_all.rows == 2 and rep_all.fruits == 2
    assert storage_downloads == [p2]
    supabase_preds = {
        p["sample_id"]: p
        for p in (json.loads(ln) for ln in (out / "predictions.field.jsonl").read_text(encoding="utf-8").splitlines())
    }
    assert supabase_preds[CAP_T1]["status"] == "unavailable"
    assert supabase_preds[CAP_T1]["top_class"] is None
    assert supabase_preds[CAP_H1]["status"] == "uncertain"
    assert supabase_preds[CAP_H1]["top_class"] is None
    assert supabase_preds[CAP_H1]["probabilities"]["firm"] == pytest.approx(0.4)

    for artifact in (
        out / "manifest.csv",
        out / "DATASET_CARD.md",
        out / fs.FREEZE_FILENAME,
        out / fs.METADATA_FILENAME,
        out / fs.QUARANTINE_FILENAME,
    ):
        text = artifact.read_text(encoding="utf-8")
        assert owner_jwt not in text and pub_key not in text


# --------------------------------------------------------------------------- CLI & UTF-8 compliance tests


def test_cli_datasets_pull_field_and_utf8_encoding_compliance(tmp_path, capsys):
    bundle, _ = _make_collector_bundle(tmp_path / "bundle")
    out = tmp_path / "cli-out"

    # Default CLI pull: train/val only (2 rows).
    assert main(["datasets", "pull-field", "--bundle", str(bundle), "--out", str(out)]) == 0
    assert "2 rows, 2 fruits" in capsys.readouterr().out

    # Explicit --freeze-holdout exports holdout test split (4 rows, 3 fruits).
    assert main(["datasets", "pull-field", "--bundle", str(bundle), "--freeze-holdout", "--out", str(out)]) == 0
    assert "4 rows, 3 fruits" in capsys.readouterr().out
    assert (out / fs.FREEZE_FILENAME).is_file()
    assert (out / fs.QUARANTINE_FILENAME).is_file()

    # Mutating frozen phone_test_holdout fruit via CLI exits cleanly with code 1.
    fruits_path = bundle / "fruits.jsonl"
    rows = [json.loads(line) for line in fruits_path.read_text(encoding="utf-8").splitlines()]
    for r in rows:
        if r["fruit_id"] == FRUIT_HOLD:
            r["split_role"] = "train"
    _write_jsonl(fruits_path, rows)
    assert main(["datasets", "pull-field", "--bundle", str(bundle), "--include-holdout", "--out", str(out)]) == 1
    assert "frozen as 'phone_test_holdout'" in capsys.readouterr().err

    # Verify static UTF-8 text I/O check directly on field_sync.py and this test module.
    assert unspecified_encoding(Path(fs.__file__).read_text(encoding="utf-8")) == []
    assert unspecified_encoding(Path(__file__).read_text(encoding="utf-8")) == []


# --------------------------------------------------------------------------- Blocking-fix regression tests


def test_exact_status_preservation_never_infers_covered_from_probs_or_uncertain(tmp_path):
    bundle = tmp_path / "bundle"
    photos = bundle / "photos"
    h1 = _write_jpeg(photos / "c1.jpg", (50, 110, 45))
    h2 = _write_jpeg(photos / "c2.jpg", (55, 105, 45))
    h3 = _write_jpeg(photos / "c3.jpg", (60, 100, 45))
    h4 = _write_jpeg(photos / "c4.jpg", (65, 95, 45))

    _write_jsonl(
        bundle / "fruits.jsonl",
        [{"fruit_id": "F1", "session_id": "s1", "split_role": "train", "ready_date": "2026-11-08"}],
    )

    # 1. Missing status with probabilities MUST be rejected (never inferred as evaluation-result/result/estimate).
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "c-missing-status",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T12:00:00Z",
                "storage_path": "c1.jpg",
                "image_sha256": h1,
                "predicted_probs": {"firm": 0.45, "breaking": 0.35, "ready": 0.1, "overripe": 0.1},
                "app_mode": "evaluation",
            }
        ],
    )
    with pytest.raises(fs.FieldSyncError, match="without explicit status"):
        fs.pull_field(out=tmp_path / "out-missing", bundle=bundle)

    # 2. unavailable/error with non-null probabilities or top_class MUST be rejected.
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "c-bad-unavail",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T12:00:00Z",
                "storage_path": "c1.jpg",
                "image_sha256": h1,
                "status": "unavailable",
                "predicted_probs": {"firm": 0.9, "breaking": 0.05, "ready": 0.03, "overripe": 0.02},
                "app_mode": "local",
            }
        ],
    )
    with pytest.raises(fs.FieldSyncError, match="requires null"):
        fs.pull_field(out=tmp_path / "out-bad-unavail", bundle=bundle)

    # 3. Exact status preservation for unavailable, error, uncertain (with probs!), and estimate.
    _write_jsonl(
        bundle / "captures.jsonl",
        [
            {
                "capture_id": "c-unavail",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T10:00:00Z",
                "storage_path": "c1.jpg",
                "image_sha256": h1,
                "status": "unavailable",
                "top_class": None,
                "probabilities": None,
                "app_mode": "local",
            },
            {
                "capture_id": "c-err",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T11:00:00Z",
                "storage_path": "c2.jpg",
                "image_sha256": h2,
                "status": "error",
                "top_class": None,
                "probabilities": None,
                "app_mode": "local",
            },
            {
                "capture_id": "c-uncertain",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T12:00:00Z",
                "storage_path": "c3.jpg",
                "image_sha256": h3,
                "status": "uncertain",
                "predicted_stage": None,
                "predicted_probs": {"firm": 0.45, "breaking": 0.35, "ready": 0.1, "overripe": 0.1},
                "model_id": "ripecheck-stage",
                "model_version": "0.1.0",
                "app_mode": "evaluation",
            },
            {
                "capture_id": "c-estimate",
                "fruit_id": "F1",
                "captured_at": "2026-11-05T13:00:00Z",
                "storage_path": "c4.jpg",
                "image_sha256": h4,
                "status": "estimate",
                "predicted_stage": "firm",
                "predicted_probs": {"firm": 0.85, "breaking": 0.1, "ready": 0.03, "overripe": 0.02},
                "model_id": "ripecheck-stage",
                "model_version": "0.1.0",
                "app_mode": "evaluation",
            },
        ],
    )
    out = tmp_path / "out-ok"
    fs.pull_field(out=out, bundle=bundle)
    preds = {
        p["sample_id"]: p
        for p in (json.loads(ln) for ln in (out / "predictions.field.jsonl").read_text(encoding="utf-8").splitlines())
    }
    assert preds["c-unavail"]["status"] == "unavailable"
    assert preds["c-unavail"]["top_class"] is None and preds["c-unavail"]["probabilities"] is None
    assert preds["c-err"]["status"] == "error"
    assert preds["c-err"]["top_class"] is None and preds["c-err"]["probabilities"] is None
    assert preds["c-uncertain"]["status"] == "uncertain"
    assert preds["c-uncertain"]["top_class"] is None
    assert preds["c-uncertain"]["probabilities"]["firm"] == pytest.approx(0.45)
    assert preds["c-estimate"]["status"] == "estimate"
    assert preds["c-estimate"]["top_class"] == "firm"


def test_first_pull_pre_indexes_all_splits_before_holdout_filter_and_requires_holdout_digests(tmp_path):
    """Train capture timestamped BEFORE holdout still fails on first default pull (no prior ledger)."""
    # 1. Shared session_id where train precedes holdout in timestamp order.
    b_sess = tmp_path / "b-sess"
    h_t = _write_jpeg(b_sess / "photos" / "t.jpg", (50, 120, 40))
    h_h = _write_jpeg(b_sess / "photos" / "h.jpg", (60, 100, 45))
    _write_jsonl(
        b_sess / "fruits.jsonl",
        [
            {"fruit_id": "FT", "session_id": "sess-shared", "split_role": "train", "ready_date": "2026-11-08"},
            {
                "fruit_id": "FH",
                "session_id": "sess-shared",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-12T00:00:00Z",
                "ready_date": "2026-11-12",
            },
        ],
    )
    _write_jsonl(
        b_sess / "captures.jsonl",
        [
            {
                "capture_id": "cap-t",
                "fruit_id": "FT",
                "captured_at": "2026-11-04T10:00:00Z",  # EARLIER than holdout!
                "storage_path": "t.jpg",
                "image_sha256": h_t,
                "app_mode": "local",
            },
            {
                "capture_id": "cap-h",
                "fruit_id": "FH",
                "captured_at": "2026-11-10T10:00:00Z",  # LATER than train!
                "storage_path": "h.jpg",
                "image_sha256": h_h,
                "app_mode": "local",
            },
        ],
    )
    out_sess = tmp_path / "out-sess"
    with pytest.raises(fs.SplitFreezeError, match="cross-split session leakage"):
        fs.pull_field(out=out_sess, bundle=b_sess, include_holdout=False)
    assert not out_sess.exists()

    # 2. Shared sample_id where train precedes holdout.
    b_sid = tmp_path / "b-sid"
    h_t2 = _write_jpeg(b_sid / "photos" / "t.jpg", (51, 120, 40))
    h_h2 = _write_jpeg(b_sid / "photos" / "h.jpg", (61, 100, 45))
    _write_jsonl(
        b_sid / "fruits.jsonl",
        [
            {"fruit_id": "FT", "session_id": "sess-t", "split_role": "train", "ready_date": "2026-11-08"},
            {
                "fruit_id": "FH",
                "session_id": "sess-h",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-12T00:00:00Z",
                "ready_date": "2026-11-12",
            },
        ],
    )
    _write_jsonl(
        b_sid / "captures.jsonl",
        [
            {
                "capture_id": "same-sample-id",
                "fruit_id": "FT",
                "captured_at": "2026-11-04T10:00:00Z",
                "storage_path": "t.jpg",
                "image_sha256": h_t2,
                "app_mode": "local",
            },
            {
                "capture_id": "same-sample-id",
                "fruit_id": "FH",
                "captured_at": "2026-11-10T10:00:00Z",
                "storage_path": "h.jpg",
                "image_sha256": h_h2,
                "app_mode": "local",
            },
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="cross-split sample leakage"):
        fs.pull_field(out=tmp_path / "out-sid", bundle=b_sid, include_holdout=False)

    # 3. Shared image_sha256 where train precedes holdout (even when train omits image_sha256!).
    b_sha = tmp_path / "b-sha"
    h_shared = _write_jpeg(b_sha / "photos" / "t.jpg", (52, 120, 40))
    (b_sha / "photos" / "h.jpg").write_bytes((b_sha / "photos" / "t.jpg").read_bytes())
    _write_jsonl(
        b_sha / "fruits.jsonl",
        [
            {"fruit_id": "FT", "session_id": "sess-t", "split_role": "train", "ready_date": "2026-11-08"},
            {
                "fruit_id": "FH",
                "session_id": "sess-h",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-12T00:00:00Z",
                "ready_date": "2026-11-12",
            },
        ],
    )
    _write_jsonl(
        b_sha / "captures.jsonl",
        [
            {
                "capture_id": "cap-t",
                "fruit_id": "FT",
                "captured_at": "2026-11-04T10:00:00Z",
                "storage_path": "t.jpg",
                # Deliberately omit image_sha256 on train capture: materialized hash must still hit pre-indexed holdout!
                "app_mode": "local",
            },
            {
                "capture_id": "cap-h",
                "fruit_id": "FH",
                "captured_at": "2026-11-10T10:00:00Z",
                "storage_path": "h.jpg",
                "image_sha256": h_shared,
                "app_mode": "local",
            },
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="cross-split duplicate photo sha256"):
        fs.pull_field(out=tmp_path / "out-sha", bundle=b_sha, include_holdout=False)

    # 4. Missing image_sha256 on holdout capture during default pull MUST fail.
    b_no_sha = tmp_path / "b-no-sha"
    h_t3 = _write_jpeg(b_no_sha / "photos" / "t.jpg", (53, 120, 40))
    _write_jpeg(b_no_sha / "photos" / "h.jpg", (63, 100, 45))
    _write_jsonl(
        b_no_sha / "fruits.jsonl",
        [
            {"fruit_id": "FT", "session_id": "sess-t", "split_role": "train", "ready_date": "2026-11-08"},
            {
                "fruit_id": "FH",
                "session_id": "sess-h",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-12T00:00:00Z",
                "ready_date": "2026-11-12",
            },
        ],
    )
    _write_jsonl(
        b_no_sha / "captures.jsonl",
        [
            {
                "capture_id": "cap-t",
                "fruit_id": "FT",
                "captured_at": "2026-11-04T10:00:00Z",
                "storage_path": "t.jpg",
                "image_sha256": h_t3,
                "app_mode": "local",
            },
            {
                "capture_id": "cap-h-nodigest",
                "fruit_id": "FH",
                "captured_at": "2026-11-10T10:00:00Z",
                "storage_path": "h.jpg",
                "app_mode": "local",
            },
        ],
    )
    with pytest.raises(fs.FieldSyncError, match="missing required image_sha256"):
        fs.pull_field(out=tmp_path / "out-nodigest", bundle=b_no_sha, include_holdout=False)


def test_atomic_publication_leaves_no_partial_manifest_on_failure_and_no_stale_test_preds(tmp_path):
    bundle, _ = _make_collector_bundle(tmp_path / "bundle")
    out = tmp_path / "published"

    # 1. Include holdout first -> writes manifest.csv (4 rows) + predictions.field.jsonl (CAP_H1).
    fs.pull_field(out=out, bundle=bundle, include_holdout=True)
    orig_manifest_bytes = (out / "manifest.csv").read_bytes()
    orig_freeze_bytes = (out / fs.FREEZE_FILENAME).read_bytes()
    assert (out / "predictions.field.jsonl").is_file()

    # 2. Failed pull (corrupted photo sha256) leaves existing out/ completely untouched & no staging dir behind.
    caps_path = bundle / "captures.jsonl"
    orig_caps_text = caps_path.read_text(encoding="utf-8")
    bad_caps = [json.loads(line) for line in orig_caps_text.splitlines()]
    for row in bad_caps:
        if row["capture_id"] == CAP_T1:
            row["image_sha256"] = "0" * 64
    _write_jsonl(caps_path, bad_caps)
    with pytest.raises(fs.FieldSyncError, match="sha256 mismatch"):
        fs.pull_field(out=out, bundle=bundle, include_holdout=True)
    assert (out / "manifest.csv").read_bytes() == orig_manifest_bytes
    assert (out / fs.FREEZE_FILENAME).read_bytes() == orig_freeze_bytes
    assert not list(tmp_path.glob(".published.staging-*"))
    caps_path.write_text(orig_caps_text, encoding="utf-8")

    # 3. Default train/val pull after holdout pull MUST remove stale test predictions and holdout photos!
    rep = fs.pull_field(out=out, bundle=bundle, include_holdout=False)
    assert rep.rows == 2
    assert not (out / "predictions.field.jsonl").exists()
    assert not (out / "images" / f"{CAP_H1}.jpg").exists()
    assert (out / "images" / f"{CAP_T1}.jpg").is_file()


def test_authoritative_freeze_and_replay_immutability_blocks_unfrozen_shrink_add_and_mutation(tmp_path):
    bundle, hashes = _make_collector_bundle(tmp_path / "bundle")
    fruits_path = bundle / "fruits.jsonl"
    caps_path = bundle / "captures.jsonl"

    # 1. Unfrozen phone_test_holdout (frozen_at=NULL) MUST be rejected unless --freeze-holdout is passed.
    orig_fruits = [json.loads(line) for line in fruits_path.read_text(encoding="utf-8").splitlines()]
    unfrozen_fruits = [
        {k: v for k, v in r.items() if k != "frozen_at"} if r["fruit_id"] == FRUIT_HOLD else r for r in orig_fruits
    ]
    _write_jsonl(fruits_path, unfrozen_fruits)
    out_unfrozen = tmp_path / "out-unfrozen"
    with pytest.raises(fs.SplitFreezeError, match="unfrozen phone_test_holdout"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)
    assert not out_unfrozen.exists()

    # Explicit freeze_holdout=True records immutable pin in split_freeze.json.
    rep = fs.pull_field(out=out_unfrozen, bundle=bundle, freeze_holdout=True)
    assert rep.rows == 4
    pin = json.loads((out_unfrozen / fs.FREEZE_FILENAME).read_text(encoding="utf-8"))
    assert set(pin["frozen_holdout_samples"]) == {CAP_H1, CAP_H2}
    assert pin["frozen_holdout_samples"][CAP_H1] == {
        "session_id": "sess-holdout-kitchen",
        "fruit_id": FRUIT_HOLD,
        "image_sha256": hashes["h1"],
        "label": "firm",
    }

    # Replay against pinned holdout succeeds when unchanged.
    assert fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True).rows == 4

    orig_caps = [json.loads(line) for line in caps_path.read_text(encoding="utf-8").splitlines()]

    # 2. Shrink (removing CAP_H2) MUST fail immediately!
    _write_jsonl(caps_path, [c for c in orig_caps if c["capture_id"] != CAP_H2])
    with pytest.raises(fs.SplitFreezeError, match="removed \\(shrink\\)"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)

    # 3. Grow (adding CAP_H3 to frozen holdout) MUST fail immediately!
    h3 = _write_jpeg(bundle / "photos" / "h3.jpg", (48, 88, 42))
    _write_jsonl(
        caps_path,
        orig_caps
        + [
            {
                "capture_id": "33333333-3333-4333-8333-333333333399",
                "fruit_id": FRUIT_HOLD,
                "captured_at": "2026-11-10T12:00:00Z",
                "utc_offset_min": -300,
                "storage_path": "h3.jpg",
                "image_sha256": h3,
                "device_model": "iPhone 16 Pro",
                "app_mode": "local",
            }
        ],
    )
    with pytest.raises(fs.SplitFreezeError, match="added after freeze"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)

    # 4. Label mutation (changing FRUIT_HOLD ready_date) MUST fail immediately!
    _write_jsonl(caps_path, orig_caps)
    mutated_label = [dict(r, ready_date="2026-11-05") if r["fruit_id"] == FRUIT_HOLD else r for r in unfrozen_fruits]
    _write_jsonl(fruits_path, mutated_label)
    with pytest.raises(fs.SplitFreezeError, match="mutated after freeze"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)

    # 5. Session mutation MUST fail immediately!
    mutated_session = [
        dict(r, session_id="sess-holdout-renamed") if r["fruit_id"] == FRUIT_HOLD else r for r in unfrozen_fruits
    ]
    _write_jsonl(fruits_path, mutated_session)
    with pytest.raises(fs.SplitFreezeError, match="mutated after freeze"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)

    # 6. image_sha256 mutation MUST fail immediately!
    _write_jsonl(fruits_path, unfrozen_fruits)
    h1_mut = _write_jpeg(bundle / "photos" / "h1-mut.jpg", (25, 90, 30))
    mutated_sha_caps = [
        dict(c, storage_path="h1-mut.jpg", image_sha256=h1_mut) if c["capture_id"] == CAP_H1 else c for c in orig_caps
    ]
    _write_jsonl(caps_path, mutated_sha_caps)
    with pytest.raises(fs.SplitFreezeError, match="mutated after freeze"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)

    # 7. fruit_id mutation on a frozen sample MUST fail immediately!
    other_hold_fid = "22222222-2222-4222-8222-222222222298"
    _write_jsonl(
        fruits_path,
        unfrozen_fruits
        + [
            {
                "fruit_id": other_hold_fid,
                "session_id": "sess-holdout-kitchen",
                "cultivar": "hass",
                "split_role": "phone_test_holdout",
                "frozen_at": "2026-11-11T12:00:00Z",
                "source_context": "home",
                "ready_date": "2026-11-08",
                "ready_end_date": "2026-11-10",
            }
        ],
    )
    mutated_fruit_caps = [dict(c, fruit_id=other_hold_fid) if c["capture_id"] == CAP_H1 else c for c in orig_caps]
    _write_jsonl(caps_path, mutated_fruit_caps)
    with pytest.raises(fs.SplitFreezeError, match="mutated after freeze"):
        fs.pull_field(out=out_unfrozen, bundle=bundle, include_holdout=True)


def test_local_bundle_null_fields_photo_sha256_inedible_defect_and_80char_collision_loop(tmp_path):
    bundle = tmp_path / "ios-bundle"
    photos = bundle / "photos"
    prefix_85 = "fruit_long_prefix_" + "x" * 67
    assert len(prefix_85) == 85
    sid_a = prefix_85 + "_capture_001"
    sid_b = prefix_85 + "_capture_002"
    sid_c = prefix_85 + "_capture_003"
    sid_defect_only = "F-DEFECT-ONLY-1"

    h_a = _write_jpeg(photos / "a.jpg", (50, 120, 40))
    h_b = _write_jpeg(photos / "b.jpg", (55, 115, 42))
    h_c = _write_jpeg(photos / "c.jpg", (60, 110, 44))
    h_d = _write_jpeg(photos / "d.jpg", (45, 50, 40))

    _write_jsonl(
        bundle / "ripecheck-field-log-2026-11-05.jsonl",
        [
            # Explicit null fields on unavailable local capture + legacy photo_sha256 + inedible-defect with ready_date
            {
                "sample_id": sid_a,
                "source": "field",
                "status": "unavailable",
                "top_class": None,
                "probabilities": None,
                "model_id": None,
                "model_version": None,
                "fruit_id": "F-IOS-1",
                "session_id": "sess-ios-train",
                "split_role": "train",
                "captured_at": "2026-11-05T12:00:00.000Z",
                "utc_offset_min": None,
                "device": None,
                "notes": None,
                "image_file": "a.jpg",
                "image_width": None,
                "image_height": None,
                "crop": None,
                "exif_orientation": None,
                "exif": None,
                "perceived_firmness": None,
                "photo_sha256": h_a,
                "app_mode": "local",
                "ready_date": "2026-11-08",
                "cut_check_stage": "inedible-defect",
                "cut_check_notes": "browning=heavy; bruising",
            },
            # Colliding 85-char prefix #2
            {
                "sample_id": sid_b,
                "fruit_id": "F-IOS-1",
                "session_id": "sess-ios-train",
                "split_role": "train",
                "captured_at": "2026-11-05T12:05:00.000Z",
                "image_file": "b.jpg",
                "photo_sha256": h_b,
                "status": "unavailable",
                "top_class": None,
                "probabilities": None,
                "app_mode": "local",
            },
            # Colliding 85-char prefix #3
            {
                "sample_id": sid_c,
                "fruit_id": "F-IOS-1",
                "session_id": "sess-ios-train",
                "split_role": "train",
                "captured_at": "2026-11-05T12:10:00.000Z",
                "image_file": "c.jpg",
                "photo_sha256": h_c,
                "status": "unavailable",
                "top_class": None,
                "probabilities": None,
                "app_mode": "local",
            },
            # Fruit with ONLY inedible_defect and NO ready_date -> quarantined (not crash, not a 5th ripeness stage)
            {
                "sample_id": sid_defect_only,
                "fruit_id": "F-DEFECT-ONLY",
                "session_id": "sess-ios-train",
                "split_role": "train",
                "captured_at": "2026-11-05T12:15:00.000Z",
                "image_file": "d.jpg",
                "photo_sha256": h_d,
                "status": "unavailable",
                "top_class": None,
                "probabilities": None,
                "app_mode": "local",
                "cut_check_stage": "inedible_defect",
            },
        ],
    )

    out = tmp_path / "ios-out"
    rep = fs.pull_field(out=out, bundle=bundle)
    assert rep.rows == 3
    m = load_manifest(rep.manifest)
    by_id = {s.sample_id: s for s in m.samples}
    assert set(by_id) == {sid_a, sid_b, sid_c}
    # All 3 colliding 85-char prefixes produced distinct filenames with stem <= 80 chars.
    rel_paths = [by_id[s].image_path for s in (sid_a, sid_b, sid_c)]
    assert len(set(rel_paths)) == 3
    assert all(len(Path(p).stem) <= fs.MAX_FILENAME_STEM_LEN for p in rel_paths)
    # 4-class stage preserved from ready_date while defect notes + flag stay separate.
    assert by_id[sid_a].label == "firm"
    assert "browning=heavy" in by_id[sid_a].extra["cut_check"]
    meta_rows = [json.loads(line) for line in (out / fs.METADATA_FILENAME).read_text(encoding="utf-8").splitlines()]
    assert all(r["inedible_defect"] is True for r in meta_rows)
    # Defect-only fruit without 4-class truth was quarantined cleanly.
    quarantined = [json.loads(line) for line in (out / fs.QUARANTINE_FILENAME).read_text(encoding="utf-8").splitlines()]
    assert any(q["sample_id"] == sid_defect_only and "inedible_defect" in q["reason"] for q in quarantined)

    # Tampered photo against legacy photo_sha256 MUST fail with sha256 mismatch.
    _write_jpeg(photos / "a.jpg", (10, 10, 10))
    with pytest.raises(fs.FieldSyncError, match="sha256 mismatch"):
        fs.pull_field(out=tmp_path / "ios-tampered", bundle=bundle)


def test_supabase_sql_migration_security_and_status_invariants():
    sql_path = REPO_ROOT / "supabase" / "migrations" / "001_field_collector.sql"
    sql = sql_path.read_text(encoding="utf-8").lower()

    revoke_stmt = "revoke all on table public.field_fruits, public.field_captures from public, anon, authenticated;"
    grant_fruits = "grant select, insert, update on table public.field_fruits to authenticated;"
    grant_captures = "grant select, insert on table public.field_captures to authenticated;"
    assert revoke_stmt in sql
    assert grant_fruits in sql
    assert grant_captures in sql
    assert sql.index(revoke_stmt) < sql.index(grant_fruits)
    assert sql.index(revoke_stmt) < sql.index(grant_captures)
    assert "grant select, insert, update, delete on table public.field_fruits" not in sql

    assert "status text not null" in sql
    assert "check (status in ('unavailable', 'error', 'uncertain', 'estimate'))" in sql
    assert "status in ('unavailable', 'error') and predicted_stage is null and predicted_probs is null" in sql
    assert "status = 'uncertain' and predicted_stage is null" in sql
    assert "status = 'estimate' and predicted_stage is not null and predicted_probs is not null" in sql

    assert "field_captures_storage_no_update" in sql
    assert "field_captures_storage_no_delete" in sql
    assert "as restrictive" in sql
