"""Unit tests for Stage-1 avocado detector contract, geometry, golden vectors, data, training, export, and gate."""

from __future__ import annotations

import csv
import json
import warnings
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import onnx
import pytest
from PIL import Image

from ripecheck_ml.cli import main
from ripecheck_ml.contract import ContractError, sha256_file
from ripecheck_ml.datasets import DatasetError
from ripecheck_ml.detector import (
    Detection,
    DetectorError,
    bbox_to_square_crop,
    box_iou,
    build_detector_golden,
    compute_letterbox_params,
    decode_detections,
    deterministic_nms,
    letterbox_box,
    letterbox_preprocess,
    select_avocado_detection,
    unletterbox_box,
)
from ripecheck_ml.detector_contract import (
    DETECTOR_COREML_PACKAGE_FILENAME,
    DETECTOR_SCHEMA_VERSION,
    build_detector_metadata,
    detector_problems,
    load_detector_dir,
    validate_detector_metadata,
    write_detector_metadata,
)
from ripecheck_ml.detector_data import (
    assign_detector_splits,
    detector_leakage_problems,
    generate_synthetic_detector_dataset,
    import_negative_dir,
    import_openimages,
    import_yolo,
    load_detector_manifest,
    merge_detector_manifests,
)
from ripecheck_ml.detector_gate import (
    SYNTHETIC_DETECTOR_BANNER,
    check_detector_gate,
    compute_detector_metrics,
    compute_single_class_ap,
    evaluate_detector,
    load_detector_gate_config,
    release_detector,
)
from ripecheck_ml.detector_train import (
    DetectorTrainConfig,
    build_detector_model,
    export_detector_coreml,
    export_detector_onnx,
    train_detector,
)
from ripecheck_ml.paths import DETECTOR_GOLDEN_PATH
from ripecheck_ml.preprocess import golden_pattern, preprocess


def _write_dummy_onnx(path: Path) -> Path:
    path.write_bytes(b"dummy-onnx-detector-bytes")
    return path


def _make_fake_mlpackage(path: Path, payload: bytes = b"fake-detector-coreml-weights") -> Path:
    weights_dir = path / "Data" / "com.apple.CoreML" / "weights"
    weights_dir.mkdir(parents=True, exist_ok=True)
    (path / "Manifest.json").write_text(
        json.dumps({"fileFormatVersion": "1.0.0", "itemInfoEntries": {}}) + "\n",
        encoding="utf-8",
    )
    (weights_dir / "weight.bin").write_bytes(payload)
    return path


class _FakeTensorType:
    def __init__(self, *, name: str, shape: tuple[int, ...] | None = None, dtype=None):
        self.name = name
        self.shape = shape
        self.dtype = dtype


class _FakeDetectorMLModel:
    def __init__(self, traced, *, output_name: str, perturb: float = 0.0):
        self._traced = traced
        self._output_name = output_name
        self._perturb = perturb
        self.short_description = ""
        self.version = ""
        self.author = ""
        self.license = ""

    def save(self, path: str) -> None:
        _make_fake_mlpackage(Path(path), payload=b"detector-float32-weights")

    def predict(self, inputs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
        import torch

        x = inputs["input"]
        with torch.no_grad():
            y = self._traced(torch.from_numpy(np.asarray(x, dtype=np.float32))).detach().cpu().numpy()
        if self._perturb:
            y = y.copy()
            y[..., 0] = y[..., 0] + self._perturb
        return {self._output_name: y}


class _FakeCoreMLTools:
    def __init__(self, *, perturb: float = 0.0):
        self.TensorType = _FakeTensorType
        self.target = SimpleNamespace(iOS16="iOS16", iOS17="iOS17")
        self.precision = SimpleNamespace(FLOAT32="float32")
        self.models = SimpleNamespace(MLModel=type("RealMLModelPlaceholder", (), {}))
        self.calls: list[dict] = []
        self._perturb = perturb

    def convert(self, model, **kwargs):
        self.calls.append({"model": model, **kwargs})
        return _FakeDetectorMLModel(model, output_name=kwargs["outputs"][0].name, perturb=self._perturb)


# --------------------------------------------------------------------------- 1. Contract & schema tests


def test_detector_metadata_valid_and_load_dir(tmp_path):
    onnx_path = _write_dummy_onnx(tmp_path / "detector.onnx")
    meta = build_detector_metadata(
        model_id="ripecheck-avocado-detector",
        model_version="0.1.0",
        kind="candidate",
        onnx_path=onnx_path,
        input_size=320,
    )
    assert meta["schemaVersion"] == DETECTOR_SCHEMA_VERSION
    assert detector_problems(meta) == []
    write_detector_metadata(meta, tmp_path)

    loaded_meta, loaded_path = load_detector_dir(tmp_path)
    assert loaded_meta == meta
    assert loaded_path == onnx_path


def test_detector_metadata_rejects_extra_keys_and_bad_values(tmp_path):
    onnx_path = _write_dummy_onnx(tmp_path / "detector.onnx")
    base = build_detector_metadata(
        model_id="ripecheck-avocado-detector",
        model_version="0.1.0",
        kind="candidate",
        onnx_path=onnx_path,
    )

    extra = {**base, "unexpectedField": 123}
    assert detector_problems(extra)

    bad_kind = {**base, "kind": "smoke"}
    assert detector_problems(bad_kind)

    bad_size = {**base, "inputSize": 300}  # not multiple of 32
    assert detector_problems(bad_size)

    bad_bounds = {**base, "minBoxFraction": 0.90, "maxBoxFraction": 0.80}
    assert any("minBoxFraction" in p for p in detector_problems(bad_bounds))

    bad_file = {**base, "filename": "nested/../detector.onnx"}
    assert detector_problems(bad_file)

    with pytest.raises(ContractError):
        validate_detector_metadata(extra)


def test_detector_metadata_release_and_fixture_honesty_rules(tmp_path):
    onnx_path = _write_dummy_onnx(tmp_path / "detector.onnx")
    fixture = build_detector_metadata(
        model_id="ripecheck-avocado-detector",
        model_version="0.1.0",
        kind="fixture",
        onnx_path=onnx_path,
    )
    fixture["evaluation"] = {
        "status": "passed",
        "dataset": "real-phone-v1",
        "report": "detector_report.json",
        "map50": 0.91,
        "recall": 0.93,
        "falsePositiveRateOnNonAvocado": 0.02,
    }
    assert any("fixture" in p for p in detector_problems(fixture))

    # Released requires passed status, non-synthetic dataset, report, and numeric metrics.
    released = {**fixture, "kind": "released"}
    assert detector_problems(released) == []

    released_no_report = {**released, "evaluation": {**released["evaluation"], "report": None}}
    assert detector_problems(released_no_report)

    released_synth = {**released, "evaluation": {**released["evaluation"], "dataset": "synthetic-smoke"}}
    assert any("synthetic" in p for p in detector_problems(released_synth))


def test_detector_load_dir_detects_checksum_tampering(tmp_path):
    onnx_path = _write_dummy_onnx(tmp_path / "detector.onnx")
    meta = build_detector_metadata(
        model_id="ripecheck-avocado-detector",
        model_version="0.1.0",
        kind="fixture",
        onnx_path=onnx_path,
    )
    write_detector_metadata(meta, tmp_path)
    onnx_path.write_bytes(b"tampered-onnx-detector-bytes!")
    with pytest.raises(ContractError, match="bytes|sha256"):
        load_detector_dir(tmp_path)


# --------------------------------------------------------------------------- 2. Letterbox, NMS, crop, decision tests


@pytest.mark.parametrize(
    ("w", "h", "size"),
    [
        (1280, 720, 320),
        (1080, 1920, 320),
        (320, 320, 320),
        (500, 371, 416),
        (160, 120, 320),
    ],
)
def test_letterbox_roundtrip_and_rgba_parity(w, h, size):
    rgba = golden_pattern(w, h)
    rgb = rgba[..., :3].copy()
    t_rgba, p1 = letterbox_preprocess(rgba, size, pad=114)
    t_rgb, p2 = letterbox_preprocess(rgb, size, pad=114)
    assert p1 == p2
    assert t_rgba.shape == (3, size, size)
    assert t_rgba.dtype == np.float32
    np.testing.assert_array_equal(t_rgba, t_rgb)
    assert p1.pad_left + p1.new_w + p1.pad_right == size
    assert p1.pad_top + p1.new_h + p1.pad_bottom == size

    # Check border padding equals exact 114/255 when padded.
    if p1.pad_top > 0:
        np.testing.assert_allclose(t_rgb[:, 0, :], 114.0 / 255.0, atol=1e-6)
    if p1.pad_left > 0:
        np.testing.assert_allclose(t_rgb[:, :, 0], 114.0 / 255.0, atol=1e-6)

    # Box roundtrip must recover exact source coordinates.
    box = (w * 0.15, h * 0.2, w * 0.82, h * 0.91)
    lbox = letterbox_box(box, p1)
    recovered = unletterbox_box(lbox, p1)
    np.testing.assert_allclose(recovered, box, atol=1e-10)


def test_deterministic_nms_tie_breaking_and_layouts():
    # Equal-confidence boxes: larger area wins; identical area breaks ties by x1, y1, x2, y2, source_index.
    dets = [
        Detection(100.0, 100.0, 200.0, 200.0, 0.80, 0, 0),  # area 10000
        Detection(95.0, 95.0, 205.0, 205.0, 0.80, 0, 1),  # area 12100 -> winner
        Detection(95.0, 95.0, 205.0, 205.0, 0.80, 0, 2),  # duplicate -> suppressed
    ]
    kept_a = deterministic_nms(dets, iou_threshold=0.45)
    kept_b = deterministic_nms(list(reversed(dets)), iou_threshold=0.45)
    assert len(kept_a) == 1 and kept_a[0].source_index == 1
    assert len(kept_b) == 1 and kept_b[0].source_index == 1

    # [1, 5, N] layout decode + unletterbox.
    params = compute_letterbox_params(640, 480, 320)
    raw_5xn = np.array([[[160.0, 162.0], [160.0, 161.0], [100.0, 98.0], [120.0, 118.0], [0.90, 0.70]]])
    out = decode_detections(raw_5xn, confidence_threshold=0.45, nms_iou_threshold=0.45, letterbox=params)
    assert len(out) == 1
    assert out[0].confidence == pytest.approx(0.90)

    # [1, N, 6] ignores non-avocado class_id != 0.
    raw_nx6 = np.array([[[20.0, 20.0, 120.0, 120.0, 0.95, 1.0], [30.0, 30.0, 130.0, 130.0, 0.77, 0.0]]])
    out6 = decode_detections(raw_nx6, confidence_threshold=0.45, nms_iou_threshold=0.45)
    assert len(out6) == 1 and out6[0].source_index == 1

    # Non-finite values are refused explicitly.
    bad = np.array([[[160.0], [160.0], [80.0], [80.0], [np.nan]]])
    with pytest.raises(DetectorError, match="non-finite"):
        decode_detections(bad)


def test_bbox_to_square_crop_edges_and_preprocess_handoff():
    spec = {"width": 224, "height": 224, "mean": [0.5, 0.5, 0.5], "std": [0.25, 0.25, 0.25]}
    img = golden_pattern(640, 480)

    edge_boxes = [
        (0.0, 0.0, 120.0, 160.0),  # top-left corner
        (520.0, 310.0, 640.0, 480.0),  # bottom-right corner
        (100.0, 5.0, 540.0, 475.0),  # oversized relative to height 480
        (250.0, 120.0, 390.0, 340.0),  # centered
    ]
    for box in edge_boxes:
        crop = bbox_to_square_crop(box, 640, 480, pad_fraction=0.12)
        assert crop["width"] == crop["height"] >= 1
        assert crop["x"] >= 0 and crop["x"] + crop["width"] <= 640
        assert crop["y"] >= 0 and crop["y"] + crop["height"] <= 480
        # Direct zero-drift handoff into ripecheck-preprocess-v1!
        tensor = preprocess(img, crop, spec)
        assert tensor.shape == (3, 224, 224)
        assert np.all(np.isfinite(tensor))

    # Half-up rounding tie check: side = 105 * 1.20 = 126, cx=150 -> x=87, cy=152.5 -> y=89.5 -> 90.
    tie_crop = bbox_to_square_crop((100.0, 100.0, 200.0, 205.0), 400, 400, pad_fraction=0.10)
    assert tie_crop == {"x": 87, "y": 90, "width": 126, "height": 126}


def test_decision_boundary_no_avocado_single_and_multiple():
    empty = select_avocado_detection([], 640, 480)
    assert empty.status == "no-avocado" and empty.crop is None and empty.reason == "no-detections"

    tiny = select_avocado_detection([Detection(300, 220, 325, 245, 0.9)], 640, 480)
    assert tiny.status == "no-avocado" and tiny.reason == "too-small"

    huge = select_avocado_detection([Detection(0, 0, 638, 478, 0.9)], 640, 480)
    assert huge.status == "no-avocado" and huge.reason == "too-large"

    single = select_avocado_detection([Detection(200, 100, 420, 380, 0.88)], 640, 480)
    assert single.status == "detected" and single.crop is not None and single.confidence == pytest.approx(0.88)

    two = [
        Detection(70, 110, 270, 360, 0.89, 0, 0),
        Detection(350, 110, 550, 360, 0.87, 0, 1),
    ]
    rej = select_avocado_detection(two, 640, 480, multi_avocado_policy="reject")
    assert rej.status == "multiple-avocados" and rej.crop is None

    pick = select_avocado_detection(
        [Detection(50, 110, 250, 360, 0.90, 0, 0), Detection(220, 110, 420, 360, 0.85, 0, 1)],
        640,
        480,
        multi_avocado_policy="largest-centered",
    )
    assert pick.status == "detected" and pick.detection is not None and pick.detection.source_index == 1

    # Dominant centered avocado + distant tiny background fruit -> clean detected!
    dom = select_avocado_detection(
        [Detection(200, 90, 440, 390, 0.92, 0, 0), Detection(10, 10, 70, 80, 0.60, 0, 1)],
        640,
        480,
    )
    assert dom.status == "detected" and dom.reason == "primary-dominant" and dom.detection.source_index == 0


# --------------------------------------------------------------------------- 3. Golden vector verification


def test_committed_detector_golden_vectors_match_implementation():
    committed = json.loads(DETECTOR_GOLDEN_PATH.read_text(encoding="utf-8"))
    fresh = build_detector_golden()
    assert committed["schemaVersion"] == "ripecheck-detector-geometry-v1"
    tol = committed["tolerance"]

    assert len(committed["letterbox_cases"]) == len(fresh["letterbox_cases"]) >= 4
    for c, f in zip(committed["letterbox_cases"], fresh["letterbox_cases"], strict=True):
        assert c["name"] == f["name"]
        assert c["expected"]["params"] == f["expected"]["params"]
        assert c["expected"]["tensor_shape"] == f["expected"]["tensor_shape"]
        np.testing.assert_allclose(c["expected"]["sum_per_channel"], f["expected"]["sum_per_channel"], atol=1e-4)
        for sa, sb in zip(c["expected"]["samples"], f["expected"]["samples"], strict=True):
            assert sa["index"] == sb["index"]
            assert sa["value"] == pytest.approx(sb["value"], abs=tol)
        for ra, rb in zip(c["expected"]["roundtrips"], f["expected"]["roundtrips"], strict=True):
            np.testing.assert_allclose(ra["letterboxed_xyxy"], rb["letterboxed_xyxy"], atol=tol)
            np.testing.assert_allclose(ra["unletterboxed_xyxy"], rb["unletterboxed_xyxy"], atol=tol)

    assert committed["nms_cases"] == fresh["nms_cases"]
    assert committed["square_crop_cases"] == fresh["square_crop_cases"]
    assert committed["decision_cases"] == fresh["decision_cases"]


# --------------------------------------------------------------------------- 4. Data importers tests


def _save_solid_img(path: Path, size=(200, 160), color=(120, 140, 110)) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path)
    return path


def test_openimages_importer_mid_guard_and_hard_negatives(tmp_path):
    imgs = tmp_path / "oid_imgs"
    _save_solid_img(imgs / "img_avoc.jpg", (400, 300))
    _save_solid_img(imgs / "img_hand.jpg", (400, 300))
    _save_solid_img(imgs / "img_banana.jpg", (400, 300))

    desc_csv = tmp_path / "oidv7-class-descriptions.csv"
    desc_csv.write_text(
        "/m/01645p,Avocado\n/m/09qck,Banana\n/m/0k65p,Human hand\n",
        encoding="utf-8",
    )

    ann_csv = tmp_path / "annotations-bbox.csv"
    with ann_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(
            [
                "ImageID",
                "Source",
                "LabelName",
                "Confidence",
                "XMin",
                "XMax",
                "YMin",
                "YMax",
                "IsOccluded",
                "IsTruncated",
                "IsGroupOf",
                "IsDepiction",
                "IsInside",
            ]
        )
        # Positive avocado + hand in same frame -> must NOT be added as a hard negative!
        w.writerow(["img_avoc", "xclick", "/m/01645p", "1", "0.2", "0.7", "0.1", "0.8", "0", "0", "0", "0", "0"])
        w.writerow(["img_avoc", "xclick", "/m/0k65p", "1", "0.0", "0.3", "0.5", "0.9", "0", "0", "0", "0", "0"])
        # Pure hand hard negative + pure banana hard negative.
        w.writerow(["img_hand", "xclick", "/m/0k65p", "1", "0.1", "0.6", "0.2", "0.8", "0", "0", "0", "0", "0"])
        w.writerow(["img_banana", "xclick", "/m/09qck", "1", "0.2", "0.8", "0.3", "0.7", "0", "0", "0", "0", "0"])

    # Guard catches passing /m/09qck (Banana) as positive_mid!
    with pytest.raises(DatasetError, match="Banana"):
        import_openimages(
            annotations_csv=ann_csv,
            images_dir=imgs,
            out_manifest=tmp_path / "bad.jsonl",
            positive_mid="/m/09qck",
            class_descriptions_csv=desc_csv,
        )

    out = import_openimages(
        annotations_csv=ann_csv,
        images_dir=imgs,
        out_manifest=tmp_path / "oid.jsonl",
        positive_mid="/m/01645p",
        class_descriptions_csv=desc_csv,
    )
    m = load_detector_manifest(out)
    by_id = {s.sample_id: s for s in m.samples}
    assert set(by_id) == {"oid-img_avoc", "oid-neg-img_hand", "oid-neg-img_banana"}
    assert not by_id["oid-img_avoc"].is_negative
    assert by_id["oid-img_avoc"].boxes == ((80.0, 30.0, 280.0, 240.0),)
    assert by_id["oid-neg-img_hand"].is_negative and by_id["oid-neg-img_hand"].negative_category == "hands"
    assert by_id["oid-neg-img_banana"].is_negative and by_id["oid-neg-img_banana"].negative_category == "bananas"


def test_yolo_and_negative_dir_importers_and_group_split_no_leakage(tmp_path):
    y_imgs = tmp_path / "yolo" / "images"
    y_lbls = tmp_path / "yolo" / "labels"
    y_lbls.mkdir(parents=True)
    for i in range(6):
        _save_solid_img(y_imgs / f"f{i // 2}_shot{i}.jpg", (300, 200))
        (y_lbls / f"f{i // 2}_shot{i}.txt").write_text("0 0.5 0.5 0.4 0.6\n", encoding="utf-8")
    # Explicit empty label -> hard-negative phone photo.
    _save_solid_img(y_imgs / "counter_empty.jpg", (300, 200))
    (y_lbls / "counter_empty.txt").write_text("", encoding="utf-8")

    meta_csv = tmp_path / "meta.csv"
    with meta_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["image_file", "fruit_id", "negative_category"])
        for i in range(6):
            w.writerow([f"f{i // 2}_shot{i}.jpg", f"fruit-{i // 2}", ""])
        w.writerow(["counter_empty.jpg", "neg-counter-0", "kitchen-counters"])

    yolo_m = import_yolo(
        images_dir=y_imgs,
        labels_dir=y_lbls,
        out_manifest=tmp_path / "yolo_manifest.jsonl",
        metadata_csv=meta_csv,
    )

    neg_dir = tmp_path / "hard_neg"
    _save_solid_img(neg_dir / "limes" / "lime_1.jpg", (240, 240))
    _save_solid_img(neg_dir / "green-apples" / "apple_1.jpg", (240, 240))
    neg_m = import_negative_dir(images_dir=neg_dir, out_manifest=tmp_path / "neg_manifest.jsonl")

    merged = merge_detector_manifests([yolo_m, neg_m], tmp_path / "merged.jsonl")
    m = load_detector_manifest(merged)
    split_samples = assign_detector_splits(m.samples, overwrite=True)
    m.samples = split_samples
    assert detector_leakage_problems(m) == []
    # Same fruit_id shots must stay in the exact same split.
    fruit_splits: dict[str, set[str]] = {}
    for s in m.samples:
        fruit_splits.setdefault(s.group_id, set()).add(s.split)
    assert all(len(sp) == 1 for sp in fruit_splits.values())


# --------------------------------------------------------------------------- 5. Training, export & gate


def test_mobilenet_v3_small_detector_forward_and_onnx_parity(tmp_path):
    import onnxruntime as ort
    import torch

    model = build_detector_model(backbone="mobilenet_v3_small", input_size=320, pretrained=False)
    model.eval()
    x = np.linspace(0.0, 1.0, 1 * 3 * 320 * 320, dtype=np.float32).reshape(1, 3, 320, 320)
    with torch.no_grad():
        torch_out = model(torch.from_numpy(x)).numpy()
    # 40*40 + 20*20 + 10*10 = 2100 anchor-free cells.
    assert tuple(torch_out.shape) == (1, 5, 2100)
    assert np.all(np.isfinite(torch_out))
    assert float(torch_out[:, 4, :].min()) >= 0.0 and float(torch_out[:, 4, :].max()) <= 1.0

    onnx_path = tmp_path / "mobilenet_detector.onnx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        torch.onnx.export(
            model,
            torch.zeros(1, 3, 320, 320, dtype=torch.float32),
            str(onnx_path),
            dynamo=False,
            input_names=["input"],
            output_names=["detections"],
            opset_version=17,
        )
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    ort_out = np.asarray(sess.run(["detections"], {"input": x})[0], dtype=np.float32)
    assert ort_out.shape == torch_out.shape
    assert float(np.abs(ort_out - torch_out).max()) < 1e-4


def test_openimages_image_labels_fruit_fallback_excludes_distractor_fruits(tmp_path):
    imgs = tmp_path / "oid_fb"
    _save_solid_img(imgs / "avoc_only.jpg", (200, 100))
    _save_solid_img(imgs / "avoc_and_banana.jpg", (200, 100))

    il_csv = tmp_path / "image-labels.csv"
    with il_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["ImageID", "Source", "LabelName", "Confidence"])
        w.writerow(["avoc_only", "verification", "/m/01645p", "1"])
        w.writerow(["avoc_and_banana", "verification", "/m/01645p", "1"])
        w.writerow(["avoc_and_banana", "verification", "/m/09qck", "1"])  # distractor fruit -> excluded!

    ann_csv = tmp_path / "bbox.csv"
    with ann_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["ImageID", "LabelName", "XMin", "XMax", "YMin", "YMax", "IsGroupOf", "IsDepiction"])
        w.writerow(["avoc_only", "/m/02xwb", "0.25", "0.75", "0.10", "0.90", "0", "0"])
        w.writerow(["avoc_and_banana", "/m/02xwb", "0.10", "0.50", "0.10", "0.90", "0", "0"])

    out = import_openimages(
        annotations_csv=ann_csv,
        images_dir=imgs,
        out_manifest=tmp_path / "fb.jsonl",
        image_labels_csv=il_csv,
    )
    m = load_detector_manifest(out)
    assert [s.sample_id for s in m.samples] == ["oid-avoc_only"]
    assert m.samples[0].boxes == ((50.0, 10.0, 150.0, 90.0),)


def test_end_to_end_synthetic_train_export_onnx_coreml_parity_and_gate(tmp_path):
    manifest_path = generate_synthetic_detector_dataset(
        tmp_path / "synth",
        positives=12,
        negatives=6,
        width=160,
        height=120,
        seed=11,
    )
    run_dir = train_detector(
        DetectorTrainConfig(
            manifest=str(manifest_path),
            out_dir=str(tmp_path / "run"),
            backbone="tiny_conv",
            input_size=128,
            epochs=2,
            batch_size=6,
            device="cpu",
            seed=11,
            augment=False,
        )
    )
    assert (run_dir / "best.pt").is_file()
    assert (run_dir / "metrics.json").is_file()
    assert (run_dir / "run.json").is_file()

    # Synthetic data cannot export kind="candidate".
    with pytest.raises(ContractError, match="fixture"):
        export_detector_onnx(run_dir, tmp_path / "bad_cand", kind="candidate")

    export_dir = export_detector_onnx(
        run_dir,
        tmp_path / "onnx_export",
        kind="fixture",
        parity_samples=4,
    )
    meta, onnx_path = load_detector_dir(export_dir)
    assert meta["kind"] == "fixture"
    assert meta["outputLayout"] == "cxcywh_conf_1x5xN"

    onnx_model = onnx.load(str(onnx_path))
    assert onnx_model.opset_import[0].version == 17
    parity = json.loads((export_dir / "export_parity.json").read_text(encoding="utf-8"))
    assert parity["pass"] is True
    assert parity["max_abs_diff"] <= 1e-4

    # Core ML export with mock coremltools verifies FLOAT32 ML Program + package hash binding.
    fake_ct = _FakeCoreMLTools()
    cm_dir = export_detector_coreml(
        run_dir,
        tmp_path / "coreml_export",
        kind="fixture",
        onnx_dir=export_dir,
        parity_samples=4,
        coremltools_module=fake_ct,
    )
    cm_meta, _ = load_detector_dir(cm_dir)
    assert cm_meta["coreml"]["packageName"] == DETECTOR_COREML_PACKAGE_FILENAME
    assert cm_meta["coreml"]["precision"] == "float32"
    assert len(fake_ct.calls) == 1
    assert fake_ct.calls[0]["convert_to"] == "mlprogram"
    assert fake_ct.calls[0]["compute_precision"] == "float32"

    # Tampering inside .mlpackage is caught by load_detector_dir.
    (cm_dir / DETECTOR_COREML_PACKAGE_FILENAME / "Data" / "com.apple.CoreML" / "weights" / "weight.bin").write_bytes(
        b"corrupted"
    )
    with pytest.raises(ContractError, match="package"):
        load_detector_dir(cm_dir)

    # Evaluation gate MUST FAIL on synthetic data and display the synthetic banner.
    eval_dir = tmp_path / "eval"
    report = evaluate_detector(export_dir, manifest_path, eval_dir, split="test")
    assert report["synthetic"] is True
    assert report["banner"] == SYNTHETIC_DETECTOR_BANNER
    assert report["gate"]["pass"] is False
    assert (eval_dir / "detector_report.json").is_file()
    assert (eval_dir / "detector_report.md").is_file()

    # Synthetic/fixture detector cannot be released.
    with pytest.raises(ContractError):
        release_detector(export_dir, eval_dir / "detector_report.json", tmp_path / "released_bad")


def test_ap_metrics_gate_and_guarded_release(tmp_path):
    gt = {
        "p1": [(50.0, 50.0, 150.0, 180.0)],
        "p2": [(40.0, 30.0, 160.0, 170.0)],
        "n1": [],
        "n2": [],
    }
    preds = {
        "p1": [Detection(52.0, 48.0, 148.0, 182.0, 0.92)],
        "p2": [Detection(42.0, 32.0, 158.0, 168.0, 0.88)],
        "n1": [],
        "n2": [],
    }
    assert compute_single_class_ap(gt, preds, iou_threshold=0.50) == pytest.approx(1.0)
    m = compute_detector_metrics(
        gt_by_id=gt,
        preds_by_id=preds,
        neg_categories={"p1": None, "p2": None, "n1": "limes", "n2": "hands"},
        confidence_threshold=0.45,
        image_sizes={"p1": (300, 300), "p2": (300, 300), "n1": (300, 300), "n2": (300, 300)},
        crop_padding_fraction=0.12,
    )
    assert m["ap50"] == pytest.approx(1.0)
    assert m["recall"] == pytest.approx(1.0)
    assert m["false_positive_rate_on_non_avocado"] == pytest.approx(0.0)
    assert m["crop_containment_rate"] == pytest.approx(1.0)

    # Gate passes ONLY when every criterion clears thresholds on real non-synthetic data.
    gate_cfg = load_detector_gate_config()
    passing_metrics = {
        **m,
        "positive_images": 60,
        "negative_images": 60,
        "ap50": 0.91,
        "recall": 0.94,
        "false_positive_rate_on_non_avocado": 0.02,
    }
    passed = check_detector_gate(
        metrics=passing_metrics,
        latency_ms={"mean_ms": 22.5},
        onnx_parity={"pass": True, "max_abs_diff": 2e-6},
        synthetic=False,
        phone_positive_images=60,
        gate_cfg=gate_cfg,
    )
    assert passed["pass"] is True

    # High FPR on non-avocados fails gate.
    high_fpr = check_detector_gate(
        metrics={**passing_metrics, "false_positive_rate_on_non_avocado": 0.12},
        latency_ms={"mean_ms": 22.5},
        onnx_parity={"pass": True, "max_abs_diff": 2e-6},
        synthetic=False,
        phone_positive_images=60,
        gate_cfg=gate_cfg,
    )
    assert high_fpr["pass"] is False

    # Guarded release promotes a candidate iff sha256 matches and gate passed on real data.
    cand_dir = tmp_path / "cand"
    cand_dir.mkdir()
    onnx_path = _write_dummy_onnx(cand_dir / "detector.onnx")
    meta = build_detector_metadata(
        model_id="ripecheck-avocado-detector",
        model_version="1.0.0",
        kind="candidate",
        onnx_path=onnx_path,
    )
    write_detector_metadata(meta, cand_dir)

    report_path = tmp_path / "passing_report.json"
    report_path.write_text(
        json.dumps(
            {
                "synthetic": False,
                "dataset": "phone-field-v1 sha256:" + "a" * 64,
                "model": {"sha256": sha256_file(onnx_path)},
                "metrics": passing_metrics,
                "gate": passed,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    rel_dir = release_detector(cand_dir, report_path, tmp_path / "released", model_version="1.0.1")
    rel_meta, _ = load_detector_dir(rel_dir)
    assert rel_meta["kind"] == "released"
    assert rel_meta["modelVersion"] == "1.0.1"
    assert rel_meta["evaluation"]["status"] == "passed"
    assert rel_meta["evaluation"]["map50"] == pytest.approx(0.91)

    # Mismatched sha256 in report is rejected.
    bad_report = tmp_path / "wrong_sha.json"
    bad_report.write_text(
        json.dumps(
            {
                "synthetic": False,
                "dataset": "phone-field-v1",
                "model": {"sha256": "0" * 64},
                "metrics": passing_metrics,
                "gate": passed,
            }
        )
        + "\n",
        encoding="utf-8",
    )
    with pytest.raises(ContractError, match="sha256"):
        release_detector(cand_dir, bad_report, tmp_path / "released_bad_sha")


def test_detector_cli_golden_and_synth_smoke(tmp_path):
    golden_out = tmp_path / "detector-geometry-v1.json"
    assert main(["detector", "golden", "--out", str(golden_out)]) == 0
    assert golden_out.is_file()

    synth_dir = tmp_path / "cli_synth"
    assert main(["detector", "synth-data", "--out", str(synth_dir), "--positives", "6", "--negatives", "4"]) == 0
    assert (synth_dir / "detector_manifest.jsonl").is_file()


def test_box_iou_edge_cases():
    assert box_iou((0, 0, 10, 10), (0, 0, 10, 10)) == pytest.approx(1.0)
    assert box_iou((0, 0, 10, 10), (20, 20, 30, 30)) == pytest.approx(0.0)
    assert box_iou((0, 0, 0, 0), (0, 0, 0, 0)) == pytest.approx(0.0)
