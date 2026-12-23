"""Image-only threshold and histogram diagnostics; never segmentation ground truth."""

from __future__ import annotations

import numpy as np

from .baselines import _rgb_to_hsv

PAIRS = (("clean-0", "wb-500"), ("wb-500", "wb-1500"), ("clean-0", "exposure-0.5"), ("exposure-0.5", "exposure-1"))
CROSSINGS = ("foreground_entry", "foreground_exit", "V95_up", "V95_down", "S08_up", "S08_down", "V70_up", "V70_down")
GROUPS = {
    "hue_histogram": slice(0, 12),
    "saturation_histogram": slice(12, 18),
    "value_histogram": slice(18, 27),
    "rgb_moments": slice(27, 33),
}


def hsv(chw):
    return _rgb_to_hsv(np.clip(chw.transpose(1, 2, 0), 0, 1).astype(np.float64))


def states(chw):
    values = hsv(chw)
    return (
        (values[..., 2] < 0.95).astype(np.uint8) * 4
        + (values[..., 1] > 0.08).astype(np.uint8) * 2
        + (values[..., 2] < 0.70).astype(np.uint8)
    )


def foreground_state(state):
    return ((state & 4) != 0) & ((state & 3) != 0)


def threshold_transition(before, after):
    a, b = states(before), states(after)
    ma, mb = foreground_state(a), foreground_state(b)
    flags = [~ma & mb, ma & ~mb]
    # Increasing V reverses a '<' comparison; increasing S satisfies a '>' one.
    for bit, increasing_sets in ((4, False), (2, True), (1, False)):
        aa, bb = (a & bit) != 0, (b & bit) != 0
        up = (~aa & bb) if increasing_sets else (aa & ~bb)
        down = (aa & ~bb) if increasing_sets else (~aa & bb)
        flags.extend([up, down])
    maps = np.stack(flags)
    matrix = np.bincount((a * 8 + b).ravel(), minlength=64).reshape(8, 8) / a.size
    return maps.mean(axis=(1, 2)), maps, matrix


def density(chw):
    values = hsv(chw)
    return np.histogram2d(values[..., 1].ravel(), values[..., 2].ravel(), bins=50, range=((0, 1), (0, 1)))[0]


def histogram_transitions(before, after):
    from .histogram_diagnostic import exact_transitions

    # Foreground HSV is float64; colour LR must retain its own float32/bin edges.
    return exact_transitions(before, after)


def crossing_examples(before, after):
    _, maps, _ = threshold_transition(before, after)
    a, b = hsv(before), hsv(after)
    result = []
    for name, mask in zip(CROSSINGS, maps, strict=True):
        points = np.argwhere(mask)
        if not len(points):
            continue
        y, x = map(int, points[0])
        result.append(
            {
                "crossing": name,
                "y": y,
                "x": x,
                "rgb_before": before[:, y, x].tolist(),
                "rgb_after": after[:, y, x].tolist(),
                "hsv_before": a[y, x].tolist(),
                "hsv_after": b[y, x].tolist(),
            }
        )
    return result


def logit_margin_parts(before, after, sd, weights, truth, wrong):
    """Exact four-group contribution to the change in true-minus-wrong LR logit."""
    before, after = np.asarray(before), np.asarray(after)
    if before.shape != after.shape or before.ndim != 2 or before.shape[1] != 33:
        raise ValueError("aligned 33-feature rows required")
    coefficients = (weights[:, truth] - weights[:, wrong]).T
    terms = (after - before) / sd * coefficients
    return {name: terms[:, columns].sum(1) for name, columns in GROUPS.items()}
