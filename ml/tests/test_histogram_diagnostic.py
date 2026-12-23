import numpy as np

from ripecheck_ml import baselines
from ripecheck_ml.histogram_diagnostic import colour_bins, exact_transitions


def test_pixel_assignments_reproduce_classifier_histograms_at_float32_boundaries():
    rgb = np.random.default_rng(4).integers(0, 256, (256, 256, 3)).astype(np.float32) / 255
    x = rgb.transpose(2, 0, 1)
    indices = colour_bins(x)
    descriptor = baselines.color_features(x)
    assert np.array_equal(np.bincount(indices["saturation"], minlength=6) / (256**2), descriptor[12:18])
    assert np.array_equal(np.bincount(indices["value"], minlength=9) / (256**2), descriptor[18:27])
    hsv = baselines._rgb_to_hsv(rgb.reshape(-1, 3))
    weighted = np.bincount(indices["hue"], weights=hsv[:, 1], minlength=12)
    assert np.allclose(weighted / weighted.sum(), descriptor[:12], atol=1e-6, rtol=0)


def test_transition_marginals_match_real_feature_histograms_including_clipping():
    from ripecheck_ml.mask_diagnostics import histogram_transitions

    rng = np.random.default_rng(12)
    before = rng.uniform(0, 1, (3, 32, 32)).astype(np.float32)
    after = np.minimum(before * 1.5, 1).astype(np.float32)
    transitions = exact_transitions(before, after)
    delegated = histogram_transitions(before, after)
    assert all(np.array_equal(value, delegated[name]) for name, value in transitions.items())
    a, b = baselines.color_features(before), baselines.color_features(after)
    for name, columns in (("saturation", slice(12, 18)), ("value", slice(18, 27))):
        assert np.array_equal(transitions[name].sum(1), a[columns])
        assert np.array_equal(transitions[name].sum(0), b[columns])
    assert np.isclose(transitions["hue"].sum(), 1)
