"""Importers against small look-alike fixtures (no network)."""

from __future__ import annotations

import csv
import json
import math
import shutil
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from ripecheck_ml import datasets as ds
from ripecheck_ml.manifest import ManifestError, load_manifest
from ripecheck_ml.xlsx import read_table, write_simple_xlsx

HEADER = ["File Name", "Time Stamp", "Storage Group", "Sample", "Day of Experiment", "Ripening Index Classification"]


def _studio_image(path: Path, stage: int, size: int = 160) -> None:
    im = Image.new("RGB", (size, size), (228, 230, 236))
    d = ImageDraw.Draw(im)
    colour = [(70, 130, 50), (60, 90, 45), (50, 50, 40), (45, 35, 45), (60, 30, 40)][stage - 1]
    d.ellipse([50, 30, 110, 130], fill=colour)
    im.save(path, quality=92)


def _hass_lookalike(tmp: Path) -> tuple[Path, Path]:
    """Registry dir + zip shaped like the Mendeley Hass archive."""
    root = tmp / "zipsrc" / "Hass Avocado Ripening Photographic Dataset"
    imgs = root / "Avocado Ripening Dataset"
    imgs.mkdir(parents=True)
    rows = [HEADER]
    plan = {"1": [1, 1, 2, 3, 4], "2": [1, 2, 3, 3, 5], "3": [1, 1, 1, 2, 2]}  # fruit 3 never ripens
    for sample, stages in plan.items():
        for day, stage in enumerate(stages, start=1):
            for side in "ab":
                name = f"T20_d{day:02d}_{int(sample):03d}_{side}_{stage}"
                rows.append(
                    [
                        name,
                        f"2022-04-{day:02d} 10:00:0{'0' if side == 'a' else '5'}",
                        "T20",
                        sample,
                        str(day),
                        str(stage),
                    ]
                )
                _studio_image(imgs / f"{name}.jpg", stage)
    rows.append(["T20_d09_009_a_1", "2022-04-09 10:00:00", "T20", "9", "9", "1"])  # no image file
    sheet = write_simple_xlsx(root / "Avocado Ripening Dataset.xlsx", rows)
    zpath = tmp / "hass.zip"
    with zipfile.ZipFile(zpath, "w") as z:
        for p in sorted((tmp / "zipsrc").rglob("*")):
            z.write(p, p.relative_to(tmp / "zipsrc").as_posix())
    reg = tmp / "registry"
    reg.mkdir()
    text = (ds.REGISTRY_DIR / "hass-mendeley.toml").read_text(encoding="utf-8")
    text = text.replace("image_count = 14710", f"image_count = {len(list(imgs.glob('*.jpg')))}")
    real_sha = text.split('spreadsheet_sha256 = "')[1].split('"')[0]
    text = text.replace(real_sha, ds.sha256_path(sheet))
    (reg / "hass-mendeley.toml").write_text(text, encoding="utf-8")
    return reg, zpath


def test_xlsx_roundtrip(tmp_path):
    p = write_simple_xlsx(tmp_path / "t.xlsx", [["a", "b"], ["1", "x & y"], ["", ""], ["2", "<z>"]])
    assert read_table(p) == [{"a": "1", "b": "x & y"}, {"a": "2", "b": "<z>"}]


def test_fetch_requires_licence(tmp_path):
    reg, zpath = _hass_lookalike(tmp_path)
    with pytest.raises(ds.DatasetError, match="accept-license"):
        ds.fetch("hass-mendeley", accept_license=False, from_zip=zpath, root=tmp_path / "ext", registry_dir=reg)


def test_hass_fetch_import_and_labels(tmp_path):
    reg, zpath = _hass_lookalike(tmp_path)
    ext = tmp_path / "ext"
    ds.fetch("hass-mendeley", accept_license=True, from_zip=zpath, root=ext, registry_dir=reg)
    fetched = json.loads((ext / "hass-mendeley" / "raw" / "FETCHED.json").read_text(encoding="utf-8"))
    assert fetched["image_count"] == 30 and fetched["warnings"]  # look-alike zip hash ≠ observed hash
    rep = ds.import_dataset("hass-mendeley", root=ext, registry_dir=reg)
    assert rep.rows == 30 and rep.fruits == 3 and rep.skipped == ["T20_d09_009_a_1"]
    m = load_manifest(rep.manifest)
    assert m.labels.source == "provided"
    by_id = {s.sample_id: s for s in m.samples}
    assert by_id["T20_d01_001_a_1"].label == "firm"
    assert by_id["T20_d03_001_a_2"].label == "breaking"
    assert by_id["T20_d04_001_a_3"].label == "ready" and by_id["T20_d05_001_a_4"].label == "ready"
    assert by_id["T20_d05_002_a_5"].label == "overripe"
    # ready day = first day at stage >= 3: fruit 1 → day 4, fruit 2 → day 3; fruit 3 never
    assert by_id["T20_d01_001_a_1"].days_to_ready == 3 and by_id["T20_d05_002_b_5"].days_to_ready == -2
    assert math.isnan(by_id["T20_d01_003_a_1"].days_to_ready)
    crop = by_id["T20_d01_001_a_1"].crop
    assert crop and crop["width"] == crop["height"]
    assert crop["x"] <= 50 and crop["x"] + crop["width"] >= 110 and crop["y"] <= 30 and crop["y"] + crop["width"] >= 130
    card = (ext / "hass-mendeley" / "DATASET_CARD.md").read_text(encoding="utf-8")
    assert "synthetic: false" in card and "CC BY 4.0" in card and "Visual/tactile" in card


def test_spreadsheet_hash_is_enforced(tmp_path):
    reg, zpath = _hass_lookalike(tmp_path)
    toml = reg / "hass-mendeley.toml"
    text = toml.read_text(encoding="utf-8")
    sha = text.split('spreadsheet_sha256 = "')[1].split('"')[0]
    toml.write_text(text.replace(sha, "0" * 64), encoding="utf-8")
    with pytest.raises(ds.DatasetError, match="spreadsheet sha256"):
        ds.fetch("hass-mendeley", accept_license=True, from_zip=zpath, root=tmp_path / "ext", registry_dir=reg)


def test_provided_label_mismatch_is_rejected(tmp_path):
    reg, zpath = _hass_lookalike(tmp_path)
    ext = tmp_path / "ext"
    ds.fetch("hass-mendeley", accept_license=True, from_zip=zpath, root=ext, registry_dir=reg)
    rep = ds.import_dataset("hass-mendeley", root=ext, registry_dir=reg, crops="default")
    rows = list(csv.DictReader(rep.manifest.open(encoding="utf-8")))
    rows[0]["label"] = "overripe"
    with rep.manifest.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    with pytest.raises(ManifestError, match="disagrees with provided_stage"):
        load_manifest(rep.manifest)


def test_documented_only_dataset_cannot_be_fetched(tmp_path):
    with pytest.raises(ds.DatasetError, match="documentation only"):
        ds.fetch("strawberry-avocado-mendeley", accept_license=True, root=tmp_path)


def _field_record(sid, fruit, when, *, status="evaluation-result", mode="evaluation", crop=None, w=320, h=240):
    probs = {"firm": 0.1, "breaking": 0.2, "ready": 0.6, "overripe": 0.1} if status.endswith("result") else None
    return {
        "sample_id": sid,
        "source": "field",
        "status": status,
        "top_class": "ready" if probs else None,
        "probabilities": probs,
        "model_id": "ripecheck-stage" if probs else None,
        "model_version": "0.1.0" if probs else None,
        "fruit_id": fruit,
        "captured_at": when,
        "device": "iPhone; Safari 19",
        "notes": "",
        "image_file": f"{sid}.jpg",
        "image_width": w,
        "image_height": h,
        "crop": crop or {"x": 40, "y": 0, "size": 240},
        "app_mode": mode,
        "image_source": "camera",
    }


def test_import_field(tmp_path):
    photos = tmp_path / "photos"
    photos.mkdir()
    recs = [
        _field_record("A07-20261104T230000", "A07", "2026-11-04T23:00:00.000Z"),  # local (-05:00) = Nov 4
        _field_record("A07-20261105T150000", "A07", "2026-11-05T15:00:00.000Z", status="unavailable", mode="local"),
        _field_record("B01-20261105T150000", "B01", "2026-11-05T15:00:00.000Z", mode="simulation"),
        _field_record("C09-20261105T150000", "C09", "2026-11-05T15:00:00.000Z"),  # no ground truth
    ]
    for r in recs:
        Image.new("RGB", (320, 240), (90, 120, 60)).save(photos / r["image_file"], quality=95)
    log = tmp_path / "ripecheck-field-log-2026-11-05.jsonl"
    log.write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")
    gt = tmp_path / "gt.csv"
    gt.write_text(
        "fruit_id,ready_date,firmness_n,cut_check\nA07,2026-11-07,12.5,ok\nB01,2026-11-05,,\n", encoding="utf-8"
    )
    rep = ds.import_field([log], photos, gt, tmp_path / "field", tz="-05:00")
    assert rep.rows == 3 and any("C09" in s for s in rep.skipped)
    m = load_manifest(rep.manifest)
    by_id = {s.sample_id: s for s in m.samples}
    assert by_id["A07-20261104T230000"].days_to_ready == 3  # Nov 4 (local) → Nov 7
    assert by_id["A07-20261104T230000"].label == "firm"
    assert by_id["A07-20261105T150000"].days_to_ready == 2 and by_id["A07-20261105T150000"].label == "breaking"
    assert by_id["B01-20261105T150000"].label == "ready"
    assert by_id["A07-20261104T230000"].crop == {"x": 40, "y": 0, "width": 240, "height": 240}
    assert {s.split for s in m.samples} == {"test"}
    preds = [
        json.loads(x) for x in (tmp_path / "field" / "predictions.field.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    assert {p["sample_id"] for p in preds} == {"A07-20261104T230000", "A07-20261105T150000"}  # simulation dropped
    assert all(p["source"] == "field" for p in preds)


def test_field_log_schema_is_checked(tmp_path):
    bad = _field_record("x", "A", "2026-11-05T15:00:00Z")
    del bad["crop"]
    log = tmp_path / "log.jsonl"
    log.write_text(json.dumps(bad) + "\n", encoding="utf-8")
    with pytest.raises(ds.DatasetError, match="missing"):
        ds.load_field_log(log)


def test_fruit_bbox_rejects_clutter(tmp_path):
    rng = np.random.default_rng(0)
    p = tmp_path / "noise.jpg"
    Image.fromarray(rng.integers(0, 255, (120, 120, 3), dtype=np.uint8)).save(p)
    assert ds.fruit_bbox_crop(p) is None
    shutil.rmtree(tmp_path / "noise.jpg", ignore_errors=True)


def test_roboflow_folder_import(tmp_path):
    src = tmp_path / "export" / "test"
    for cls, colour in (("Under", (80, 140, 60)), ("Rip", (40, 50, 40)), ("Over", (70, 40, 50)), ("misc", (0, 0, 0))):
        (src / cls).mkdir(parents=True)
        Image.new("RGB", (64, 64), colour).save(src / cls / f"{cls}.jpg")
    shutil.copy(src / "Rip" / "Rip.jpg", src / "Rip" / "dup.jpg")  # exact duplicate
    zpath = tmp_path / "rf.zip"
    with zipfile.ZipFile(zpath, "w") as z:
        for p in (tmp_path / "export").rglob("*.jpg"):
            z.write(p, p.relative_to(tmp_path / "export").as_posix())
    ext = tmp_path / "ext"
    rep = ds.import_dataset("roboflow-avocado-ripe-level", root=ext, from_zip=zpath, accept_license=True)
    m = load_manifest(rep.manifest)
    assert sorted(s.label for s in m.samples) == ["firm", "overripe", "ready"]
    assert {s.split for s in m.samples} == {"test"} and any("misc" in x for x in rep.skipped)
