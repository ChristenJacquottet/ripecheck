import numpy as np
import onnxruntime as ort
import pytest

from ripecheck_ml.contract import load_model_dir
from ripecheck_ml.outcome import interpret
from ripecheck_ml.paths import FIXTURE_MODEL_DIR
from ripecheck_ml.preprocess import PreprocessSpec, preprocess


def _run(rgb):
    meta, path = load_model_dir(FIXTURE_MODEL_DIR)
    inp = meta["input"]
    spec = PreprocessSpec(inp["width"], inp["height"], tuple(inp["mean"]), tuple(inp["std"]))
    img = np.zeros((300, 400, 3), dtype=np.uint8)
    img[...] = rgb
    x = preprocess(img, {"x": 50, "y": 0, "width": 300, "height": 300}, spec)[None]
    sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    raw = sess.run(["logits"], {"input": x})[0]
    assert raw.shape == (1, 2)
    return meta, raw.reshape(-1).tolist()


@pytest.mark.parametrize(("rgb", "winner"), [((255, 0, 0), "class-a"), ((0, 255, 0), "class-b")])
def test_red_and_green(rgb, winner):
    meta, raw = _run(rgb)
    res = interpret(meta, raw, mode="simulation")
    assert res["top_class"] == winner
    assert res["status"] == "simulated-result"


def test_grey_is_uncertain():
    meta, raw = _run((128, 128, 128))
    res = interpret(meta, raw, mode="simulation")
    assert res["status"] == "uncertain"


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        ([], "malformed-output"),
        ([1.0], "malformed-output"),
        ([float("nan"), 0.0], "non-finite-output"),
        (None, "malformed-output"),
    ],
)
def test_interpret_refuses_malformed(fixture_meta, raw, reason):
    res = interpret(fixture_meta, raw, mode="simulation")
    assert res["status"] == "error"
    assert res["reason"] == reason
    assert res["top_class"] is None


def test_interpret_probabilities_out_of_range(fixture_meta):
    fixture_meta["output"]["type"] = "probabilities"
    assert interpret(fixture_meta, [0.7, 0.7])["status"] == "error"
    assert interpret(fixture_meta, [-0.1, 1.1])["status"] == "error"
    assert interpret(fixture_meta, [0.2, 0.8], mode="evaluation")["status"] == "simulated-result"


def test_scenarios_fixture_simulated_valid_output(fixture_meta):
    # fixtures/scenarios.json "simulated-valid-output": probabilities [0.2, 0.8]
    fixture_meta["output"]["type"] = "probabilities"
    res = interpret(fixture_meta, [0.2, 0.8], mode="simulation")
    assert res["status"] == "simulated-result"
    assert res["top_class"] == "class-b"
