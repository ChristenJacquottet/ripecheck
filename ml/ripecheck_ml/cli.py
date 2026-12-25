"""``ripecheck-ml`` command line. Heavy imports (torch) happen inside each command."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def _cmd_golden(a):
    from . import golden

    print(f"wrote {golden.write(Path(a.out) if a.out else golden.GOLDEN_PATH)}")


def _cmd_fixture_model(a):
    from . import fixture_model
    from .paths import FIXTURE_MODEL_DIR

    print(f"wrote {fixture_model.write(Path(a.out) if a.out else FIXTURE_MODEL_DIR)}")


def _cmd_synth(a):
    from .synthetic import generate

    path = generate(a.out, fruits=a.fruits, shots=a.shots, width=a.width, height=a.height, seed=a.seed)
    print(f"wrote {path} (SYNTHETIC — not avocados, not evidence)")


def _cmd_validate(a):
    from .manifest import leakage_problems, load_manifest, split_report

    m = load_manifest(a.manifest)
    print(f"{len(m.samples)} samples OK")
    if any(s.split for s in m.samples):
        leaks = leakage_problems(m, check_sessions=a.check_sessions)
        print(json.dumps(split_report(m), indent=2))
        if leaks:
            print("LEAKAGE:\n" + "\n".join(leaks), file=sys.stderr)
            return 1
    return 0


def _cmd_split(a):
    from .manifest import assign_splits, leakage_problems, load_manifest, split_report, write_manifest

    m = load_manifest(a.manifest)
    assign_splits(m, tuple(a.ratios), a.seed, holdout_sessions=a.holdout_session, overwrite=a.overwrite)
    leaks = leakage_problems(m)
    if leaks:
        print("\n".join(leaks), file=sys.stderr)
        return 1
    out = Path(a.out) if a.out else Path(a.manifest).with_name("manifest.split.csv")
    if out.parent.resolve() != Path(a.manifest).parent.resolve():
        print("output must live next to the input manifest (image paths are relative)", file=sys.stderr)
        return 1
    write_manifest(m, out)
    print(json.dumps(split_report(m), indent=2))
    print(f"wrote {out}")
    return 0


def _cmd_train(a):
    from .train import TrainConfig, train

    cfg = TrainConfig(
        manifest=a.manifest,
        out_dir=a.out,
        backbone=a.backbone,
        epochs=a.epochs,
        batch_size=a.batch_size,
        lr=a.lr,
        input_size=a.input_size,
        pretrained=a.pretrained,
        device=a.device,
        seed=a.seed,
        patience=a.patience,
        workers=a.workers if a.workers == "auto" else int(a.workers),
        max_samples=a.max_samples,
        augment=not a.no_augment,
        cache_dir=a.cache_dir,
        resume=a.resume,
        balanced_sampler=a.balanced_sampler,
    )
    print(f"run dir: {train(cfg)}")


def _cmd_datasets(a):
    from . import datasets as ds

    if a.action == "list":
        for name, spec in ds.load_registry().items():
            st = ds.status(name)
            flag = "imported" if st["imported"] else "fetched" if st["fetched"] else "-"
            print(f"{name:<32} {spec.get('role', ''):<14} {spec.get('license', ''):<12} {flag}")
        return 0
    if a.action == "fetch":
        print(ds.license_notice(ds.get_spec(a.name)))
        print(f"fetched to {ds.fetch(a.name, accept_license=a.accept_license, from_zip=a.from_zip)}")
        return 0
    if a.action == "import":
        rep = ds.import_dataset(a.name, crops=a.crops, from_zip=a.from_zip, accept_license=a.accept_license)
        print(ds.summarise(rep))
        return 0
    if a.action == "import-field":
        rep = ds.import_field(a.log, a.images, a.ground_truth, a.out, tz=a.tz, license=a.license, split=a.split)
        print(ds.summarise(rep))
        return 0
    if a.action == "pull-field":
        from .field_sync import pull_field

        rep = pull_field(
            out=a.out,
            bundle=a.bundle,
            from_supabase=a.from_supabase,
            ground_truth=a.ground_truth,
            bucket=a.bucket,
            tz=a.tz,
            license=a.license,
            freeze_file=a.freeze_file,
            include_holdout=bool(a.include_holdout or a.freeze_holdout),
            freeze_holdout=bool(a.freeze_holdout),
            default_split_role=a.default_split_role,
        )
        print(ds.summarise(rep))
        return 0
    return 2


def _cmd_doctor(a):
    from .doctor import report, run_checks

    text, ok = report(run_checks(want_gpu=a.gpu))
    print(text)
    return 0 if ok else 1


def _cmd_baselines(a):
    from .baselines import run_baselines

    print(json.dumps(run_baselines(a.manifest, a.out, eval_manifest_path=a.eval_manifest), indent=2))


def _cmd_run(a):
    from .run import RunError, run_plan

    try:
        path = run_plan(
            a.plan,
            restart=a.restart,
            until=a.until,
            redo=a.redo,
            allow_unapproved=a.allow_unapproved,
            accept_license=a.accept_license,
            reuse_test=a.i_understand_test_reuse,
            **({"web_dir": Path(a.web_dir).resolve()} if a.web_dir else {}),
        )
    except RunError as e:
        print(f"run stopped: {e}", file=sys.stderr)
        return 3
    if path.is_file():
        print(path.read_text(encoding="utf-8"))
    return 0


def _cmd_calibrate(a):
    from .calibrate import calibrate_run

    print(json.dumps(calibrate_run(a.run), indent=2))


def _cmd_export(a):
    from .export import export_run

    out = export_run(a.run, a.out, kind=a.kind, model_id=a.model_id, version=a.version, min_confidence=a.min_confidence)
    print(f"exported {out}")


def _cmd_export_coreml(a):
    from .export_coreml import export_coreml

    out = export_coreml(
        a.run,
        a.out,
        kind=a.kind,
        model_id=a.model_id,
        version=a.version,
        min_confidence=a.min_confidence,
        precision=a.precision,
        deployment_target=a.deployment_target,
        parity_samples=a.parity_samples,
        onnx_dir=a.onnx_dir,
        manifest_path=a.manifest,
    )
    print(f"exported Core ML {out}")


def _cmd_predict(a):
    from .predict import predict

    print(f"wrote {predict(a.model, a.manifest, a.out, split=a.split or None)}")


def _cmd_evaluate(a):
    from .evaluate import run

    report = run(
        a.manifest,
        a.predictions,
        a.out,
        split=a.split,
        compare_path=a.compare,
        model_dir=a.model,
        baseline_path=a.baseline,
        baseline_selection_path=a.baseline_selection,
        gate_path=a.gate,
    )
    if report["banner"]:
        print(report["banner"])
    print(report["summary"])
    print(f"wrote {Path(a.out) / 'report.md'}")
    return 0 if report["gate"]["pass"] or not a.strict else 2


def _cmd_release(a):
    from .export import release

    print(f"released to {release(a.model, a.report, a.out, version=a.version)}")


def _cmd_detector(a):
    if a.detector_action == "golden":
        from .detector import DETECTOR_GOLDEN_PATH, write_detector_golden

        print(f"wrote {write_detector_golden(Path(a.out) if a.out else DETECTOR_GOLDEN_PATH)}")
        return 0
    if a.detector_action == "synth-data":
        from .detector_data import generate_synthetic_detector_dataset

        path = generate_synthetic_detector_dataset(
            a.out,
            positives=a.positives,
            negatives=a.negatives,
            width=a.width,
            height=a.height,
            seed=a.seed,
        )
        print(f"wrote {path} (SYNTHETIC — not real avocados, not detection evidence)")
        return 0
    if a.detector_action == "import-openimages":
        from .detector_data import import_openimages

        path = import_openimages(
            annotations_csv=a.annotations,
            images_dir=a.images,
            out_manifest=a.out,
            positive_mid=a.positive_mid,
            class_descriptions_csv=a.class_descriptions,
            image_labels_csv=a.image_labels,
            split=a.split,
            max_negatives=a.max_negatives,
            allow_non_avocado_mid=a.allow_non_avocado_mid,
        )
        print(f"wrote {path}")
        return 0
    if a.detector_action == "import-negatives":
        from .detector_data import import_negative_dir

        path = import_negative_dir(
            images_dir=a.images,
            out_manifest=a.out,
            category=a.category,
            domain=a.domain,
            split=a.split,
        )
        print(f"wrote {path}")
        return 0
    if a.detector_action == "import-yolo":
        from .detector_data import import_yolo

        path = import_yolo(
            images_dir=a.images,
            labels_dir=a.labels,
            out_manifest=a.out,
            avocado_class_id=a.avocado_class_id,
            domain=a.domain,
            split=a.split,
            include_empty_as_negative=not a.no_empty_negatives,
            metadata_csv=a.metadata_csv,
        )
        print(f"wrote {path}")
        return 0
    if a.detector_action == "merge":
        from .detector_data import (
            assign_detector_splits,
            load_detector_manifest,
            merge_detector_manifests,
            write_detector_manifest,
        )

        path = merge_detector_manifests(a.manifest, a.out)
        if a.assign_splits:
            m = load_detector_manifest(path)
            split_samples = assign_detector_splits(
                m.samples, ratios=tuple(a.ratios), seed=a.seed, overwrite=a.overwrite
            )
            write_detector_manifest(split_samples, path)
        print(f"wrote {path}")
        return 0
    if a.detector_action == "train":
        from .detector_train import DetectorTrainConfig, train_detector

        cfg = DetectorTrainConfig(
            manifest=a.manifest,
            out_dir=a.out,
            backbone=a.backbone,
            input_size=a.input_size,
            epochs=a.epochs,
            batch_size=a.batch_size,
            lr=a.lr,
            pretrained=a.pretrained,
            device=a.device,
            seed=a.seed,
            patience=a.patience,
            workers=a.workers,
            max_samples=a.max_samples,
            augment=not a.no_augment,
        )
        print(f"detector run dir: {train_detector(cfg)}")
        return 0
    if a.detector_action == "export":
        from .detector_train import export_detector_onnx

        out = export_detector_onnx(
            a.run,
            a.out,
            kind=a.kind,
            model_id=a.model_id,
            model_version=a.version,
            confidence_threshold=a.confidence_threshold,
            nms_iou_threshold=a.nms_iou_threshold,
            crop_padding_fraction=a.crop_padding_fraction,
            parity_samples=a.parity_samples,
            manifest_path=a.manifest,
        )
        print(f"exported detector ONNX {out}")
        return 0
    if a.detector_action == "export-coreml":
        from .detector_train import export_detector_coreml

        out = export_detector_coreml(
            a.run,
            a.out,
            kind=a.kind,
            model_id=a.model_id,
            model_version=a.version,
            precision=a.precision,
            deployment_target=a.deployment_target,
            parity_samples=a.parity_samples,
            onnx_dir=a.onnx_dir,
            manifest_path=a.manifest,
        )
        print(f"exported detector Core ML {out}")
        return 0
    if a.detector_action == "evaluate":
        from .detector_gate import evaluate_detector

        rep = evaluate_detector(
            a.model,
            a.manifest,
            a.out,
            split=a.split,
            gate_path=a.gate,
            parity_path=a.parity,
        )
        if rep["banner"]:
            print(rep["banner"])
        print(rep["summary"])
        print(f"wrote {Path(a.out) / 'detector_report.md'}")
        return 0 if rep["gate"]["pass"] or not a.strict else 2
    if a.detector_action == "release":
        from .detector_gate import release_detector

        out = release_detector(a.model, a.report, a.out, model_version=a.version)
        print(f"released detector to {out}")
        return 0
    return 2


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="ripecheck-ml", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("golden", help="write contracts/golden/preprocess-v1.json")
    s.add_argument("--out")
    s.set_defaults(fn=_cmd_golden)

    s = sub.add_parser("fixture-model", help="write the synthetic fixture model to web/public/models/fixture")
    s.add_argument("--out")
    s.set_defaults(fn=_cmd_fixture_model)

    s = sub.add_parser("synth-data", help="generate a SYNTHETIC smoke dataset")
    s.add_argument("--out", required=True)
    s.add_argument("--fruits", type=int, default=48)
    s.add_argument("--shots", type=int, default=4)
    s.add_argument("--width", type=int, default=320)
    s.add_argument("--height", type=int, default=240)
    s.add_argument("--seed", type=int, default=7)
    s.set_defaults(fn=_cmd_synth)

    s = sub.add_parser("validate", help="validate a manifest (and its splits, if present)")
    s.add_argument("manifest")
    s.add_argument("--check-sessions", action="store_true", help="also fail if a session spans splits")
    s.set_defaults(fn=_cmd_validate)

    s = sub.add_parser("split", help="assign deterministic fruit-level splits")
    s.add_argument("manifest")
    s.add_argument("--out")
    s.add_argument("--ratios", type=float, nargs=3, default=[0.7, 0.15, 0.15])
    s.add_argument("--seed", default="ripecheck-v1")
    s.add_argument("--holdout-session", action="append", help="session(s) whose fruits go to test")
    s.add_argument("--overwrite", action="store_true")
    s.set_defaults(fn=_cmd_split)

    s = sub.add_parser("train", help="fine-tune an ImageNet backbone (single run; see `run` for plans)")
    s.add_argument("--manifest", required=True)
    s.add_argument("--out", required=True)
    s.add_argument(
        "--backbone",
        default="mobilenet_v3_small",
        choices=["mobilenet_v3_small", "mobilenet_v3_large", "efficientnet_b0"],
    )
    s.add_argument("--cache-dir", help="pre-resized image cache (speeds up epochs ≥2)")
    s.add_argument("--resume", action="store_true", help="continue from <out>/last.pt")
    s.add_argument("--balanced-sampler", action="store_true")
    s.add_argument("--epochs", type=int, default=30)
    s.add_argument("--batch-size", type=int, default=32)
    s.add_argument("--lr", type=float, default=1e-3)
    s.add_argument("--input-size", type=int, default=224)
    s.add_argument(
        "--pretrained",
        action="store_true",
        help="opt-in: download torchvision ImageNet weights (network access required)",
    )
    s.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    s.add_argument("--seed", type=int, default=1234)
    s.add_argument("--patience", type=int, default=8)
    s.add_argument("--workers", default="0", help="integer or 'auto'")
    s.add_argument("--max-samples", type=int)
    s.add_argument("--no-augment", action="store_true")
    s.set_defaults(fn=_cmd_train)

    s = sub.add_parser("calibrate", help="fit temperature scaling on validation logits")
    s.add_argument("--run", required=True)
    s.set_defaults(fn=_cmd_calibrate)

    s = sub.add_parser("export", help="export a run to an ONNX model dir (kind smoke|candidate)")
    s.add_argument("--run", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--kind", required=True, choices=["smoke", "candidate"])
    s.add_argument("--model-id", default="ripecheck-stage")
    s.add_argument("--version", default="0.1.0")
    s.add_argument("--min-confidence", type=float, default=0.6)
    s.set_defaults(fn=_cmd_export)

    s = sub.add_parser(
        "export-coreml",
        help="export a run to RipeCheck.mlpackage + coreml.json alongside strict v1 model.json",
    )
    s.add_argument("--run", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--kind", required=True, choices=["smoke", "candidate"])
    s.add_argument("--model-id", default="ripecheck-stage")
    s.add_argument("--version", default="0.1.0")
    s.add_argument("--min-confidence", type=float, default=0.6)
    s.add_argument("--precision", default="float32", choices=["float32"])
    s.add_argument("--deployment-target", default="iOS16")
    s.add_argument("--parity-samples", type=int, default=16)
    s.add_argument("--onnx-dir", help="existing exported ONNX model dir to bind and cross-check parity")
    s.add_argument("--manifest", help="optional manifest override if the dataset moved")
    s.set_defaults(fn=_cmd_export_coreml)

    s = sub.add_parser("predict", help="offline predictions (onnxruntime) → JSONL records")
    s.add_argument("--model", required=True, help="model dir with model.json + model.onnx")
    s.add_argument("--manifest", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--split", default="test", help="'' for all samples")
    s.set_defaults(fn=_cmd_predict)

    s = sub.add_parser("evaluate", help="metrics + release gate report")
    s.add_argument("--manifest", required=True)
    s.add_argument("--predictions", required=True, help="primary predictions (browser recommended)")
    s.add_argument("--compare", help="second predictions file for parity (e.g. python)")
    s.add_argument("--model", help="model dir, to bind the report to the model sha256")
    s.add_argument("--split", default="test")
    s.add_argument("--out", required=True)
    s.add_argument("--baseline", help="baseline directory with selection.json, or explicit prediction JSONL")
    s.add_argument("--baseline-selection", help="frozen train+val selection.json for the strongest simple baseline")
    s.add_argument("--gate", help="alternative release_gate.toml")
    s.add_argument("--strict", action="store_true", help="exit 2 when the gate fails")
    s.set_defaults(fn=_cmd_evaluate)

    s = sub.add_parser("datasets", help="list / fetch / import datasets; import phone field captures")
    dsub = s.add_subparsers(dest="action", required=True)
    d = dsub.add_parser("list")
    d.set_defaults(fn=_cmd_datasets)
    d = dsub.add_parser("fetch", help="download (licence-gated) into ml/data/external/<name>/raw")
    d.add_argument("name")
    d.add_argument("--accept-license", action="store_true")
    d.add_argument("--from-zip", help="use an archive you downloaded manually")
    d.set_defaults(fn=_cmd_datasets)
    d = dsub.add_parser("import", help="write manifest.csv + labels.toml + DATASET_CARD.md")
    d.add_argument("name")
    d.add_argument("--crops", choices=["bbox", "default"], default="bbox")
    d.add_argument("--from-zip", help="manual-zip datasets: export archive")
    d.add_argument("--accept-license", action="store_true")
    d.set_defaults(fn=_cmd_datasets)
    d = dsub.add_parser("import-field", help="phone field log + photos + ground truth → test manifest")
    d.add_argument("--log", required=True, action="append", help="ripecheck-field-log-*.jsonl (repeatable)")
    d.add_argument("--images", required=True, help="folder with the saved photos")
    d.add_argument("--ground-truth", required=True, help="CSV: fruit_id, ready_date|days_to_ready, ...")
    d.add_argument("--out", required=True, help="e.g. data/field/phone-v1")
    d.add_argument("--tz", default="+00:00", help="your UTC offset for capture dates, e.g. --tz=-05:00")
    d.add_argument("--license", default="owner — not for redistribution")
    d.add_argument("--split", default="test")
    d.set_defaults(fn=_cmd_datasets)
    d = dsub.add_parser(
        "pull-field",
        help="sync local field bundle or owner Supabase collector → split-frozen manifest (train/val by default)",
    )
    src_group = d.add_mutually_exclusive_group(required=True)
    src_group.add_argument("--bundle", help="local exported field bundle directory (JSONL + photos)")
    src_group.add_argument(
        "--from-supabase",
        action="store_true",
        help="pull via HTTPS SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY/SUPABASE_ANON_KEY + SUPABASE_OWNER_JWT",
    )
    d.add_argument("--ground-truth", help="optional ground-truth CSV for local bundles without embedded labels")
    d.add_argument("--bucket", default="field-captures", help="private Supabase Storage bucket name")
    d.add_argument("--out", default="data/field/field-collector", help="output dataset dir under ml/data/field/")
    d.add_argument("--tz", default="+00:00", help="fallback UTC offset when utc_offset_min is absent, e.g. --tz=-05:00")
    d.add_argument("--license", default="owner — not for redistribution")
    d.add_argument("--freeze-file", help="path to split_freeze.json ledger (default: <out>/split_freeze.json)")
    d.add_argument(
        "--include-holdout",
        action="store_true",
        help="explicitly opt in to export already-frozen phone_test_holdout fruits (frozen_at set) as split='test'",
    )
    d.add_argument(
        "--freeze-holdout",
        action="store_true",
        help="snapshot and record an immutable pin for phone_test_holdout fruits in split_freeze.json (exports test)",
    )
    d.add_argument(
        "--default-split-role",
        default="unassigned",
        choices=["unassigned", "train", "val", "phone_test_holdout"],
        help="default split_role when local bundle records omit split_role",
    )
    d.set_defaults(fn=_cmd_datasets)

    s = sub.add_parser("doctor", help="check this machine (python, torch/CUDA, node, chromium, data, approvals)")
    s.add_argument("--gpu", action="store_true", help="treat a missing CUDA/MPS device as a failure")
    s.set_defaults(fn=_cmd_doctor)

    s = sub.add_parser("baselines", help="majority + colour histogram + foreground HGB; development-only selection")
    s.add_argument("--manifest", required=True, help="split manifest (train/val used for fitting)")
    s.add_argument("--eval-manifest", help="evaluate on another manifest's test split (field set)")
    s.add_argument("--out", required=True)
    s.set_defaults(fn=_cmd_baselines)

    s = sub.add_parser("run", help="run a training plan end to end (resumable)")
    s.add_argument("--plan", required=True, help="e.g. configs/plans/hass-v1.toml")
    s.add_argument("--restart", action="store_true", help="forget finished stages (keeps trained runs)")
    s.add_argument("--until", help="stop after this stage")
    s.add_argument("--redo", action="append", help="re-run a stage and later ones (predict only if named)")
    s.add_argument("--allow-unapproved", action="store_true", help="sanity runs only; labelled UNAPPROVED")
    s.add_argument("--accept-license", action="store_true", help="accept dataset licence for this run")
    s.add_argument("--i-understand-test-reuse", action="store_true")
    s.add_argument("--web-dir", help="web app checkout used for browser evaluation (default: ../web)")
    s.set_defaults(fn=_cmd_run)

    s = sub.add_parser("release", help="promote a candidate whose gate report passed")
    s.add_argument("--model", required=True)
    s.add_argument("--report", required=True, help="report.json from evaluate")
    s.add_argument("--out", required=True, help="e.g. web/public/models/active")
    s.add_argument("--version")
    s.set_defaults(fn=_cmd_release)

    s = sub.add_parser(
        "detector", help="Stage-1 single-class avocado detector pipeline (golden/data/train/export/gate)"
    )
    detsub = s.add_subparsers(dest="detector_action", required=True)

    d = detsub.add_parser("golden", help="write contracts/golden/detector-geometry-v1.json")
    d.add_argument("--out")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("synth-data", help="generate a SYNTHETIC detector dataset for pipeline smoke tests")
    d.add_argument("--out", required=True)
    d.add_argument("--positives", type=int, default=24)
    d.add_argument("--negatives", type=int, default=12)
    d.add_argument("--width", type=int, default=240)
    d.add_argument("--height", type=int, default=180)
    d.add_argument("--seed", type=int, default=7)
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser(
        "import-openimages",
        help="import Open Images v7 avocado boxes (/m/01645p) + hard-negative backgrounds",
    )
    d.add_argument("--annotations", required=True, help="Open Images v7 bbox CSV")
    d.add_argument("--images", required=True, help="directory containing Open Images image files")
    d.add_argument("--out", required=True, help="output detector_manifest.jsonl path")
    d.add_argument("--positive-mid", default="/m/01645p", help="Open Images MID for Avocado (default: /m/01645p)")
    d.add_argument("--class-descriptions", help="optional oidv7-class-descriptions*.csv for MID verification")
    d.add_argument("--image-labels", help="optional oidv7 image-level labels CSV for /m/02xwb fallback boxes")
    d.add_argument("--split", default="", choices=["", "train", "val", "test"])
    d.add_argument("--max-negatives", type=int)
    d.add_argument("--allow-non-avocado-mid", action="store_true")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("import-negatives", help="import a folder of non-avocado hard-negative photos")
    d.add_argument("--images", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--category", default="background")
    d.add_argument("--domain", default="phone")
    d.add_argument("--split", default="", choices=["", "train", "val", "test"])
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("import-yolo", help="import YOLO-format annotations (e.g. phone Field Collector photos)")
    d.add_argument("--images", required=True)
    d.add_argument("--labels", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--avocado-class-id", type=int, default=0)
    d.add_argument("--domain", default="phone")
    d.add_argument("--split", default="", choices=["", "train", "val", "test"])
    d.add_argument("--metadata-csv", help="optional CSV mapping image_file/sample_id -> fruit_id/group_id/split")
    d.add_argument("--no-empty-negatives", action="store_true")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("merge", help="merge detector manifests and optionally assign group-level splits")
    d.add_argument("--manifest", required=True, action="append", help="input detector_manifest.jsonl (repeatable)")
    d.add_argument("--out", required=True)
    d.add_argument("--assign-splits", action="store_true")
    d.add_argument("--ratios", type=float, nargs=3, default=[0.7, 0.15, 0.15])
    d.add_argument("--seed", default="ripecheck-detector-v1")
    d.add_argument("--overwrite", action="store_true")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("train", help="train TinyAvocadoDetector on a split detector manifest")
    d.add_argument("--manifest", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--backbone", default="mobilenet_v3_small", choices=["mobilenet_v3_small", "tiny_conv"])
    d.add_argument("--input-size", type=int, default=320)
    d.add_argument("--epochs", type=int, default=30)
    d.add_argument("--batch-size", type=int, default=16)
    d.add_argument("--lr", type=float, default=1e-3)
    d.add_argument("--pretrained", action="store_true")
    d.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    d.add_argument("--seed", type=int, default=1234)
    d.add_argument("--patience", type=int, default=8)
    d.add_argument("--workers", type=int, default=0)
    d.add_argument("--max-samples", type=int)
    d.add_argument("--no-augment", action="store_true")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("export", help="export detector run to detector.onnx (opset 17) + detector.json")
    d.add_argument("--run", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--kind", required=True, choices=["fixture", "candidate"])
    d.add_argument("--model-id", default="ripecheck-avocado-detector")
    d.add_argument("--version", default="0.1.0")
    d.add_argument("--confidence-threshold", type=float, default=0.45)
    d.add_argument("--nms-iou-threshold", type=float, default=0.45)
    d.add_argument("--crop-padding-fraction", type=float, default=0.12)
    d.add_argument("--parity-samples", type=int, default=8)
    d.add_argument("--manifest")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser(
        "export-coreml",
        help="export detector run to RipeCheckDetector.mlpackage (FLOAT32) bound in detector.json",
    )
    d.add_argument("--run", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--kind", required=True, choices=["fixture", "candidate"])
    d.add_argument("--model-id", default="ripecheck-avocado-detector")
    d.add_argument("--version", default="0.1.0")
    d.add_argument("--precision", default="float32", choices=["float32"])
    d.add_argument("--deployment-target", default="iOS16")
    d.add_argument("--parity-samples", type=int, default=8)
    d.add_argument("--onnx-dir")
    d.add_argument("--manifest")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("evaluate", help="evaluate detector ONNX model against the release gate")
    d.add_argument("--model", required=True, help="dir containing detector.json + detector.onnx")
    d.add_argument("--manifest", required=True)
    d.add_argument("--out", required=True)
    d.add_argument("--split", default="test")
    d.add_argument("--gate", help="optional alternative detector_release_gate.toml")
    d.add_argument("--parity", help="optional export_parity.json path")
    d.add_argument("--strict", action="store_true", help="exit 2 when the gate fails")
    d.set_defaults(fn=_cmd_detector)

    d = detsub.add_parser("release", help="promote a candidate detector whose real-data gate report passed")
    d.add_argument("--model", required=True)
    d.add_argument("--report", required=True, help="detector_report.json from detector evaluate")
    d.add_argument("--out", required=True)
    d.add_argument("--version")
    d.set_defaults(fn=_cmd_detector)
    return p


def main(argv: list[str] | None = None) -> int:
    from .contract import ContractError
    from .datasets import DatasetError
    from .detector import DetectorError
    from .export_coreml import CoreMLExportError
    from .manifest import ManifestError

    args = build_parser().parse_args(argv)
    try:
        return int(args.fn(args) or 0)
    except (ContractError, ManifestError, DatasetError, CoreMLExportError, DetectorError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
