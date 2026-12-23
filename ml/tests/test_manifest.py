import csv

import pytest

from ripecheck_ml.manifest import (
    COLUMNS,
    ManifestError,
    assign_splits,
    leakage_problems,
    load_label_config,
    load_manifest,
    split_report,
)


@pytest.mark.parametrize(
    ("d", "label"),
    [
        (5, "firm"),
        (3, "firm"),
        (2.99, "breaking"),
        (1, "breaking"),
        (0.99, "ready"),
        (0, "ready"),
        (-0.99, "ready"),
        (-1, "overripe"),
        (-4, "overripe"),
    ],
)
def test_label_derivation(d, label):
    assert load_label_config().derive(d) == label


def _write(tmp_path, rows):
    path = tmp_path / "manifest.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        for r in rows:
            w.writerow(r)
    return path


def _row(i, fruit, session="s1", d=0.0, **kw):
    return {
        "sample_id": f"p{i}",
        "image_path": f"images/p{i}.jpg",
        "fruit_id": fruit,
        "session_id": session,
        "captured_at": "2026-01-01T10:00:00Z",
        "days_to_ready": d,
        "source": "own-capture",
        "license": "CC-BY-4.0",
        **kw,
    }


def test_split_is_fruit_level_and_deterministic(tmp_path):
    rows = [_row(i * 10 + k, f"f{i}", session=f"s{i % 3}", d=(i % 7) - 2) for i in range(60) for k in range(3)]
    m = load_manifest(_write(tmp_path, rows), check_files=False)
    assign_splits(m)
    assert leakage_problems(m) == []
    first = [s.split for s in m.samples]
    m2 = assign_splits(load_manifest(_write(tmp_path, rows), check_files=False))
    assert [s.split for s in m2.samples] == first
    rep = split_report(m)
    assert sum(rep[s]["fruits"] for s in ("train", "val", "test")) == 60
    assert set(first) == {"train", "val", "test"}


def test_holdout_session_goes_to_test(tmp_path):
    rows = [_row(i, f"f{i}", session="kitchen-b" if i < 5 else "kitchen-a", d=0) for i in range(40)]
    m = assign_splits(load_manifest(_write(tmp_path, rows), check_files=False), holdout_sessions=["kitchen-b"])
    assert all(s.split == "test" for s in m.samples if s.session_id == "kitchen-b")
    assert "kitchen-b" in split_report(m)["unseen_test_sessions"]


def test_leakage_detected(tmp_path):
    rows = [_row(1, "f1", split="train"), _row(2, "f1", split="test")]
    m = load_manifest(_write(tmp_path, rows), check_files=False)
    assert any("f1" in p for p in leakage_problems(m))


@pytest.mark.parametrize(
    "bad",
    [
        {"days_to_ready": "soon"},
        {"days_to_ready": "nan"},
        {"captured_at": "yesterday"},
        {"image_path": "/abs/p.jpg"},
        {"image_path": "../p.jpg"},
        {"label": "firm"},  # disagrees with d=0 → ready
        {"crop_x": "1"},  # partial crop
        {"split": "holdout"},
        {"license": ""},
    ],
)
def test_invalid_rows_rejected(tmp_path, bad):
    with pytest.raises(ManifestError):
        load_manifest(_write(tmp_path, [_row(1, "f1", **bad)]), check_files=False)


def test_duplicate_sample_ids_rejected(tmp_path):
    with pytest.raises(ManifestError):
        load_manifest(_write(tmp_path, [_row(1, "f1"), _row(1, "f2")]), check_files=False)


def test_missing_image_rejected(tmp_path):
    with pytest.raises(ManifestError, match="image not found"):
        load_manifest(_write(tmp_path, [_row(1, "f1")]))


def test_eating_window_overrides_one_day_fallback():
    """A fruit stays "ready" for its whole measured window; "overripe" only after it ends."""
    from ripecheck_ml.manifest import load_label_config

    labels = load_label_config()
    # Without a measured window end: legacy ±1 day around the first ready day.
    assert labels.derive(-3.0) == "overripe"
    assert labels.derive(0.0) == "ready"
    # With a measured window: day 3 after first-ready is still ready if the window has not ended.
    assert labels.derive(-3.0, days_past_window=-1.0) == "ready"
    assert labels.derive(-3.0, days_past_window=0.0) == "ready"
    assert labels.derive(-4.0, days_past_window=1.0) == "overripe"
    # Before the window begins, the stage intervals still apply.
    assert labels.derive(5.0, days_past_window=-9.0) == "firm"
    assert labels.derive(2.0, days_past_window=-6.0) == "breaking"


def test_manifest_rejects_window_that_ends_before_it_starts(tmp_path):
    import pytest

    from ripecheck_ml.manifest import ManifestError, load_manifest

    m = tmp_path / "manifest.csv"
    m.write_text(
        "sample_id,image_path,fruit_id,session_id,captured_at,days_to_ready,days_past_window,source,license\n"
        "s1,a.jpg,f1,s,2026-01-01T00:00:00Z,2,1,own,CC0\n",
        encoding="utf-8",
    )
    with pytest.raises(ManifestError, match="window ended before it began"):
        load_manifest(m, check_files=False)
