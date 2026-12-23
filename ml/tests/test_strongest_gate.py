import numpy as np

from ripecheck_ml.baselines import select_baseline, valid_selection
from ripecheck_ml.evaluate import evaluate
from ripecheck_ml.manifest import assign_splits, load_manifest
from ripecheck_ml.synthetic import generate
from ripecheck_ml.train import TrainConfig, train


def test_gate_refuses_a_weaker_or_missing_baseline_selection(tmp_path):
    generate(tmp_path, fruits=16, shots=3, width=48, height=48, seed=5)
    m = assign_splits(load_manifest(tmp_path / "manifest.csv"), (0.6, 0.2, 0.2), "guard")
    ids = m.labels.ids
    records = {
        s.sample_id: {
            "status": "evaluation-result",
            "top_class": s.label,
            "probabilities": {c: float(c == s.label) for c in ids},
        }
        for s in m.by_split("test")
    }
    selection = select_baseline({"baseline-color": 0.5, "baseline-foreground-hgb": 0.8}, m.sha256(), protocol="CV")
    for name, expected in (("baseline-color", False), ("baseline-foreground-hgb", True)):
        result = evaluate(m, records, baseline=records, baseline_name=name, baseline_selection=selection, n_boot=5)
        criterion = next(c for c in result["gate"]["criteria"] if c["criterion"].startswith("strongest simple"))
        assert criterion["pass"] is expected
    assert not valid_selection(None, "baseline-color", m.sha256())
    assert not valid_selection(
        {**selection, "candidate_scores": {"baseline-color": np.nan}}, "baseline-color", m.sha256()
    )


def test_fixed_epoch_training_keeps_long_scheduler_but_stops_at_fixed_checkpoint(tmp_path):
    generate(tmp_path, fruits=16, shots=3, width=48, height=48, seed=5)
    from ripecheck_ml.manifest import write_manifest

    m = assign_splits(load_manifest(tmp_path / "manifest.csv"), (0.6, 0.2, 0.2), "fixed")
    path = write_manifest(m, tmp_path / "split.csv")
    cfg = TrainConfig(
        str(path),
        str(tmp_path / "run"),
        epochs=9,
        fixed_epochs=2,
        input_size=32,
        batch_size=16,
        workers=0,
        augment=False,
        device="cpu",
    )
    train(cfg)
    import torch

    checkpoint = torch.load(tmp_path / "run/last.pt", weights_only=False)
    assert checkpoint["epoch"] == 2 and checkpoint["sched"]["T_max"] == 9
