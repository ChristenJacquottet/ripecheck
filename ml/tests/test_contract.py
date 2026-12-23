import onnx
import pytest

from ripecheck_ml import contract, fixture_model
from ripecheck_ml.contract import ContractError, load_model_dir, problems, sha256_file
from ripecheck_ml.paths import FIXTURE_MODEL_DIR


def test_committed_fixture_metadata_is_valid(fixture_meta):
    assert problems(fixture_meta) == []
    meta, onnx_path = load_model_dir(FIXTURE_MODEL_DIR)
    assert meta["kind"] == "synthetic-fixture"
    assert [c["id"] for c in meta["classes"]] == ["class-a", "class-b"]


def test_released_without_report_is_invalid(fixture_meta):
    fixture_meta["kind"] = "released"
    fixture_meta["evaluation"]["status"] = "passed"
    assert any("released" in p for p in problems(fixture_meta))


def test_released_with_passed_report_is_valid(fixture_meta):
    fixture_meta["kind"] = "released"
    fixture_meta["evaluation"].update(status="passed", report="evaluation-report.json")
    assert problems(fixture_meta) == []


@pytest.mark.parametrize("kind", ["smoke", "synthetic-fixture"])
def test_synthetic_or_smoke_cannot_pass(fixture_meta, kind):
    fixture_meta["kind"] = kind
    fixture_meta["evaluation"].update(status="passed", report="r.json")
    assert any("cannot pass" in p for p in problems(fixture_meta))


@pytest.mark.parametrize("classes", [None, [], [{"id": "only", "label": "x", "description": ""}]])
def test_unknown_or_short_class_map_is_invalid(fixture_meta, classes):
    fixture_meta["classes"] = classes
    assert problems(fixture_meta)


def test_duplicate_class_ids_invalid(fixture_meta):
    fixture_meta["classes"][1]["id"] = "class-a"
    assert any("unique" in p for p in problems(fixture_meta))


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("input", "layout"), "NHWC"),
        (("input", "preprocessing"), "ripecheck-preprocess-v0"),
        (("input", "std"), [0.25, 0.0, 0.25]),
        (("output", "temperature"), 0),
        (("decision", "minConfidence"), 1.5),
        (("file", "sha256"), "ABC"),
    ],
)
def test_field_level_rejections(fixture_meta, path, value):
    fixture_meta[path[0]][path[1]] = value
    assert problems(fixture_meta)


def test_extra_keys_rejected(fixture_meta):
    fixture_meta["accuracy"] = 0.95
    assert problems(fixture_meta)


def test_checksum_mismatch_detected(tmp_path):
    fixture_model.write(tmp_path)
    (tmp_path / "model.onnx").write_bytes((tmp_path / "model.onnx").read_bytes() + b"\0")
    with pytest.raises(ContractError):
        load_model_dir(tmp_path)


def test_fixture_model_is_byte_reproducible(tmp_path):
    fixture_model.write(tmp_path)
    assert sha256_file(tmp_path / "model.onnx") == sha256_file(FIXTURE_MODEL_DIR / "model.onnx")
    assert (tmp_path / "model.json").read_bytes() == (FIXTURE_MODEL_DIR / "model.json").read_bytes()
    m = onnx.load(str(tmp_path / "model.onnx"))
    assert m.ir_version == 8
    assert m.opset_import[0].version == 17


def test_validate_raises(fixture_meta):
    fixture_meta["schemaVersion"] = 2
    with pytest.raises(ContractError):
        contract.validate(fixture_meta)
