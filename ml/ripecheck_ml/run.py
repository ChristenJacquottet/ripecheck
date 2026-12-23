"""``ripecheck-ml run --plan <plan.toml>``: the whole training/evaluation loop, resumable.

Stage graph (each stage writes ``runs/<plan>/stages/<stage>.json``; re-running skips done
stages, so a crash or reboot resumes where it stopped)::

    doctor → approvals → data → baselines → search → select → calibrate → export
           → predict (TEST LOOK, guarded) → browser → evaluate → summary

Rules enforced here, not just documented:

* Model selection uses validation macro-F1 only. The test split is predicted once, for
  the selected candidate, after everything else is frozen.
* Every test prediction is a "look" recorded in ``runs/ledger.jsonl`` keyed by the test
  manifest's sha256. More than ``budget.max_test_looks`` looks at the same test set is
  refused unless ``--i-understand-test-reuse`` is passed (and that is recorded).
* Nothing here writes ``web/public/models/active`` — releasing stays a separate,
  human-approved ``ripecheck-ml release``.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import time
import tomllib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from .paths import ML_ROOT, REPO_ROOT

WIN = sys.platform == "win32"
STAGES = (
    "doctor",
    "approvals",
    "data",
    "baselines",
    "search",
    "select",
    "calibrate",
    "export",
    "predict",
    "browser",
    "evaluate",
    "summary",
)


class RunError(RuntimeError):
    pass


@dataclass
class Plan:
    name: str
    description: str
    require_approvals: bool
    data: dict
    budget: dict
    defaults: dict
    search: list[dict]
    export: dict
    evaluate: dict
    path: Path
    raw: dict = field(default_factory=dict)


def load_plan(path: str | Path) -> Plan:
    path = Path(path)
    d = tomllib.loads(path.read_text(encoding="utf-8"))
    if not d.get("search"):
        raise RunError("plan needs at least one [[search]] entry")
    names = [s["name"] for s in d["search"]]
    if len(set(names)) != len(names):
        raise RunError("search entry names must be unique")
    return Plan(
        name=d["name"],
        description=d.get("description", ""),
        require_approvals=bool(d.get("require_approvals", True)),
        data=d["data"],
        budget={"max_configs": 6, "max_hours": 12.0, "max_test_looks": 3, **d.get("budget", {})},
        defaults=d.get("defaults", {}),
        search=d["search"],
        export={
            "model_id": "ripecheck-stage",
            "version": "0.1.0",
            "min_confidence": 0.6,
            **d.get("export", {}),
        },
        evaluate={"browser": "auto", **d.get("evaluate", {})},
        path=path,
        raw=d,
    )


# --------------------------------------------------------------------------- ledger


def ledger_path(runs_root: Path) -> Path:
    return runs_root / "ledger.jsonl"


def ledger_entries(runs_root: Path) -> list[dict]:
    p = ledger_path(runs_root)
    if not p.is_file():
        return []
    return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


def ledger_append(runs_root: Path, entry: dict) -> None:
    runs_root.mkdir(parents=True, exist_ok=True)
    entry = {"ts": datetime.now(UTC).isoformat(timespec="seconds"), **entry}
    with ledger_path(runs_root).open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")


def test_key(manifest: Path, split: str) -> str:
    return hashlib.sha256(manifest.read_bytes()).hexdigest() + f":{split}"


def test_looks(runs_root: Path, key: str) -> int:
    return sum(1 for e in ledger_entries(runs_root) if e.get("kind") == "test_look" and e.get("test_key") == key)


# --------------------------------------------------------------------------- paths


def rel(p: str | Path) -> str:
    """Store paths relative to ml/ when possible, so a run dir moved between machines
    (e.g. a Kaggle notebook → your PC) still resolves."""
    p = Path(p).resolve()
    try:
        return p.relative_to(ML_ROOT.resolve()).as_posix()
    except ValueError:
        return str(p)


def absp(p: str | Path) -> Path:
    p = Path(p)
    return p if p.is_absolute() else (ML_ROOT / p).resolve()


# --------------------------------------------------------------------------- runner


class Runner:
    def __init__(
        self,
        plan: Plan,
        *,
        runs_root: Path = ML_ROOT / "runs",
        datasets_root: Path | None = None,
        allow_unapproved: bool = False,
        accept_license: bool = False,
        reuse_test: bool = False,
        approvals_path: Path | None = None,
        web_dir: Path = REPO_ROOT / "web",
        log=print,
    ):
        from .datasets import EXTERNAL_DIR

        self.plan = plan
        self.runs_root = Path(runs_root)
        self.dir = self.runs_root / plan.name
        self.datasets_root = Path(datasets_root) if datasets_root else EXTERNAL_DIR
        self.allow_unapproved = allow_unapproved
        self.accept_license = accept_license
        self.reuse_test = reuse_test
        self.approvals_path = approvals_path
        self.web_dir = web_dir
        self.log = log

    # stamps ------------------------------------------------------------------
    def stamp(self, stage: str) -> Path:
        return self.dir / "stages" / f"{stage}.json"

    def done(self, stage: str) -> dict | None:
        p = self.stamp(stage)
        return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else None

    def mark(self, stage: str, info: dict) -> dict:
        p = self.stamp(stage)
        p.parent.mkdir(parents=True, exist_ok=True)
        info = {"stage": stage, "finished": datetime.now(UTC).isoformat(timespec="seconds"), **info}
        p.write_text(json.dumps(info, indent=2, default=str) + "\n", encoding="utf-8")
        return info

    def run(self, until: str | None = None) -> Path:
        self.dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(self.plan.path, self.dir / "plan.toml")
        for stage in STAGES:
            if self.done(stage):
                self.log(f"[skip] {stage} (done)")
            else:
                self.log(f"[run ] {stage}")
                t0 = time.time()
                info = getattr(self, f"stage_{stage}")() or {}
                info["seconds"] = round(time.time() - t0, 1)
                self.mark(stage, info)
            if stage == until:
                break
        return self.dir / "SUMMARY.md"

    # stages ------------------------------------------------------------------
    def stage_doctor(self) -> dict:
        from .doctor import report, run_checks

        text, ok = report(run_checks(want_gpu=False))
        self.log(text)
        try:
            import torch  # noqa: F401
        except ImportError as e:
            raise RunError("torch is not installed: cd ml && uv sync --extra cu132 (or cpu)") from e
        return {"ok": ok, "report": text}

    def stage_approvals(self) -> dict:
        from .doctor import load_approvals

        a = load_approvals(self.approvals_path)
        keys = ("hass_license_accepted", "ready_stage_mapping_approved", "gate_thresholds_approved")
        missing = [k for k in keys if not a.get(k)]
        if missing and self.plan.require_approvals and not self.allow_unapproved:
            raise RunError(
                "owner approvals missing in ml/configs/owner-approvals.toml: "
                + ", ".join(missing)
                + ". Ask the owner; do not flip these yourself."
            )
        hours = float(a.get("max_gpu_hours_per_run", 12))
        if float(self.plan.budget["max_hours"]) > hours:
            self.plan.budget["max_hours"] = hours
        return {"approvals": a, "unapproved": missing, "max_hours": self.plan.budget["max_hours"]}

    def _license_ok(self) -> bool:
        info = self.done("approvals") or {}
        return bool(info.get("approvals", {}).get("hass_license_accepted")) or self.accept_license

    def stage_data(self) -> dict:
        from .datasets import dataset_dir, fetch, import_dataset, status
        from .manifest import (
            assign_splits,
            leakage_problems,
            load_manifest,
            split_report,
            write_manifest,
        )

        name = self.plan.data["dataset"]
        st = status(name, self.datasets_root)
        if not st["fetched"]:
            if not self._license_ok():
                raise RunError(
                    f"{name} is not downloaded and its licence is not accepted. The owner accepts it by setting "
                    "hass_license_accepted = true in ml/configs/owner-approvals.toml (or run with --accept-license)."
                )
            fetch(name, accept_license=True, root=self.datasets_root)
        if not status(name, self.datasets_root)["imported"]:
            self.log(import_dataset(name, root=self.datasets_root).manifest)
        ddir = dataset_dir(name, self.datasets_root)
        m = load_manifest(ddir / "manifest.csv")
        if self.plan.data.get("max_fruits"):
            keep = sorted({s.fruit_id for s in m.samples}, key=lambda f: hashlib.sha256(f.encode()).hexdigest())
            keep = set(keep[: int(self.plan.data["max_fruits"])])
            m.samples = [s for s in m.samples if s.fruit_id in keep]
        for s in m.samples:
            s.split = None
        assign_splits(
            m,
            tuple(self.plan.data.get("split_ratios", (0.7, 0.15, 0.15))),
            self.plan.data.get("split_seed", "ripecheck-v1"),
            holdout_sessions=self.plan.data.get("holdout_sessions") or None,
            overwrite=True,
        )
        leaks = leakage_problems(m)
        if leaks:
            raise RunError("split leakage: " + "; ".join(leaks[:5]))
        out = ddir / f"manifest.{self.plan.name}.csv"
        write_manifest(m, out)
        info = {"manifest": rel(out), "split_report": split_report(m)}
        field_dir = self.plan.data.get("field_test_dir")
        if field_dir:
            fm = (ML_ROOT / field_dir / "manifest.csv").resolve()
            if not fm.is_file():
                raise RunError(
                    f"field test set missing: {fm}. Collect phone photos (docs/DATA_PROTOCOL.md) and run "
                    "`ripecheck-ml datasets import-field`."
                )
            info["test_manifest"] = rel(fm)
            info["test_split_report"] = split_report(load_manifest(fm))
        else:
            info["test_manifest"] = rel(out)
        return info

    def _manifests(self) -> tuple[Path, Path]:
        d = self.done("data")
        return absp(d["manifest"]), absp(d["test_manifest"])

    def stage_baselines(self) -> dict:
        from .baselines import run_baselines

        train_m, test_m = self._manifests()
        out = self.dir / "baselines"
        summary = run_baselines(train_m, out, eval_manifest_path=None if test_m == train_m else test_m)
        return {
            "summary": summary,
            "color": rel(out / "baseline-color.test.jsonl"),
            "strongest": rel(out / f"{summary['selection']['selected']}.test.jsonl"),
            "selection": rel(out / "selection.json"),
            "majority": rel(out / "baseline-majority.test.jsonl"),
        }

    def _cache_dir(self) -> Path:
        return self.runs_root / "_cache" / self.plan.data["dataset"]

    def stage_search(self) -> dict:
        from .train import TrainConfig, train

        train_m, _ = self._manifests()
        results, spent = [], 0.0
        budget_h = float(self.plan.budget["max_hours"])
        for i, entry in enumerate(self.plan.search):
            name = entry["name"]
            if i >= int(self.plan.budget["max_configs"]):
                self.log(f"budget: max_configs reached, skipping {name}")
                break
            out = self.dir / "search" / name
            metrics_p = out / "metrics.json"
            if not metrics_p.is_file():
                if spent / 3600 >= budget_h:
                    self.log(f"budget: {budget_h} h spent, skipping {name}")
                    break
                opts = {**self.plan.defaults, **{k: v for k, v in entry.items() if k != "name"}}
                remaining_min = max(1.0, (budget_h * 3600 - spent) / 60)
                opts["max_minutes"] = min(float(opts.get("max_minutes") or remaining_min), remaining_min)
                cfg = TrainConfig.from_dict(
                    {
                        "manifest": str(train_m),
                        "out_dir": str(out),
                        "cache_dir": str(self._cache_dir()),
                        "resume": True,
                        **opts,
                    }
                )
                train(cfg)
            m = json.loads(metrics_p.read_text(encoding="utf-8"))
            spent += float(m.get("train_seconds", 0))
            results.append(
                {
                    "name": name,
                    "dir": rel(out),
                    "val_macro_f1": m["best_val_macro_f1"],
                    "best_epoch": m["best_epoch"],
                    "stop_reason": m.get("stop_reason"),
                    "train_seconds": m.get("train_seconds"),
                }
            )
            ledger_append(
                self.runs_root,
                {
                    "kind": "search",
                    "plan": self.plan.name,
                    **{k: results[-1][k] for k in ("name", "val_macro_f1")},
                },
            )
        if not results:
            raise RunError("no search configuration finished")
        return {"results": results, "train_hours": round(spent / 3600, 3)}

    def stage_select(self) -> dict:
        res = self.done("search")["results"]
        size_rank = {"mobilenet_v3_small": 0, "mobilenet_v3_large": 1, "efficientnet_b0": 2}

        def key(r):
            cfg = json.loads((absp(r["dir"]) / "config.json").read_text(encoding="utf-8"))
            return (-(r["val_macro_f1"] or 0), size_rank.get(cfg["backbone"], 9))

        best = sorted(res, key=key)[0]
        return {"selected": best, "rule": "highest validation macro-F1; ties → smaller backbone"}

    def _best_dir(self) -> Path:
        return absp(self.done("select")["selected"]["dir"])

    def stage_calibrate(self) -> dict:
        from .calibrate import calibrate_run

        return calibrate_run(self._best_dir())

    def stage_export(self) -> dict:
        from .export import export_run
        from .manifest import is_synthetic, load_manifest

        train_m, _ = self._manifests()
        kind = "smoke" if is_synthetic(load_manifest(train_m, check_files=False)) else "candidate"
        out = export_run(
            self._best_dir(),
            self.dir / "model",
            kind=kind,
            model_id=self.plan.export["model_id"],
            version=self.plan.export["version"],
            min_confidence=float(self.plan.export["min_confidence"]),
        )
        return {"model_dir": rel(out), "kind": kind}

    def stage_predict(self) -> dict:
        from .predict import predict

        _, test_m = self._manifests()
        key = test_key(test_m, "test")
        looks = test_looks(self.runs_root, key)
        limit = int(self.plan.budget["max_test_looks"])
        if looks >= limit and not self.reuse_test:
            raise RunError(
                f"this test set has already been evaluated {looks} times (limit {limit}). Further looks turn the "
                "test set into a tuning set. Collect new test data, or re-run with --i-understand-test-reuse "
                "(recorded in the ledger and the report)."
            )
        model_dir = absp(self.done("export")["model_dir"])
        out = predict(model_dir, test_m, self.dir / "predictions.python.jsonl", split="test")
        ledger_append(
            self.runs_root,
            {
                "kind": "test_look",
                "plan": self.plan.name,
                "test_key": key,
                "look": looks + 1,
                "override": looks >= limit,
            },
        )
        return {"predictions": rel(out), "test_key": key, "look": looks + 1}

    def stage_browser(self) -> dict:
        mode = self.plan.evaluate.get("browser", "auto")
        if mode == "skip":
            return {"skipped": "plan says skip"}
        _, test_m = self._manifests()
        model_dir = absp(self.done("export")["model_dir"])
        out = (self.dir / "predictions.browser.jsonl").resolve()
        problem = self._browser_problem()
        if problem:
            if mode == "required":
                raise RunError(f"browser evaluation required but unavailable: {problem}")
            self.log(f"warning: skipping browser evaluation ({problem}); parity will be 'not measured'")
            return {"skipped": problem}
        npm = ["npm", "--prefix", str(self.web_dir)]
        if not (self.web_dir / "dist" / "index.html").is_file():
            subprocess.run([*npm, "run", "build"], check=True, shell=WIN)
        cmd = [
            *npm,
            "run",
            "eval:browser",
            "--",
            "--model",
            str(model_dir),
            "--manifest",
            str(test_m.resolve()),
            "--split",
            "test",
            "--out",
            str(out),
            "--dist",
            str((self.web_dir / "dist").resolve()),
        ]
        p = subprocess.run(cmd, shell=WIN, check=False)
        if p.returncode != 0:
            if mode == "required":
                raise RunError(f"browser evaluation failed (exit {p.returncode})")
            return {"skipped": f"eval:browser exited {p.returncode}"}
        return {"predictions": rel(out)}

    def _browser_problem(self) -> str | None:
        if not shutil.which("npm"):
            return "npm not on PATH"
        if not (self.web_dir / "node_modules").is_dir():
            return f"{self.web_dir / 'node_modules'} missing (cd web && npm ci)"
        from .doctor import _has_chromium

        if not _has_chromium():
            return "Playwright Chromium not installed (cd web && npx playwright install chromium)"
        return None

    def stage_evaluate(self) -> dict:
        from .evaluate import run as evaluate

        _, test_m = self._manifests()
        py = absp(self.done("predict")["predictions"])
        br = self.done("browser").get("predictions")
        br = absp(br) if br else None
        report = evaluate(
            test_m,
            br or py,
            self.dir / "eval",
            split="test",
            compare_path=py if br else None,
            model_dir=self.done("export")["model_dir"],
            baseline_path=self.done("baselines").get("strongest", self.done("baselines")["color"]),
            baseline_selection_path=self.done("baselines").get("selection"),
        )
        maj = evaluate(test_m, self.done("baselines")["majority"], self.dir / "eval-baseline-majority", split="test")[
            "metrics"
        ]["macro_recall_strict"]
        col = report.get("significance") or {}
        entry = {
            "kind": "result",
            "plan": self.plan.name,
            "test_key": self.done("predict")["test_key"],
            "model_sha256": report["model"]["sha256"],
            "summary": report["summary"],
            "gate_pass": report["gate"]["pass"],
            "macro_recall_strict": report["metrics"]["macro_recall_strict"],
            "macro_recall_strict_ci95": report["metrics"]["macro_recall_strict_ci95"],
            "baseline_majority_macro_recall": maj,
            "baseline_selected": col.get("baseline"),
            "baseline_selected_macro_recall": col.get("baseline_macro_recall_strict"),
            "delta_vs_baseline": col.get("delta"),
            "delta_vs_baseline_ci95": col.get("ci95"),
            "p_one_sided": col.get("p_one_sided"),
            "browser": bool(br),
        }
        ledger_append(self.runs_root, entry)
        return {"report": rel(self.dir / "eval" / "report.md"), **entry}

    def stage_summary(self) -> dict:
        ev, sel, search = self.done("evaluate"), self.done("select"), self.done("search")
        appr = self.done("approvals")
        lines = []
        if appr.get("unapproved"):
            lines += [
                f"> **UNAPPROVED SETTINGS ({', '.join(appr['unapproved'])}) — sanity run only, not a result "
                "the owner has signed off.**",
                "",
            ]
        lines += [
            f"# Run summary: {self.plan.name}",
            "",
            self.plan.description,
            "",
            f"- Selected: `{sel['selected']['name']}` (val macro-F1 {_f(sel['selected']['val_macro_f1'])}); "
            f"rule: {sel['rule']}",
            f"- Training time: {search['train_hours']} h across {len(search['results'])} configs",
            f"- Test: {ev['summary']}",
            f"- Majority baseline strict macro recall: {_f(ev['baseline_majority_macro_recall'])}",
            f"- Strongest simple baseline: {ev['baseline_selected']}, "
            f"strict macro recall: {_f(ev['baseline_selected_macro_recall'])}",
            f"- Δ vs strongest baseline: {_f(ev['delta_vs_baseline'])} (CI95 {_ci(ev['delta_vs_baseline_ci95'])}, "
            f"one-sided p = {_f(ev['p_one_sided'])})",
            f"- Browser evaluation: {'yes' if ev['browser'] else 'NO (parity not measured)'}",
            f"- Gate: {'PASS' if ev['gate_pass'] else 'FAIL'} — full report: `eval/report.md`",
            f"- Candidate model: `{self.done('export')['model_dir']}` (kind {self.done('export')['kind']})",
            "",
            "## Search (validation only)",
            "",
            "| config | val macro-F1 | best epoch | stop | seconds |",
            "| --- | --- | --- | --- | --- |",
        ]
        for r in search["results"]:
            lines.append(
                f"| {r['name']} | {_f(r['val_macro_f1'])} | {r['best_epoch']} | {r['stop_reason']} | "
                f"{r['train_seconds']} |"
            )
        looks = test_looks(self.runs_root, self.done("predict")["test_key"])
        lines += [
            "",
            f"Test set looks so far: {looks} (limit {self.plan.budget['max_test_looks']}).",
            "",
            "Try the candidate on a phone: copy the model dir to `web/public/models/candidate/`, serve the web app "
            "over HTTPS on your LAN and open it with `?mode=evaluation` (steps: docs/TRAINING_PLAN.md, "
            "'Test the candidate on your phone').",
        ]
        path = self.dir / "SUMMARY.md"
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return {"summary": rel(path)}


def _f(v) -> str:
    return "n/a" if v is None or (isinstance(v, float) and v != v) else (f"{v:.3f}" if isinstance(v, float) else str(v))


def _ci(v) -> str:
    return f"{_f(v[0])} – {_f(v[1])}" if v else "n/a"


def run_plan(
    plan_path: str | Path,
    *,
    restart: bool = False,
    until: str | None = None,
    redo: list[str] | None = None,
    **kw,
) -> Path:
    """``redo``: re-run these stages and every later one — except ``predict`` (a test look),
    which is only re-run when named explicitly. E.g. ``redo=["browser"]`` after a notebook
    run that had no Chromium re-runs browser → evaluate → summary without a new test look."""
    plan = load_plan(plan_path)
    runner = Runner(plan, **kw)
    if restart and (runner.dir / "stages").is_dir():
        shutil.rmtree(runner.dir / "stages")
    if redo:
        unknown = sorted(set(redo) - set(STAGES))
        if unknown:
            raise RunError(f"unknown stages {unknown}; choose from {STAGES}")
        first = min(STAGES.index(r) for r in redo)
        for st in STAGES[first:]:
            if st == "predict" and "predict" not in redo:
                continue
            runner.stamp(st).unlink(missing_ok=True)
    return runner.run(until=until)
