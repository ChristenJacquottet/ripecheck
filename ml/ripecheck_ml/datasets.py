"""Dataset registry, licence-gated fetching and importers that write RipeCheck manifests.

Registry entries live in ``ml/datasets/*.toml``. Downloaded data goes to
``ml/data/external/<name>/`` (git-ignored). Every importer writes, next to its
``manifest.csv``: a ``labels.toml`` (how rows become classes), a ``DATASET_CARD.md``
(provenance, licence, attribution, known limits) and keeps the raw files untouched.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import shutil
import tomllib
import urllib.request
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .manifest import COLUMNS, load_label_config
from .paths import ML_ROOT

REGISTRY_DIR = ML_ROOT / "datasets"
DATA_DIR = ML_ROOT / "data"
EXTERNAL_DIR = DATA_DIR / "external"
USER_AGENT = "ripecheck-ml/0.2 (+https://github.com/christenjacquottet/ripecheck)"
RESULT_STATUSES = {"unavailable", "error", "uncertain", "simulated-result", "evaluation-result", "result"}


class DatasetError(RuntimeError):
    pass


# --------------------------------------------------------------------------- registry


def load_registry(registry_dir: Path = REGISTRY_DIR) -> dict[str, dict]:
    out = {}
    for p in sorted(Path(registry_dir).glob("*.toml")):
        spec = tomllib.loads(p.read_text(encoding="utf-8"))
        spec["_path"] = str(p)
        out[spec["name"]] = spec
    return out


def get_spec(name: str, registry_dir: Path = REGISTRY_DIR) -> dict:
    reg = load_registry(registry_dir)
    if name not in reg:
        raise DatasetError(f"unknown dataset {name!r}; known: {', '.join(sorted(reg))}")
    return reg[name]


def dataset_dir(name: str, root: Path = EXTERNAL_DIR) -> Path:
    return Path(root) / name


def status(name: str, root: Path = EXTERNAL_DIR) -> dict:
    d = dataset_dir(name, root)
    return {
        "dir": str(d),
        "fetched": (d / "raw" / "FETCHED.json").is_file(),
        "imported": (d / "manifest.csv").is_file(),
    }


def license_notice(spec: dict) -> str:
    lines = [
        f"Dataset: {spec.get('title', spec['name'])}",
        f"Licence: {spec.get('license', 'unknown')}  {spec.get('license_url', '')}".rstrip(),
        f"Cite:    {spec.get('citation', 'n/a')}",
    ]
    if spec.get("owner_check"):
        lines.append(f"Check:   {spec['owner_check']}")
    return "\n".join(lines)


def require_license(spec: dict, accepted: bool) -> None:
    if not accepted:
        raise DatasetError(
            license_notice(spec) + "\n\nRe-run with --accept-license to confirm you will follow these terms."
        )


# --------------------------------------------------------------------------- download helpers


def sha256_path(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def http_download(url: str, dest: Path, *, timeout: int = 120) -> Path:
    """Stream ``url`` to ``dest`` (follows redirects; honours HTTPS_PROXY / SSL_CERT_FILE)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r, open(tmp, "wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        done, last = 0, -1
        while chunk := r.read(1 << 20):
            f.write(chunk)
            done += len(chunk)
            pct = int(done * 100 / total) if total else -1
            if pct != last and pct % 10 == 0:
                print(f"  {dest.name}: {done / 1e6:.0f} MB" + (f" ({pct}%)" if total else ""), flush=True)
                last = pct
    tmp.replace(dest)
    return dest


# --------------------------------------------------------------------------- fetch


def fetch(
    name: str,
    *,
    accept_license: bool,
    from_zip: str | Path | None = None,
    root: Path = EXTERNAL_DIR,
    registry_dir: Path = REGISTRY_DIR,
) -> Path:
    spec = get_spec(name, registry_dir)
    kind = spec["kind"]
    if kind in ("documented-only",):
        raise DatasetError(f"{name} is registered for documentation only.\n{spec.get('owner_check', '')}")
    if kind == "field":
        raise DatasetError(f"{name} is your own data; use `datasets import-field`.\n{spec.get('instructions')}")
    require_license(spec, accept_license)
    raw = dataset_dir(name, root) / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    if kind == "mendeley":
        return _fetch_mendeley(spec, raw, from_zip)
    if kind == "manual-zip":
        if not from_zip:
            raise DatasetError(spec.get("instructions", "pass --from-zip"))
        _extract(Path(from_zip), raw)
        _write_fetched(raw, spec, {"zip": Path(from_zip).name, "zip_sha256": sha256_path(Path(from_zip))})
        return raw
    raise DatasetError(f"unknown dataset kind {kind!r}")


def _extract(zip_path: Path, dest: Path) -> None:
    with zipfile.ZipFile(zip_path) as z:
        for m in z.infolist():
            target = (dest / m.filename).resolve()
            if not str(target).startswith(str(dest.resolve())):
                raise DatasetError(f"unsafe path in zip: {m.filename}")
        z.extractall(dest)


def _write_fetched(raw: Path, spec: dict, info: dict) -> None:
    info = {
        "dataset": spec["name"],
        "license": spec.get("license"),
        "license_accepted_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "citation": spec.get("citation"),
        **info,
    }
    (raw / "FETCHED.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")


def _fetch_mendeley(spec: dict, raw: Path, from_zip: str | Path | None) -> Path:
    dl = spec["download"]
    zpath = raw / f"{spec['name']}.zip"
    if from_zip:
        shutil.copy2(from_zip, zpath)
    elif not zpath.is_file():
        print(f"downloading {dl['zip_url']} …", flush=True)
        http_download(dl["zip_url"], zpath)
    zsha = sha256_path(zpath)
    warnings = []
    if dl.get("zip_sha256_observed") and zsha != dl["zip_sha256_observed"]:
        warnings.append(
            f"zip sha256 {zsha} differs from the hash observed on registration "
            f"({dl['zip_sha256_observed']}); Mendeley may have regenerated the archive. "
            "Content checks below still apply."
        )
    _extract(zpath, raw)
    base = raw / dl["root_folder"]
    sheet = base / dl["spreadsheet"]
    if not sheet.is_file():
        raise DatasetError(f"spreadsheet missing after extraction: {sheet}")
    ssha = sha256_path(sheet)
    if ssha != dl["spreadsheet_sha256"]:
        raise DatasetError(f"spreadsheet sha256 {ssha} != expected {dl['spreadsheet_sha256']}")
    images = sorted((base / dl["image_folder"]).glob("*.jpg"))
    if len(images) != dl["image_count"]:
        raise DatasetError(f"expected {dl['image_count']} images, found {len(images)}")
    _write_fetched(
        raw,
        spec,
        {
            "url": dl["zip_url"],
            "from_zip": Path(from_zip).name if from_zip else None,
            "zip_sha256": zsha,
            "zip_bytes": zpath.stat().st_size,
            "spreadsheet_sha256": ssha,
            "image_count": len(images),
            "warnings": warnings,
        },
    )
    for w in warnings:
        print(f"warning: {w}")
    zpath.unlink()  # extracted content is what we keep; the archive can be re-fetched
    return raw


# --------------------------------------------------------------------------- crops


def fruit_bbox_crop(path: Path, *, margin: float = 0.12, work: int = 200) -> dict | None:
    """Square crop around the single fruit on a plain, light studio background.

    Background colour = median of the border pixels; foreground = pixels far from it.
    Returns ``None`` (→ app default crop) when the image doesn't look like one object on a
    uniform background, so the importer never invents a bad crop.
    """
    from PIL import Image

    with Image.open(path) as im:
        im = im.convert("RGB")
        w, h = im.size
        small = np.asarray(im.resize((work, work)), dtype=np.float32)
    border = np.concatenate([small[0], small[-1], small[:, 0], small[:, -1]])
    bg = np.median(border, axis=0)
    dist = np.sqrt(((small - bg) ** 2).sum(axis=2))
    fg = dist > 40.0
    frac = fg.mean()
    if not 0.02 < frac < 0.7:
        return None
    # trim stray pixels: use the 0.5th/99.5th percentile of foreground coordinates
    ys, xs = np.nonzero(fg)
    y0, y1 = np.percentile(ys, [0.5, 99.5])
    x0, x1 = np.percentile(xs, [0.5, 99.5])
    sx, sy = w / work, h / work
    bw, bh = (x1 - x0 + 1) * sx, (y1 - y0 + 1) * sy
    side = int(round(min(max(bw, bh) * (1 + 2 * margin), w, h)))
    cx, cy = (x0 + x1 + 1) / 2 * sx, (y0 + y1 + 1) / 2 * sy
    x = int(round(min(max(cx - side / 2, 0), w - side)))
    y = int(round(min(max(cy - side / 2, 0), h - side)))
    return {"x": x, "y": y, "size": side}


# --------------------------------------------------------------------------- labels.toml writer


def write_labels_toml(path: Path, *, task: str, provided_map: dict | None, note: str) -> Path:
    base = load_label_config()
    lines = [f"# {line}" for line in note.splitlines()] + [f'task = "{task}"']
    if provided_map:
        lines += ['label_source = "provided"', "", "[provided_map]"]
        lines += [f'"{k}" = "{v}"' for k, v in provided_map.items()]
    else:
        lines += ['label_source = "days"']
    for s in base.stages:
        lines += [
            "",
            "[[stages]]",
            f'id = "{s.id}"',
            f'label = "{s.label}"',
            f'description = "{s.description}"',
        ]
        if s.min_days is not None:
            lines.append(f"min_days = {s.min_days}")
        if s.max_days is not None:
            lines.append(f"max_days = {s.max_days}")
        if s.min_exclusive:
            lines.append("min_exclusive = true")
        if s.max_inclusive:
            lines.append("max_inclusive = true")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    load_label_config(path)  # validate what we wrote
    return path


def _write_manifest_rows(path: Path, rows: list[dict]) -> Path:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in COLUMNS})
    return path


# --------------------------------------------------------------------------- Hass importer


@dataclass
class ImportReport:
    manifest: Path
    rows: int
    fruits: int
    skipped: list[str]
    notes: list[str]


def import_dataset(
    name: str,
    *,
    root: Path = EXTERNAL_DIR,
    registry_dir: Path = REGISTRY_DIR,
    crops: str = "bbox",
    from_zip: str | Path | None = None,
    accept_license: bool = False,
) -> ImportReport:
    spec = get_spec(name, registry_dir)
    ddir = dataset_dir(name, root)
    if spec["kind"] == "manual-zip" and from_zip:
        fetch(name, accept_license=accept_license, from_zip=from_zip, root=root, registry_dir=registry_dir)
    if not (ddir / "raw" / "FETCHED.json").is_file():
        raise DatasetError(f"{name} is not fetched yet: ripecheck-ml datasets fetch {name} --accept-license")
    if spec["kind"] == "mendeley" and name == "hass-mendeley":
        return import_hass(spec, ddir, crops=crops)
    if spec["kind"] == "manual-zip":
        return import_folder_classes(spec, ddir)
    raise DatasetError(f"no importer for {name}")


def _hass_iso(ts: str) -> str:
    # spreadsheet timestamps are local wall-clock 'YYYY-MM-DD HH:MM:SS'
    return datetime.strptime(ts.strip(), "%Y-%m-%d %H:%M:%S").isoformat()


def import_hass(spec: dict, ddir: Path, *, crops: str = "bbox") -> ImportReport:
    from .xlsx import read_table

    dl, lab, cap = spec["download"], spec["labels"], spec["capture"]
    base = ddir / "raw" / dl["root_folder"]
    img_dir = base / dl["image_folder"]
    table = read_table(base / dl["spreadsheet"])
    need = {
        "File Name",
        "Time Stamp",
        "Storage Group",
        "Sample",
        "Day of Experiment",
        "Ripening Index Classification",
    }
    if not table or not need <= set(table[0]):
        raise DatasetError(f"unexpected spreadsheet columns: {sorted(table[0]) if table else []}")

    skipped, rows = [], []
    for r in table:
        if not (img_dir / f"{r['File Name']}.jpg").is_file():
            skipped.append(r["File Name"])
            continue
        rows.append(r)
    ready_min = int(lab.get("ready_stage_min", 3))
    ready_day: dict[str, int] = {}
    for r in rows:
        if int(r["Ripening Index Classification"]) >= ready_min:
            s = r["Sample"]
            ready_day[s] = min(ready_day.get(s, 10**6), int(r["Day of Experiment"]))

    out_rows, n_default_crop = [], 0
    for i, r in enumerate(rows):
        fname = f"{r['File Name']}.jpg"
        crop = fruit_bbox_crop(img_dir / fname) if crops == "bbox" else None
        if crops == "bbox" and crop is None:
            n_default_crop += 1
        day = int(r["Day of Experiment"])
        rd = ready_day.get(r["Sample"])
        out_rows.append(
            {
                "sample_id": r["File Name"],
                "image_path": (Path("raw") / dl["root_folder"] / dl["image_folder"] / fname).as_posix(),
                "fruit_id": f"hass-{int(r['Sample']):03d}",
                "session_id": r["Storage Group"],
                "captured_at": _hass_iso(r["Time Stamp"]),
                "device": cap["device"],
                "lighting": cap["lighting"],
                "cultivar": cap["cultivar"],
                "crop_x": crop["x"] if crop else "",
                "crop_y": crop["y"] if crop else "",
                "crop_size": crop["size"] if crop else "",
                "days_to_ready": "" if rd is None else rd - day,
                "source": spec["source_tag"],
                "license": spec["license"],
                "provided_stage": r["Ripening Index Classification"],
            }
        )
        if (i + 1) % 2000 == 0:
            print(f"  {i + 1}/{len(rows)} rows", flush=True)

    write_labels_toml(
        ddir / "labels.toml",
        task="ripeness-stage-v1/hass-ri5",
        provided_map=lab["provided_map"],
        note=(
            "Generated by `ripecheck-ml datasets import hass-mendeley` from ml/datasets/hass-mendeley.toml.\n"
            "Labels come from the dataset's visual/tactile 5-stage Ripening Index (provided_map)."
        ),
    )
    manifest = _write_manifest_rows(ddir / "manifest.csv", out_rows)
    fruits = len({r["fruit_id"] for r in out_rows})
    notes = [
        f"{len(skipped)} spreadsheet rows have no image file and were skipped",
        f"{n_default_crop} images fell back to the default centre crop (no clean bounding box)",
        f"{sum(1 for r in out_rows if r['days_to_ready'] == '')} rows belong to fruits that never reached "
        f"stage >= {ready_min} (days_to_ready left empty)",
    ]
    _write_hass_card(ddir, spec, out_rows, skipped, notes)
    return ImportReport(manifest, len(out_rows), fruits, skipped, notes)


def _write_hass_card(ddir: Path, spec: dict, rows: list[dict], skipped: list[str], notes: list[str]) -> None:
    from collections import Counter

    by_stage = Counter(r["provided_stage"] for r in rows)
    by_group = Counter(r["session_id"] for r in rows)
    fruits_by_group = defaultdict(set)
    for r in rows:
        fruits_by_group[r["session_id"]].add(r["fruit_id"])
    fetched = json.loads((ddir / "raw" / "FETCHED.json").read_text(encoding="utf-8"))
    groups = ", ".join(f"{g}: {by_group[g]} photos / {len(fruits_by_group[g])} fruits" for g in sorted(by_group))
    gt = "**Visual/tactile Ripening Index assigned by the dataset authors.** No firmness instrument or cut test."
    card = f"""# Data card: {spec["title"]}

synthetic: false

| Field | Value |
| --- | --- |
| Source | {spec["landing"]} (DOI {spec["doi"]}) |
| Licence | {spec["license"]} — {spec["license_url"]} |
| Citation | {spec["citation"]} |
| Attribution (use in models/apps) | {spec["attribution"]} |
| Fetched | {fetched.get("license_accepted_at")} · zip sha256 `{fetched.get("zip_sha256")}` |
| Cultivar | Hass only |
| Capture | {spec["capture"]["device"]}; {spec["capture"]["lighting"]}; matte white background; 800×800 JPEG |
| Views | two photos per fruit per day (sides a/b) |
| Storage groups (session_id) | {groups} |
| Rows imported | {len(rows)} photos, {len({r["fruit_id"] for r in rows})} fruits |
| Provided stage counts | {", ".join(f"{k}: {by_stage[k]}" for k in sorted(by_stage))} |
| Label mapping (owner decision) | {spec["labels"]["provided_map"]} |
| Ground truth | {gt} |
| days_to_ready | informational: ready day = first day at stage ≥ {spec["labels"].get("ready_stage_min", 3)} |
| Crops | automatic square box around the fruit (border-median background subtraction, 12% margin) |

## Known limits

- Studio domain: uniform light background, controlled 5500 K light, one DSLR. Phone photos in a
  store look different; results on this dataset are **not** evidence about phone use.
- Labels are categorical and human-assigned (labeller count/agreement not published).
- `session_id` is the storage group (T10 = 10 °C, T20 = 20 °C, Tam = ambient). Holding one out
  tests a different ripening regime, not a different camera.
- {"; ".join(notes)}.

## Owner check

{spec.get("owner_check", "")}

Skipped rows (no image file): {", ".join(skipped) if skipped else "none"}
"""
    (ddir / "DATASET_CARD.md").write_text(card, encoding="utf-8")


# --------------------------------------------------------------------------- folder-of-classes importer


def import_folder_classes(spec: dict, ddir: Path) -> ImportReport:
    """Classification export laid out as ``.../<class>/<image>``; every image → test split."""
    raw = ddir / "raw"
    pmap = spec["labels"]["provided_map"]
    rows, skipped = [], []
    for p in sorted(raw.rglob("*")):
        if p.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
            continue
        cls = p.parent.name
        if cls not in pmap:
            skipped.append(p.relative_to(raw).as_posix())
            continue
        rel = p.relative_to(ddir).as_posix()
        digest = hashlib.sha256(p.read_bytes()).hexdigest()[:12]
        rows.append(
            {
                "sample_id": f"{spec['name']}-{digest}",
                "image_path": rel,
                "fruit_id": f"rf-{digest}",
                "session_id": spec["name"],
                "captured_at": "2000-01-01T00:00:00",
                "device": "unknown",
                "source": spec["name"],
                "license": spec["license"],
                "provided_stage": cls,
                "split": "test",
            }
        )
    # identical files would share a sample_id; keep the first only
    seen, uniq = set(), []
    for r in rows:
        if r["sample_id"] not in seen:
            seen.add(r["sample_id"])
            uniq.append(r)
    write_labels_toml(
        ddir / "labels.toml",
        task=f"ripeness-stage-v1/{spec['name']}",
        provided_map=pmap,
        note=f"Generated for {spec['name']} (external test only).",
    )
    manifest = _write_manifest_rows(ddir / "manifest.csv", uniq)
    (ddir / "DATASET_CARD.md").write_text(
        f"# Data card: {spec['title']}\n\nsynthetic: false\n\n- Licence: {spec['license']}\n"
        f"- Citation: {spec['citation']}\n- Role: external test only\n- Caveat: {spec.get('owner_check', '')}\n"
        f"- Mapping: {pmap}\n- Captured_at is unknown (placeholder 2000-01-01).\n"
        f"- Exact duplicate files removed: {len(rows) - len(uniq)}\n",
        encoding="utf-8",
    )
    return ImportReport(manifest, len(uniq), len(uniq), skipped, [f"{len(rows) - len(uniq)} exact duplicates removed"])


# --------------------------------------------------------------------------- field (phone) importer

FIELD_REQUIRED = (
    "sample_id",
    "source",
    "status",
    "top_class",
    "probabilities",
    "model_id",
    "model_version",
    "fruit_id",
    "captured_at",
    "device",
    "notes",
    "image_file",
    "image_width",
    "image_height",
    "crop",
    "app_mode",
    "image_source",
)


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "unknown"


def _parse_tz(tz: str) -> timezone:
    m = re.fullmatch(r"([+-])(\d{2}):?(\d{2})", tz.strip())
    if not m:
        raise DatasetError(f"--tz must look like +01:00 or -0500, got {tz!r}")
    sign = 1 if m.group(1) == "+" else -1
    return timezone(sign * timedelta(hours=int(m.group(2)), minutes=int(m.group(3))))


def load_field_log(path: str | Path) -> list[dict]:
    recs = []
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        rec = json.loads(line)
        missing = [k for k in FIELD_REQUIRED if k not in rec]
        if missing:
            raise DatasetError(f"{path}:{n}: field-log record missing {missing}")
        if rec["status"] not in RESULT_STATUSES:
            raise DatasetError(f"{path}:{n}: unknown status {rec['status']!r}")
        recs.append(rec)
    return recs


def import_field(
    logs: list[str | Path],
    images: str | Path,
    ground_truth: str | Path,
    out: str | Path,
    *,
    tz: str = "+00:00",
    license: str = "owner — not for redistribution",
    split: str = "test",
) -> ImportReport:
    """Field log(s) + saved photos + measured ground truth → a phone-domain manifest.

    Ground-truth CSV: ``fruit_id`` plus either ``ready_date`` (YYYY-MM-DD, the day the fruit
    reached ready by firmness/cut check) or ``days_to_ready``; recommended ``ready_end_date``
    (last day still good to eat; or per-sample ``days_past_window``) so "ready" spans the
    whole measured eating window instead of the ±1-day fallback; optional ``sample_id`` (per
    capture override), ``firmness_n``, ``cut_check``, ``cultivar``.
    """
    from PIL import Image

    images, out = Path(images), Path(out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    zone = _parse_tz(tz)
    gt_fruit: dict[str, dict] = {}
    gt_sample: dict[str, dict] = {}
    with open(ground_truth, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            row = {k: (v or "").strip() for k, v in row.items()}
            if row.get("sample_id"):
                gt_sample[row["sample_id"]] = row
            elif row.get("fruit_id"):
                gt_fruit[row["fruit_id"]] = row

    recs = [r for p in logs for r in load_field_log(p)]
    rows, preds, skipped, notes = [], [], [], []
    seen: set[str] = set()
    for r in recs:
        sid = r["sample_id"]
        if sid in seen:
            skipped.append(f"{sid}: duplicate sample_id")
            continue
        seen.add(sid)
        gt = gt_sample.get(sid) or gt_fruit.get(r["fruit_id"])
        if not gt:
            skipped.append(f"{sid}: no ground truth for fruit {r['fruit_id']!r}")
            continue
        src = images / r["image_file"]
        if not src.is_file():
            skipped.append(f"{sid}: photo {r['image_file']} not found")
            continue
        captured = datetime.fromisoformat(r["captured_at"].replace("Z", "+00:00"))
        if gt.get("days_to_ready"):
            days = float(gt["days_to_ready"])
        elif gt.get("ready_date"):
            local = captured.astimezone(zone).date()
            days = float((date.fromisoformat(gt["ready_date"]) - local).days)
        else:
            skipped.append(f"{sid}: ground truth has neither ready_date nor days_to_ready")
            continue
        past: float | str = ""
        if gt.get("days_past_window"):
            past = float(gt["days_past_window"])
        elif gt.get("ready_end_date"):
            local = captured.astimezone(zone).date()
            past = float((local - date.fromisoformat(gt["ready_end_date"])).days)
        with Image.open(src) as im:
            w, h = im.size
        if (w, h) != (int(r["image_width"]), int(r["image_height"])):
            skipped.append(f"{sid}: photo is {w}x{h}, log says {r['image_width']}x{r['image_height']}")
            continue
        c = r["crop"] or {}
        crop_ok = c and c["x"] >= 0 and c["y"] >= 0 and c["size"] > 0 and c["x"] + c["size"] <= w
        crop_ok = crop_ok and c["y"] + c["size"] <= h
        dst = out / "images" / r["image_file"]
        shutil.copy2(src, dst)
        rows.append(
            {
                "sample_id": sid,
                "image_path": f"images/{r['image_file']}",
                "fruit_id": r["fruit_id"],
                "session_id": f"{captured.astimezone(zone).date().isoformat()}-{_slug(r['device'])}",
                "captured_at": r["captured_at"],
                "device": r["device"],
                "lighting": "",
                "cultivar": gt.get("cultivar", ""),
                "crop_x": c["x"] if crop_ok else "",
                "crop_y": c["y"] if crop_ok else "",
                "crop_size": c["size"] if crop_ok else "",
                "days_to_ready": days,
                "days_past_window": past,
                "firmness_n": gt.get("firmness_n", ""),
                "cut_check": gt.get("cut_check", ""),
                "source": "field-phone",
                "license": license,
                "split": split,
            }
        )
        if r["app_mode"] == "simulation":
            continue  # synthetic fixture outputs are not predictions of anything
        preds.append(
            {k: r[k] for k in ("sample_id", "status", "top_class", "probabilities", "model_id", "model_version")}
            | {"source": "field"}
        )
    if not rows:
        raise DatasetError("no field records could be imported:\n" + "\n".join(skipped[:20]))
    write_labels_toml(
        out / "labels.toml",
        task="ripeness-stage-v1",
        provided_map=None,
        note="Field (phone) captures: labels derived from measured days_to_ready (docs/DATA_PROTOCOL.md).",
    )
    manifest = _write_manifest_rows(out / "manifest.csv", rows)
    models = sorted({f"{p['model_id']}@{p['model_version']}" for p in preds if p["model_id"]})
    if preds:
        with (out / "predictions.field.jsonl").open("w", encoding="utf-8") as f:
            for p in preds:
                f.write(json.dumps(p) + "\n")
        if len(models) > 1:
            notes.append(f"field predictions come from several models {models}; filter before evaluating")
    (out / "DATASET_CARD.md").write_text(
        f"# Data card: field captures ({out.name})\n\nsynthetic: false\n\n"
        f"- Photos: {len(rows)} from {len({r['fruit_id'] for r in rows})} fruits, "
        f"{len({r['session_id'] for r in rows})} sessions\n- Devices: {sorted({r['device'] for r in rows})}\n"
        f"- Ground truth: {Path(ground_truth).name} (ready_date/days_to_ready per docs/DATA_PROTOCOL.md)\n"
        f"- Timezone used for capture dates: {tz}\n- Licence: {license}\n- Role: phone-domain test set\n"
        f"- In-app predictions recorded for: {models or 'none'}\n- Skipped: {len(skipped)}\n",
        encoding="utf-8",
    )
    return ImportReport(manifest, len(rows), len({r["fruit_id"] for r in rows}), skipped, notes)


def summarise(report: ImportReport) -> str:
    lines = [f"wrote {report.manifest} ({report.rows} rows, {report.fruits} fruits)"]
    lines += [f"note: {n}" for n in report.notes]
    if report.skipped:
        lines.append(f"skipped {len(report.skipped)}: " + "; ".join(report.skipped[:5]))
    return "\n".join(lines)
