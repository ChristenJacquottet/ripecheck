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
    d.add_argument("--tz", default="+00:00", help="your UTC offset for capture dates, e.g. -05:00")
    d.add_argument("--license", default="owner — not for redistribution")
    d.add_argument("--split", default="test")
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
    return p


def main(argv: list[str] | None = None) -> int:
    from .contract import ContractError
    from .datasets import DatasetError
    from .manifest import ManifestError

    args = build_parser().parse_args(argv)
    try:
        return int(args.fn(args) or 0)
    except (ContractError, ManifestError, DatasetError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
