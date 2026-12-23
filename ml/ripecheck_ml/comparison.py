"""Freeze a development-selected baseline, then count/resume one final test look."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import joblib
import numpy as np

from . import baselines, foreground
from .contract import load_model_dir
from .evaluate import evaluate, load_predictions, run
from .grouped import development_samples, fit_color, save, sha
from .manifest import Manifest, load_manifest
from .paths import CONFIG_DIR, ML_ROOT
from .run import ledger_append, ledger_entries, test_key, test_looks


def freeze(manifest_path, development_dir, model_dir, reference_run):
    out = Path(development_dir).resolve()
    if (out / "freeze.json").exists():
        raise ValueError("already frozen; do not overwrite a registered experiment")
    m = load_manifest(manifest_path, check_files=False)
    development = json.loads((out / "development.json").read_text(encoding="utf-8"))
    selection = json.loads((out / "selection.json").read_text(encoding="utf-8"))
    if development["manifest_sha256"] != m.sha256() or not baselines.valid_selection(
        selection, selection["selected"], m.sha256()
    ):
        raise ValueError("development/selection/manifest mismatch")
    if test_looks(ML_ROOT / "runs", test_key(m.path, "test")) != 1:
        raise ValueError("this experiment specifically reserves look 2 after the original look 1")
    meta, graph = load_model_dir(model_dir)
    if [c["id"] for c in meta["classes"]] != m.labels.ids:
        raise ValueError("CNN and manifest class order differ")
    reference_run = Path(reference_run).resolve()
    reference = json.loads((reference_run / "eval/report.json").read_text(encoding="utf-8"))
    if reference["model"]["sha256"] != meta["file"]["sha256"]:
        raise ValueError("browser evidence is for a different CNN")
    if f"sha256:{m.sha256()} split=test" not in reference["test_set"]:
        raise ValueError("browser evidence is for a different manifest/split")
    selected = json.loads((reference_run / "stages/select.json").read_text(encoding="utf-8"))["selected"]["name"]
    reference_sha = json.loads((reference_run / "search" / selected / "run.json").read_text(encoding="utf-8"))[
        "git_sha"
    ]
    browser = load_predictions(reference_run / "predictions.browser.jsonl")
    if set(browser) != {s.sample_id for s in m.by_split("test")}:
        raise ValueError("browser evidence has missing or extra test samples")
    trees = {}
    for folder in ("web", "contracts"):
        previous = subprocess.check_output(
            ["git", "rev-parse", f"{reference_sha}:{folder}"], text=True, encoding="utf-8"
        ).strip()
        current = subprocess.check_output(["git", "rev-parse", f"HEAD:{folder}"], text=True, encoding="utf-8").strip()
        if previous != current:
            raise ValueError("browser implementation changed; fresh browser evaluation is required")
        trees[folder] = current
    pool, ids = development_samples(m), m.labels.ids
    y = np.array([ids.index(s.label) for s in pool])
    chosen = selection["selected"]
    # Both methods are frozen for predeclared secondary test/storage diagnostics.
    # The gate's comparator stays selected solely by development CV.
    x = baselines.features(m, pool, out / "color.trainval.npz")
    tr = np.array([i for i, s in enumerate(pool) if s.split == "train"])
    va = np.array([i for i, s in enumerate(pool) if s.split == "val"])
    _, color_info = fit_color(x, y, tr, va, len(ids))
    mu, sd = x.mean(0), x.std(0) + 1e-6
    w, b = baselines.fit_logreg((x - mu) / sd, y, len(ids), color_info["l2"])
    color_artifact = out / "frozen-color.npz"
    np.savez(color_artifact, mu=mu, sd=sd, w=w, b=b)
    x, names = foreground.features(m, pool, out / "foreground.trainval.npz")
    foreground_artifact = out / "frozen-foreground.joblib"
    joblib.dump(foreground.fit_hgb(x, y), foreground_artifact)
    artifacts = {
        "baseline-color": {"path": str(color_artifact), "sha256": sha(color_artifact), "fit": color_info},
        "baseline-foreground-hgb": {
            "path": str(foreground_artifact),
            "sha256": sha(foreground_artifact),
            "fit": {"params": foreground.HGB_PARAMS, "features": names},
        },
    }
    artifact = artifacts[chosen]
    gate_path = CONFIG_DIR / "release_gate.toml"
    frozen = {
        "manifest": str(m.path.resolve()),
        "manifest_sha256": m.sha256(),
        "model_dir": str(Path(model_dir).resolve()),
        "model_sha256": sha(graph),
        "metadata_sha256": sha(Path(model_dir) / "model.json"),
        "selection": selection,
        "selection_sha256": sha(out / "selection.json"),
        "development_sha256": sha(out / "development.json"),
        "baseline_fit": artifact["fit"],
        "baseline_artifact": artifact["path"],
        "baseline_artifact_sha256": artifact["sha256"],
        "baseline_artifacts": artifacts,
        "baseline_fit_samples": len(pool),
        "baseline_fit_fruits": len({s.fruit_id for s in pool}),
        "baseline_fit_scope": (
            "all original train+val; CNN stays at its original train-only fit (conservative baseline advantage)"
        ),
        "browser_predictions": str(reference_run / "predictions.browser.jsonl"),
        "browser_predictions_sha256": sha(reference_run / "predictions.browser.jsonl"),
        "reference_report_sha256": sha(reference_run / "eval/report.json"),
        "browser_source_trees": trees,
        "gate_sha256": sha(gate_path),
        "source_git_sha": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, encoding="utf-8").strip(),
        "implementation_sha256": {p.name: sha(p) for p in Path(__file__).parent.glob("*.py")},
        "test_plan": (
            "one comparison batch, look 2 of 3; frozen original CNN vs development-selected "
            "strongest baseline; both frozen simple baselines and storage strata as secondary diagnostics; no tuning"
        ),
    }
    save(out / "freeze.json", frozen)
    return frozen


def reserve_test_look(out, key, runs_root):
    """Count before prediction; recover a crash between ledger and local marker writes."""
    out, runs_root = Path(out), Path(runs_root)
    marker = out / "test-look.json"
    entry = {
        "kind": "test_look",
        "plan": "strong-baseline-v1",
        "test_key": key,
        "look": 2,
        "override": False,
        "freeze_sha256": sha(out / "freeze.json"),
    }
    count = test_looks(runs_root, key)
    if not marker.exists():
        if count == 1:
            ledger_append(runs_root, entry)
        elif count == 2:
            matches = [
                r
                for r in ledger_entries(runs_root)
                if r.get("test_key") == key
                and r.get("kind") == "test_look"
                and r.get("freeze_sha256") == entry["freeze_sha256"]
            ]
            if len(matches) != 1:
                raise ValueError("unexpected test look; no matching frozen reservation")
        else:
            raise ValueError("exactly one prior test look required; no override permitted")
        save(marker, entry)
    else:
        if json.loads(marker.read_text(encoding="utf-8")) != entry or count != 2:
            raise ValueError("resume does not match reserved test look")
    return entry


def compare_frozen(development_dir):
    from .predict import predict

    out = Path(development_dir).resolve()
    frozen = json.loads((out / "freeze.json").read_text(encoding="utf-8"))
    m = load_manifest(frozen["manifest"], check_files=False)
    _, graph = load_model_dir(frozen["model_dir"])
    checks = {
        Path(frozen["manifest"]): frozen["manifest_sha256"],
        graph: frozen["model_sha256"],
        Path(frozen["model_dir"]) / "model.json": frozen["metadata_sha256"],
        out / "selection.json": frozen["selection_sha256"],
        out / "development.json": frozen["development_sha256"],
        Path(frozen["baseline_artifact"]): frozen["baseline_artifact_sha256"],
        Path(frozen["browser_predictions"]): frozen["browser_predictions_sha256"],
        CONFIG_DIR / "release_gate.toml": frozen["gate_sha256"],
        **{Path(__file__).parent / name: digest for name, digest in frozen["implementation_sha256"].items()},
        **{Path(a["path"]): a["sha256"] for a in frozen["baseline_artifacts"].values()},
    }
    if any(sha(path) != expected for path, expected in checks.items()):
        raise ValueError("frozen comparison artifact changed")
    key = test_key(m.path, "test")
    reserve_test_look(out, key, ML_ROOT / "runs")
    stage = out / "test-predictions.json"
    if not stage.exists():
        samples = m.by_split("test")
        ids = m.labels.ids
        prediction_files = {}
        for name, artifact in frozen["baseline_artifacts"].items():
            if name == "baseline-color":
                x = baselines.features(m, samples, out / "color.test.npz")
                with np.load(artifact["path"], allow_pickle=False) as fit:
                    probs = baselines._softmax(((x - fit["mu"]) / fit["sd"]) @ fit["w"] + fit["b"])
            else:
                x, _ = foreground.features(m, samples, out / "foreground.test.npz")
                probs = foreground.probabilities(joblib.load(artifact["path"]), x, len(ids))
            path = out / f"predictions.{name}.jsonl"
            baselines._write(path, baselines._records(samples, probs, ids, name))
            prediction_files[name] = {"path": str(path), "sha256": sha(path)}
        baseline = prediction_files[frozen["selection"]["selected"]]
        python_path = predict(frozen["model_dir"], m.path, out / "predictions.python.jsonl", split="test")
        save(
            stage,
            {
                "baseline": baseline["path"],
                "baseline_sha256": baseline["sha256"],
                "baselines": prediction_files,
                "python": str(python_path),
                "python_sha256": sha(python_path),
            },
        )
    files = json.loads(stage.read_text(encoding="utf-8"))
    if sha(files["baseline"]) != files["baseline_sha256"] or sha(files["python"]) != files["python_sha256"]:
        raise ValueError("prediction artifacts changed")
    if any(sha(p["path"]) != p["sha256"] for p in files["baselines"].values()):
        raise ValueError("secondary baseline predictions changed")
    report = run(
        m.path,
        frozen["browser_predictions"],
        out / "eval",
        split="test",
        compare_path=files["python"],
        model_dir=frozen["model_dir"],
        baseline_path=files["baseline"],
        baseline_selection_path=out / "selection.json",
    )
    baseline_reports = {
        name: run(m.path, p["path"], out / f"eval-{name}", split="test") for name, p in files["baselines"].items()
    }
    browser_preds = load_predictions(frozen["browser_predictions"])
    base_preds = {name: load_predictions(p["path"]) for name, p in files["baselines"].items()}
    strata = {}
    for group in ("T10", "T20", "Tam"):
        subset = Manifest(
            m.root, m.path, [s for s in m.samples if s.split != "test" or s.session_id == group], m.labels
        )
        strata[group] = {
            "cnn": evaluate(subset, browser_preds)["metrics"],
            **{name: evaluate(subset, p)["metrics"] for name, p in base_preds.items()},
        }
    result = {
        "look": 2,
        "total_test_looks": test_looks(ML_ROOT / "runs", key),
        "freeze_sha256": sha(out / "freeze.json"),
        "cnn": report,
        "baseline": baseline_reports[frozen["selection"]["selected"]],
        "baselines": baseline_reports,
        "storage_test_strata": strata,
        "browser_note": (
            "Reused look-1 browser records: identical CNN/metadata, manifest and web/contracts trees; "
            "parity checked against fresh look-2 Python predictions. No new browser capture was run."
        ),
    }
    save(out / "test-results.json", result)
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("phase", choices=("freeze", "test"))
    p.add_argument("--out", required=True)
    p.add_argument("--manifest")
    p.add_argument("--model")
    p.add_argument("--reference-run")
    a = p.parse_args()
    result = freeze(a.manifest, a.out, a.model, a.reference_run) if a.phase == "freeze" else compare_frozen(a.out)
    print(
        json.dumps(
            {
                "phase": a.phase,
                "complete": True,
                "baseline": result.get("selection"),
                "gate": result.get("cnn", {}).get("gate"),
            }
        )
    )


if __name__ == "__main__":
    main()
