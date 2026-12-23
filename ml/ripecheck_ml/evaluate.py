"""Evaluate prediction records against manifest ground truth and the release gate."""

from __future__ import annotations

import json
import math
import tomllib
from collections import Counter
from pathlib import Path

import numpy as np

from .contract import load_model_dir
from .manifest import Manifest, is_synthetic, load_manifest, split_report
from .metrics import confusion, ece, macro, ordinal_metrics, per_class
from .paths import CONFIG_DIR

RESULT_STATUSES = {"result", "evaluation-result", "simulated-result"}
SYNTHETIC_BANNER = "SYNTHETIC SMOKE — NOT EVIDENCE OF RIPENESS ACCURACY"


def load_predictions(path: str | Path) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        rec = json.loads(line)
        for key in ("sample_id", "status", "top_class", "probabilities"):
            if key not in rec:
                raise ValueError(f"{path}:{n}: missing {key!r}")
        if rec["sample_id"] in out:
            raise ValueError(f"{path}:{n}: duplicate sample_id {rec['sample_id']!r}")
        out[rec["sample_id"]] = rec
    return out


def _strict_metrics(
    true_idx: np.ndarray, pred_idx: np.ndarray, covered: np.ndarray, n_classes: int
) -> tuple[float, float]:
    """Accuracy and macro recall where uncertain/error/missing count as wrong."""
    ok = covered & (pred_idx == true_idx)
    acc = float(ok.mean()) if ok.size else float("nan")
    recalls = [ok[true_idx == c].mean() for c in range(n_classes) if (true_idx == c).any()]
    return acc, float(np.mean(recalls)) if recalls else float("nan")


def _bootstrap(fruits: np.ndarray, fn, n_boot: int = 1000, seed: int = 0) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    uniq = np.unique(fruits)
    groups = {f: np.flatnonzero(fruits == f) for f in uniq}
    vals = []
    for _ in range(n_boot):
        pick = rng.choice(uniq, size=len(uniq), replace=True)
        idx = np.concatenate([groups[f] for f in pick])
        v = fn(idx)
        if not math.isnan(v):
            vals.append(v)
    if not vals:
        return float("nan"), float("nan")
    return float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))


def _pred_arrays(samples, predictions: dict[str, dict], ids: list[str]) -> tuple[np.ndarray, np.ndarray]:
    pred, cov = [], []
    for s in samples:
        rec = predictions.get(s.sample_id)
        ok = bool(rec and rec["top_class"] in ids and rec["probabilities"])
        pred.append(ids.index(rec["top_class"]) if ok else -1)
        cov.append(ok and rec["status"] in RESULT_STATUSES)
    return np.array(pred), np.array(cov, dtype=bool)


def paired_bootstrap_delta(
    fruits: np.ndarray,
    true_idx: np.ndarray,
    pred_a: np.ndarray,
    cov_a: np.ndarray,
    pred_b: np.ndarray,
    cov_b: np.ndarray,
    k: int,
    *,
    n_boot: int = 2000,
    seed: int = 0,
) -> dict:
    """Δ = strict macro recall(A) − strict macro recall(B), resampling FRUITS (paired).

    Returns the observed Δ, a percentile 95% CI and a one-sided bootstrap p-value for
    H0: Δ ≤ 0 (share of resamples with Δ ≤ 0, with +1 smoothing).
    """

    def delta(idx):
        a = _strict_metrics(true_idx[idx], pred_a[idx], cov_a[idx], k)[1]
        b = _strict_metrics(true_idx[idx], pred_b[idx], cov_b[idx], k)[1]
        return a - b

    observed = delta(np.arange(len(true_idx)))
    rng = np.random.default_rng(seed)
    uniq = np.unique(fruits)
    groups = {f: np.flatnonzero(fruits == f) for f in uniq}
    vals = []
    for _ in range(n_boot):
        pick = rng.choice(uniq, size=len(uniq), replace=True)
        v = delta(np.concatenate([groups[f] for f in pick]))
        if not math.isnan(v):
            vals.append(v)
    if not vals:
        return {
            "delta": observed,
            "ci95": [float("nan"), float("nan")],
            "p_one_sided": float("nan"),
            "n_boot": 0,
        }
    arr = np.array(vals)
    return {
        "delta": float(observed),
        "ci95": [float(np.percentile(arr, 2.5)), float(np.percentile(arr, 97.5))],
        "p_one_sided": float((1 + (arr <= 0).sum()) / (1 + len(arr))),
        "n_boot": len(arr),
    }


def parity(primary: dict[str, dict], other: dict[str, dict]) -> dict:
    common = sorted(set(primary) & set(other))
    agree, both, status_mismatch, max_diff = 0, 0, 0, 0.0
    for sid in common:
        a, b = primary[sid], other[sid]
        if a["status"] != b["status"]:
            status_mismatch += 1
        if a["probabilities"] and b["probabilities"]:
            both += 1
            agree += int(a["top_class"] == b["top_class"])
            keys = set(a["probabilities"]) | set(b["probabilities"])
            max_diff = max(
                max_diff,
                max(abs(a["probabilities"].get(k, 0.0) - b["probabilities"].get(k, 0.0)) for k in keys),
            )
    return {
        "compared": len(common),
        "with_scores_in_both": both,
        "argmax_agreement": agree / both if both else float("nan"),
        "max_abs_prob_diff": max_diff if both else float("nan"),
        "status_mismatches": status_mismatch,
        "missing_in_compare": sorted(set(primary) - set(other)),
        "missing_in_primary": sorted(set(other) - set(primary)),
    }


def load_gate(path: Path | None = None) -> dict:
    return tomllib.loads((path or CONFIG_DIR / "release_gate.toml").read_text(encoding="utf-8"))["gate"]


def evaluate(
    manifest: Manifest,
    predictions: dict[str, dict],
    *,
    split: str = "test",
    compare: dict[str, dict] | None = None,
    gate: dict | None = None,
    model_sha256: str | None = None,
    n_boot: int = 1000,
    baseline: dict[str, dict] | None = None,
    baseline_name: str = "baseline",
    baseline_selection: dict | None = None,
) -> dict:
    gate = gate or load_gate()
    ids = manifest.labels.ids
    k = len(ids)
    samples = manifest.by_split(split) if split else manifest.samples
    if not samples:
        raise ValueError(f"no samples in split {split!r}")
    true_idx = np.array([ids.index(s.label) for s in samples])
    fruits = np.array([s.fruit_id for s in samples])
    statuses, pred_idx, conf = [], [], []
    for s in samples:
        rec = predictions.get(s.sample_id)
        st = rec["status"] if rec else "missing"
        statuses.append(st)
        if rec and rec["top_class"] in ids and rec["probabilities"]:
            pred_idx.append(ids.index(rec["top_class"]))
            conf.append(float(max(rec["probabilities"].values())))
        else:
            pred_idx.append(-1)
            conf.append(float("nan"))
    statuses_a = np.array(statuses)
    pred_idx_a = np.array(pred_idx)
    conf_a = np.array(conf)
    covered = np.isin(statuses_a, list(RESULT_STATUSES)) & (pred_idx_a >= 0)
    scored = pred_idx_a >= 0  # covered + uncertain

    n = len(samples)
    m_all = confusion(true_idx[scored], pred_idx_a[scored], k)
    m_cov = confusion(true_idx[covered], pred_idx_a[covered], k)
    pc_cov = per_class(m_cov)
    dist = np.abs(pred_idx_a[covered] - true_idx[covered])
    acc_strict, macro_recall_strict = _strict_metrics(true_idx, pred_idx_a, covered, k)

    def boot_metric(which: int):
        def fn(idx):
            return _strict_metrics(true_idx[idx], pred_idx_a[idx], covered[idx], k)[which]

        return _bootstrap(fruits, fn, n_boot)

    metrics = {
        "n": n,
        "status_counts": dict(Counter(statuses)),
        "coverage": float(covered.mean()),
        "accuracy_all_scored": float(np.trace(m_all) / m_all.sum()) if m_all.sum() else float("nan"),
        "macro_f1_all_scored": macro(per_class(m_all)["f1"]),
        "accuracy_covered": float(np.trace(m_cov) / m_cov.sum()) if m_cov.sum() else float("nan"),
        "macro_f1_covered": macro(pc_cov["f1"]),
        "accuracy_strict": acc_strict,
        "macro_recall_strict": macro_recall_strict,
        "accuracy_strict_ci95": boot_metric(0),
        "macro_recall_strict_ci95": boot_metric(1),
        "per_class_covered": {
            c: {
                "precision": _f(pc_cov["precision"][i]),
                "recall": _f(pc_cov["recall"][i]),
                "f1": _f(pc_cov["f1"][i]),
                "support": int(pc_cov["support"][i]),
            }
            for i, c in enumerate(ids)
        },
        "confusion_covered": {"labels": ids, "rows_true_cols_pred": m_cov.tolist()},
        "ece_covered": ece(conf_a[covered], pred_idx_a[covered] == true_idx[covered])
        if covered.any()
        else float("nan"),
        "adjacent_error_rate_covered": float((dist == 1).mean()) if dist.size else float("nan"),
        "severe_error_rate_covered": float((dist >= 2).mean()) if dist.size else float("nan"),
    }

    for scope, selected in (("all_scored", scored), ("covered", covered)):
        for name, value in ordinal_metrics(true_idx[selected], pred_idx_a[selected]).items():
            metrics[f"{name}_{scope}"] = value
            metrics[f"{name}_{scope}_ci95"] = _bootstrap(
                fruits,
                lambda idx, name=name, selected=selected: ordinal_metrics(
                    true_idx[idx][selected[idx]], pred_idx_a[idx][selected[idx]]
                )[name],
                n_boot,
            )
    metrics["within_one_stage_accuracy_strict"] = float((covered & (np.abs(pred_idx_a - true_idx) <= 1)).mean())
    metrics["within_one_stage_accuracy_strict_ci95"] = _bootstrap(
        fruits, lambda ix: float((covered[ix] & (np.abs(pred_idx_a[ix] - true_idx[ix]) <= 1)).mean()), n_boot
    )
    metrics["ordinal_note"] = (
        "MAE and within-one use ordered class indices, separately for scored and covered; "
        "strict within-one counts abstentions/missing as wrong."
    )

    significance = None
    if baseline is not None:
        pb, cb = _pred_arrays(samples, baseline, ids)
        significance = {
            "baseline": baseline_name,
            "metric": "macro_recall_strict",
            **paired_bootstrap_delta(fruits, true_idx, pred_idx_a, covered, pb, cb, k, n_boot=max(n_boot, 1000)),
            "baseline_macro_recall_strict": _strict_metrics(true_idx, pb, cb, k)[1],
        }

    synthetic = is_synthetic(manifest)
    srep = split_report(manifest)
    par = parity(predictions, compare) if compare is not None else None
    min_fruits = min(srep[split]["class_fruits"].values()) if split in srep else 0

    def crit(name, value, threshold, ok):
        return {"criterion": name, "value": value, "threshold": threshold, "pass": bool(ok)}

    criteria = [
        crit("real (non-synthetic) data", not synthetic, True, not synthetic),
        crit(
            "min test fruits per class",
            min_fruits,
            gate["min_test_fruits_per_class"],
            min_fruits >= gate["min_test_fruits_per_class"],
        ),
        crit(
            "macro recall CI95 low (strict)",
            metrics["macro_recall_strict_ci95"][0],
            gate["min_macro_recall_ci_low"],
            _ge(metrics["macro_recall_strict_ci95"][0], gate["min_macro_recall_ci_low"]),
        ),
        crit(
            "ECE (covered)",
            metrics["ece_covered"],
            gate["max_ece"],
            _le(metrics["ece_covered"], gate["max_ece"]),
        ),
        crit(
            "coverage",
            metrics["coverage"],
            gate["min_coverage"],
            _ge(metrics["coverage"], gate["min_coverage"]),
        ),
        crit(
            "severe error rate (covered)",
            metrics["severe_error_rate_covered"],
            gate["max_severe_error_rate"],
            _le(metrics["severe_error_rate_covered"], gate["max_severe_error_rate"]),
        ),
        crit(
            "browser↔python argmax agreement",
            par["argmax_agreement"] if par else "not measured",
            gate["min_parity_agreement"],
            par is not None
            and _ge(par["argmax_agreement"], gate["min_parity_agreement"])
            and not par["missing_in_compare"],
        ),
        crit(
            "browser↔python max prob diff",
            par["max_abs_prob_diff"] if par else "not measured",
            gate["max_parity_prob_diff"],
            par is not None and _le(par["max_abs_prob_diff"], gate["max_parity_prob_diff"]),
        ),
    ]
    if gate.get("require_strongest_simple_baseline"):
        from .baselines import valid_selection

        valid = valid_selection(baseline_selection, baseline_name, manifest.sha256())
        criteria.append(
            crit("strongest simple baseline frozen on train+val", baseline_name, "validated baseline selection", valid)
        )
    if gate.get("require_significance_vs_baseline"):
        lo = significance["ci95"][0] if significance else "not measured"
        criteria.append(
            crit(
                f"Δ strict macro recall vs {significance['baseline'] if significance else 'colour baseline'} "
                "(CI95 low)",
                lo,
                f"> {gate.get('min_delta_ci_low', 0.0)}",
                significance is not None
                and _gt(lo, gate.get("min_delta_ci_low", 0.0))
                and (not gate.get("require_strongest_simple_baseline") or valid),
            )
        )
    if gate.get("require_unseen_session"):
        unseen = srep["unseen_test_sessions"]
        criteria.append(crit("test has an unseen capture session", unseen, "≥1", bool(unseen)))
    gate_pass = all(c["pass"] for c in criteria)
    model_ids = {(r.get("model_id"), r.get("model_version")) for r in predictions.values()}
    return {
        "synthetic": synthetic,
        "banner": SYNTHETIC_BANNER if synthetic else None,
        "split": split,
        "test_set": f"{manifest.path.name} sha256:{manifest.sha256()} split={split}",
        "model": {
            "ids": sorted(f"{a}@{b}" for a, b in model_ids if a),
            "sha256": model_sha256,
        },
        "metrics": metrics,
        "parity": par,
        "significance": significance,
        "baseline_selection": baseline_selection,
        "split_report": srep,
        "gate": {"pass": gate_pass, "criteria": criteria, "thresholds_are_proposals": True},
        "summary": (
            f"{'SYNTHETIC SMOKE. ' if synthetic else ''}n={n}, coverage={metrics['coverage']:.3f}, "
            f"strict macro recall={_fmt(metrics['macro_recall_strict'])} "
            f"(CI95 {_fmt(metrics['macro_recall_strict_ci95'][0])}–"
            f"{_fmt(metrics['macro_recall_strict_ci95'][1])}), "
            f"gate {'PASS' if gate_pass else 'FAIL'}"
        ),
    }


def _f(v) -> float | None:
    v = float(v)
    return None if math.isnan(v) else v


def _ge(v, t) -> bool:
    return isinstance(v, (int, float)) and not math.isnan(v) and v >= t


def _gt(v, t) -> bool:
    return isinstance(v, (int, float)) and not math.isnan(v) and v > t


def _le(v, t) -> bool:
    return isinstance(v, (int, float)) and not math.isnan(v) and v <= t


def _fmt(v) -> str:
    if isinstance(v, float):
        return "n/a" if math.isnan(v) else f"{v:.3f}"
    return str(v)


def to_markdown(report: dict) -> str:
    m = report["metrics"]
    lines = []
    if report["banner"]:
        lines += [f"> **{report['banner']}**", ""]
    lines += [
        "# RipeCheck evaluation report",
        "",
        f"- Test set: `{report['test_set']}`",
        f"- Model: {', '.join(report['model']['ids']) or 'unknown'}"
        + (f" (`sha256:{report['model']['sha256']}`)" if report["model"]["sha256"] else ""),
        f"- Summary: {report['summary']}",
        "",
        "## Metrics",
        "",
        "| Metric | Value |",
        "| --- | --- |",
    ]
    for key in (
        "n",
        "coverage",
        "accuracy_strict",
        "macro_recall_strict",
        "accuracy_covered",
        "macro_f1_covered",
        "accuracy_all_scored",
        "macro_f1_all_scored",
        "ece_covered",
        "adjacent_error_rate_covered",
        "severe_error_rate_covered",
        "ordinal_mae_all_scored",
        "ordinal_mae_covered",
        "within_one_stage_accuracy_all_scored",
        "within_one_stage_accuracy_covered",
        "within_one_stage_accuracy_strict",
    ):
        lines.append(f"| {key} | {_fmt(m[key])} |")
    lo, hi = m["macro_recall_strict_ci95"]
    lines.append(f"| macro_recall_strict CI95 (fruit bootstrap) | {_fmt(lo)} – {_fmt(hi)} |")
    lo, hi = m["accuracy_strict_ci95"]
    lines.append(f"| accuracy_strict CI95 (fruit bootstrap) | {_fmt(lo)} – {_fmt(hi)} |")
    lines.append(f"| status counts | {m['status_counts']} |")
    for scope in ("all_scored", "covered"):
        for name in ("ordinal_mae", "within_one_stage_accuracy"):
            lo, hi = m[f"{name}_{scope}_ci95"]
            lines.append(f"| {name}_{scope} CI95 (fruit bootstrap) | {_fmt(lo)} – {_fmt(hi)} |")
    lo, hi = m["within_one_stage_accuracy_strict_ci95"]
    lines.append(f"| within_one_stage_accuracy_strict CI95 (fruit bootstrap) | {_fmt(lo)} – {_fmt(hi)} |")
    lines += ["", m["ordinal_note"]]
    labels = m["confusion_covered"]["labels"]
    lines += [
        "",
        "## Confusion matrix (covered predictions; rows = truth)",
        "",
        "| truth \\ pred | " + " | ".join(labels) + " |",
        "|" + " --- |" * (len(labels) + 1),
    ]
    for lab, row in zip(labels, m["confusion_covered"]["rows_true_cols_pred"], strict=True):
        lines.append(f"| {lab} | " + " | ".join(str(v) for v in row) + " |")
    if report["parity"]:
        p = report["parity"]
        lines += [
            "",
            "## Browser ↔ Python parity",
            "",
            f"- compared: {p['compared']}, with scores in both: {p['with_scores_in_both']}",
            f"- argmax agreement: {_fmt(p['argmax_agreement'])}",
            f"- max |Δp|: {_fmt(p['max_abs_prob_diff'])}",
            f"- status mismatches: {p['status_mismatches']}",
            f"- missing in compare: {len(p['missing_in_compare'])}, missing in primary: {len(p['missing_in_primary'])}",
        ]
    if report.get("significance"):
        g = report["significance"]
        lines += [
            "",
            f"## Improvement over {g['baseline']} (fruit-level paired bootstrap)",
            "",
            f"- baseline strict macro recall: {_fmt(g['baseline_macro_recall_strict'])}",
            f"- Δ strict macro recall: {_fmt(g['delta'])} (CI95 {_fmt(g['ci95'][0])} – {_fmt(g['ci95'][1])}), "
            f"one-sided p = {_fmt(g['p_one_sided'])}, {g['n_boot']} resamples",
        ]
    lines += [
        "",
        f"## Release gate: {'PASS' if report['gate']['pass'] else 'FAIL'}",
        "",
        "Thresholds are proposals in `ml/configs/release_gate.toml`, not performance claims.",
        "",
        "| Criterion | Value | Threshold | Pass |",
        "| --- | --- | --- | --- |",
    ]
    for c in report["gate"]["criteria"]:
        lines.append(f"| {c['criterion']} | {_fmt(c['value'])} | {c['threshold']} | {'✅' if c['pass'] else '❌'} |")
    return "\n".join(lines) + "\n"


def run(
    manifest_path: str | Path,
    predictions_path: str | Path,
    out_dir: str | Path,
    *,
    split: str = "test",
    compare_path: str | Path | None = None,
    model_dir: str | Path | None = None,
    baseline_path: str | Path | None = None,
    gate_path: str | Path | None = None,
    baseline_selection_path: str | Path | None = None,
) -> dict:
    manifest = load_manifest(manifest_path, check_files=False)
    sha = load_model_dir(model_dir)[0]["file"]["sha256"] if model_dir else None
    if baseline_path and Path(baseline_path).is_dir():
        directory = Path(baseline_path)
        baseline_selection_path = directory / "selection.json"
        selected = json.loads(baseline_selection_path.read_text(encoding="utf-8"))["selected"]
        if selected not in ("baseline-color", "baseline-foreground-hgb"):
            raise ValueError("unknown selected baseline")
        baseline_path = directory / f"{selected}.{split}.jsonl"
    baseline = load_predictions(baseline_path) if baseline_path else None
    report = evaluate(
        manifest,
        load_predictions(predictions_path),
        split=split,
        compare=load_predictions(compare_path) if compare_path else None,
        model_sha256=sha,
        gate=load_gate(Path(gate_path)) if gate_path else None,
        baseline=baseline,
        baseline_name=next(iter(baseline.values()))["source"] if baseline else "baseline",
        baseline_selection=json.loads(Path(baseline_selection_path).read_text(encoding="utf-8"))
        if baseline_selection_path
        else None,
    )
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "report.json").write_text(
        json.dumps(_clean(report), indent=2, default=_json_default) + "\n", encoding="utf-8"
    )
    (out_dir / "report.md").write_text(to_markdown(report), encoding="utf-8")
    return report


def _clean(o):
    """NaN/inf are not valid JSON; write them as null."""
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, float) and not math.isfinite(o):
        return None
    return o


def _json_default(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o)
    raise TypeError(type(o))
