import numpy as np

from ripecheck_ml.evaluate import paired_bootstrap_delta


def test_perfect_vs_wrong_is_significant():
    fruits = np.repeat(np.arange(20), 2)
    true = np.tile([0, 1], 20)
    a = true.copy()
    b = 1 - true
    cov = np.ones_like(true, dtype=bool)
    r = paired_bootstrap_delta(fruits, true, a, cov, b, cov, 2, n_boot=500, seed=1)
    assert r["delta"] == 1.0 and r["ci95"] == [1.0, 1.0]
    assert r["p_one_sided"] == 1 / 501  # no resample has Δ ≤ 0


def test_identical_models_are_not_significant():
    fruits = np.repeat(np.arange(30), 3)
    true = np.arange(90) % 3
    pred = np.where(np.arange(90) % 4 == 0, (true + 1) % 3, true)
    cov = np.ones(90, dtype=bool)
    r = paired_bootstrap_delta(fruits, true, pred, cov, pred, cov, 3, n_boot=300)
    assert r["delta"] == 0.0 and r["ci95"] == [0.0, 0.0] and r["p_one_sided"] == 1.0


def test_abstentions_count_against_the_model():
    fruits = np.arange(10)
    true = np.zeros(10, dtype=int)
    a = np.zeros(10, dtype=int)
    cov_a = np.array([True] * 5 + [False] * 5)  # half "uncertain"
    b = np.zeros(10, dtype=int)
    cov_b = np.ones(10, dtype=bool)
    r = paired_bootstrap_delta(fruits, true, a, cov_a, b, cov_b, 1, n_boot=200)
    assert r["delta"] == -0.5
