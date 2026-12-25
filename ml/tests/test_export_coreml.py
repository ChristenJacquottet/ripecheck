"""Unit tests for Core ML export: strict v1 model.json + coreml.json sidecar, deterministic hashing, and ONNX parity."""

from __future__ import annotations

import builtins
import hashlib
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from ripecheck_ml import export_coreml as ec
from ripecheck_ml import golden
from ripecheck_ml.cli import main
from ripecheck_ml.contract import ContractError, load_model_dir, sha256_file
from ripecheck_ml.contract import problems as v1_problems
from ripecheck_ml.manifest import assign_splits, load_manifest, write_manifest
from ripecheck_ml.preprocess import PreprocessSpec, golden_pattern, preprocess
from ripecheck_ml.synthetic import generate

CLASSES = [
    {"id": "firm", "label": "Firm", "description": "Needs 3 or more days."},
    {"id": "breaking", "label": "Nearly ready", "description": "1 to 3 days."},
    {"id": "ready", "label": "Ready", "description": "Inside eating window."},
    {"id": "overripe", "label": "Past ready", "description": "Past eating window."},
]


def _make_fake_mlpackage(path: Path, payload: bytes = b"fake-coreml-weights") -> Path:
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


class _FakeMLModel:
    def __init__(self, traced, *, output_name: str, perturb: float = 0.0):
        self._traced = traced
        self._output_name = output_name
        self._perturb = perturb
        self.short_description = ""
        self.version = ""
        self.author = ""
        self.license = ""
        self.user_defined_metadata: dict[str, str] = {}

    def save(self, path: str) -> None:
        dest = Path(path)
        _make_fake_mlpackage(dest, payload=b"weights-float32")
        (dest / "metadata.json").write_text(
            json.dumps(
                {
                    "short_description": self.short_description,
                    "version": self.version,
                    "user_defined_metadata": self.user_defined_metadata,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )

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
    """Minimal stand-in for coremltools>=8.0 recording convert() arguments and executing traced PyTorch."""

    def __init__(self, *, perturb: float = 0.0, simulate_platform_error: bool = False):
        self.TensorType = _FakeTensorType
        self.target = SimpleNamespace(iOS15="iOS15", iOS16="iOS16", iOS17="iOS17", macOS13="macOS13")
        self.precision = SimpleNamespace(FLOAT16="float16", FLOAT32="float32")
        self.models = SimpleNamespace(MLModel=type("RealMLModelPlaceholder", (), {}))
        self.calls: list[dict] = []
        self._perturb = perturb
        self._simulate_platform_error = simulate_platform_error

    def convert(self, model, **kwargs):
        self.calls.append({"model": model, **kwargs})
        output_name = kwargs["outputs"][0].name
        fake = _FakeMLModel(model, output_name=output_name, perturb=self._perturb)
        if self._simulate_platform_error:

            def _no_predict(_inputs):
                raise RuntimeError("Model prediction is only supported on macOS")

            fake.predict = _no_predict
        return fake


def _make_dummy_run(
    tmp_path: Path,
    *,
    input_size: int = 224,
    temperature: float | None = 0.7949842482283117,
    synthetic: bool = True,
) -> tuple[Path, Path]:
    import torch

    from ripecheck_ml.train import IMAGENET_MEAN, IMAGENET_STD, build_model

    data_dir = tmp_path / "data"
    generate(data_dir, fruits=8, shots=2, width=160, height=120, seed=11)
    if not synthetic:
        card = data_dir / "DATASET_CARD.md"
        card.write_text("# Fixture card\n\nsynthetic: false\n", encoding="utf-8")
        m_path = data_dir / "manifest.csv"
        m_path.write_text(m_path.read_text(encoding="utf-8").replace(",synthetic,", ",field-phone,"), encoding="utf-8")
    manifest = assign_splits(load_manifest(data_dir / "manifest.csv"), (0.5, 0.25, 0.25), "coreml-test")
    split_path = write_manifest(manifest, data_dir / "manifest.split.csv")

    torch.manual_seed(42)
    model = build_model(len(CLASSES), pretrained=False, backbone="mobilenet_v3_small")
    model.eval()

    run_dir = tmp_path / "run"
    run_dir.mkdir(parents=True, exist_ok=True)
    torch.save(
        {
            "state_dict": model.state_dict(),
            "classes": CLASSES,
            "input_size": input_size,
            "mean": IMAGENET_MEAN,
            "std": IMAGENET_STD,
            "task": "ripeness-stage-v1",
            "backbone": "mobilenet_v3_small",
        },
        run_dir / "best.pt",
    )
    (run_dir / "run.json").write_text(
        json.dumps(
            {
                "git_sha": "0123456789abcdef",
                "manifest": str(split_path.resolve()),
                "manifest_sha256": sha256_file(split_path),
                "label_task": "ripeness-stage-v1",
                "classes": CLASSES,
                "backbone": "mobilenet_v3_small",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    if temperature is not None:
        (run_dir / "calibration.json").write_text(
            json.dumps({"temperature": temperature, "n_val": 4}, indent=2) + "\n",
            encoding="utf-8",
        )
    return run_dir, split_path


# --------------------------------------------------------------------------- deterministic package hashing & sidecar


def test_package_sha256_matches_sorted_utf8_manifest_spec_and_rejects_junk_and_symlinks(tmp_path, monkeypatch):
    pkg = _make_fake_mlpackage(tmp_path / ec.COREML_PACKAGE_FILENAME)
    extra = pkg / "Data" / "com.apple.CoreML" / "model.mlmodel"
    extra.write_bytes(b"mlmodel-proto")

    got_sha, got_bytes, got_files = ec.hash_mlpackage(pkg)

    # Independently compute SHA-256 of `<lowercase_sha256>  <rel_posix_path>\n` sorted by UTF-8 path bytes.
    rel_files = sorted(
        (p.relative_to(pkg).as_posix() for p in pkg.rglob("*") if p.is_file()),
        key=lambda rel: rel.encode("utf-8"),
    )
    lines = "".join(f"{sha256_file(pkg / rel)}  {rel}\n" for rel in rel_files)
    expected_sha = hashlib.sha256(lines.encode("utf-8")).hexdigest()
    expected_bytes = sum((pkg / rel).stat().st_size for rel in rel_files)
    assert got_sha == expected_sha
    assert got_bytes == expected_bytes
    assert got_files == len(rel_files)

    # Reject hidden/dot files and directories (.DS_Store, ._*, arbitrary dotfiles, hidden subdirs).
    for bad_rel in (".DS_Store", "._weight.bin", ".gitkeep", ".hidden_dir/secret.bin"):
        junk = pkg / bad_rel
        junk.parent.mkdir(parents=True, exist_ok=True)
        junk.write_bytes(b"junk")
        with pytest.raises(ContractError, match="hidden or unexpected file"):
            ec.hash_mlpackage(pkg)
        junk.unlink()
        if junk.parent != pkg:
            junk.parent.rmdir()

    # Reject symlinks inside the package (tested cleanly via scandir wrapper so it runs on Windows too).
    real_scandir = ec.os.scandir

    class _SymlinkEntry:
        name = "link.bin"
        path = str(pkg / "link.bin")

        def is_symlink(self) -> bool:
            return True

        def is_dir(self, *, follow_symlinks: bool = True) -> bool:
            return False

        def is_file(self, *, follow_symlinks: bool = True) -> bool:
            return False

    class _FakeScandirCtx:
        def __init__(self, target):
            self._inner = real_scandir(target)
            self._root = Path(target) == pkg

        def __enter__(self):
            entries = list(self._inner.__enter__())
            if self._root:
                entries.append(_SymlinkEntry())
            return iter(entries)

        def __exit__(self, *exc):
            return self._inner.__exit__(*exc)

    monkeypatch.setattr(ec.os, "scandir", lambda p: _FakeScandirCtx(p))
    with pytest.raises(ContractError, match="symlink rejected"):
        ec.hash_mlpackage(pkg)


def test_golden_coreml_sidecar_fixture_exact_keys_and_strict_no_unknown_keys():
    """Golden fixture test verifying the unified 17-key ripecheck-coreml-v1 schema."""
    expected_keys = {
        "schemaVersion",
        "modelId",
        "modelVersion",
        "modelJsonSha256",
        "onnxSha256",
        "checkpointSha256",
        "packageName",
        "packageSha256",
        "packageBytes",
        "fileCount",
        "precision",
        "inputName",
        "inputShape",
        "outputName",
        "classes",
        "parityReportSha256",
        "releaseReportSha256",
    }
    golden_sidecar = {
        "schemaVersion": "ripecheck-coreml-v1",
        "modelId": "ripecheck-stage",
        "modelVersion": "0.2.0",
        "modelJsonSha256": "1" * 64,
        "onnxSha256": "2" * 64,
        "checkpointSha256": "3" * 64,
        "packageName": "RipeCheck.mlpackage",
        "packageSha256": "4" * 64,
        "packageBytes": 4096,
        "fileCount": 3,
        "precision": "float32",
        "inputName": "input",
        "inputShape": [1, 3, 224, 224],
        "outputName": "logits",
        "classes": ["firm", "breaking", "ready", "overripe"],
        "parityReportSha256": "5" * 64,
        "releaseReportSha256": None,
    }
    assert set(golden_sidecar.keys()) == expected_keys
    assert len(golden_sidecar) == 17
    assert ec.sidecar_problems(golden_sidecar) == []

    # Nullable sha256 keys (checkpointSha256, parityReportSha256, releaseReportSha256) may all be null.
    nullable_ok = {
        **golden_sidecar,
        "checkpointSha256": None,
        "parityReportSha256": None,
        "releaseReportSha256": None,
    }
    assert ec.sidecar_problems(nullable_ok) == []

    # Strict no-unknown-keys validation rejects legacy/extra keys.
    for extra_key in (
        "version",
        "packagePath",
        "packageTotalBytes",
        "minimumDeploymentTarget",
        "evaluationReportSha256",
        "computeUnits",
        "unknownExtra",
    ):
        problems = ec.sidecar_problems({**golden_sidecar, extra_key: "x"})
        assert any("unexpected keys" in p and extra_key in p for p in problems), extra_key

    # Reject missing keys, wrong schemaVersion, compiled .mlmodelc, non-float32, bad fileCount.
    without_file_count = {k: v for k, v in golden_sidecar.items() if k != "fileCount"}
    assert any("missing required keys" in p and "fileCount" in p for p in ec.sidecar_problems(without_file_count))
    assert any("schemaVersion" in p for p in ec.sidecar_problems({**golden_sidecar, "schemaVersion": 1}))
    assert any("packageName" in p for p in ec.sidecar_problems({**golden_sidecar, "packageName": "RipeCheck.mlmodelc"}))
    assert any(
        "packageName" in p for p in ec.sidecar_problems({**golden_sidecar, "packageName": "../RipeCheck.mlpackage"})
    )
    assert any("fileCount" in p for p in ec.sidecar_problems({**golden_sidecar, "fileCount": 0}))
    assert any("fileCount" in p for p in ec.sidecar_problems({**golden_sidecar, "fileCount": True}))


def test_sidecar_validation_rejects_non_float32_and_extra_keys(tmp_path):
    pkg = _make_fake_mlpackage(tmp_path / ec.COREML_PACKAGE_FILENAME)
    model_json = tmp_path / "model.json"
    model_json.write_bytes(b'{\n  "modelId": "ripecheck-stage"\n}\n')
    fake_onnx_meta = {
        "modelId": "ripecheck-stage",
        "version": "0.2.0",
        "file": {"path": "model.onnx", "sha256": "a" * 64, "bytes": 1024},
        "input": {"name": "input", "channels": 3, "width": 224, "height": 224},
        "output": {"name": "logits", "type": "logits", "temperature": 1.0},
        "classes": CLASSES,
    }
    sidecar = ec.build_coreml_sidecar(
        model_json_path=model_json,
        onnx_meta=fake_onnx_meta,
        checkpoint_sha256="b" * 64,
        mlpackage_path=pkg,
    )
    assert ec.sidecar_problems(sidecar) == []
    assert set(sidecar) == ec.SIDECAR_EXACT_KEYS
    assert sidecar["schemaVersion"] == "ripecheck-coreml-v1"
    assert sidecar["modelVersion"] == "0.2.0"
    assert sidecar["packageName"] == "RipeCheck.mlpackage"
    assert sidecar["modelJsonSha256"] == hashlib.sha256(model_json.read_bytes()).hexdigest()
    assert sidecar["fileCount"] == 2
    assert sidecar["packageBytes"] > 0
    assert sidecar["classes"] == ["firm", "breaking", "ready", "overripe"]
    assert sidecar["precision"] == "float32"
    assert sidecar["inputName"] == "input"
    assert sidecar["outputName"] == "logits"
    assert sidecar["releaseReportSha256"] is None

    assert any("precision" in p for p in ec.sidecar_problems({**sidecar, "precision": "float16"}))
    assert any("outputName" in p for p in ec.sidecar_problems({**sidecar, "outputName": "probabilities"}))
    assert any("unexpected keys" in p for p in ec.sidecar_problems({**sidecar, "extra": True}))


def test_import_coremltools_guard_reports_clear_install_hint(monkeypatch):
    real_import = builtins.__import__

    def _blocked_import(name, *args, **kwargs):
        if name == "coremltools" or name.startswith("coremltools."):
            raise ImportError("No module named 'coremltools'")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _blocked_import)
    monkeypatch.delitem(sys.modules, "coremltools", raising=False)
    with pytest.raises(ec.CoreMLExportError, match="uv sync --extra cpu --extra coreml"):
        ec.import_coremltools()


# --------------------------------------------------------------------------- golden vector & ONNX parity tests


def test_golden_vectors_align_with_coreml_float32_input_and_raw_logits_wrapper():
    torch = pytest.importorskip("torch")
    from ripecheck_ml.train import build_model

    committed = json.loads(golden.GOLDEN_PATH.read_text(encoding="utf-8"))
    assert committed["preprocessing"] == "ripecheck-preprocess-v1"

    torch.manual_seed(7)
    model = build_model(len(CLASSES), pretrained=False, backbone="mobilenet_v3_small")
    model.eval()
    wrapper = ec.build_logits_wrapper(model)

    tested_224 = 0
    for case in committed["cases"]:
        img = golden_pattern(case["image"]["width"], case["image"]["height"])
        spec = PreprocessSpec.from_mapping(case["spec"])
        tensor = preprocess(img, case["crop"], spec)
        assert tensor.dtype == np.float32
        assert tensor.shape == (3, spec.height, spec.width)

        flat = tensor.reshape(-1)
        assert flat.size == case["expected"]["length"]
        np.testing.assert_allclose(
            [float(tensor[c].astype(np.float64).sum()) for c in range(3)],
            case["expected"]["sum_per_channel"],
            atol=committed["tolerance"],
        )
        for sample in case["expected"]["samples"]:
            assert float(flat[sample["index"]]) == pytest.approx(sample["value"], abs=committed["tolerance"])

        if (spec.height, spec.width) == (224, 224):
            tested_224 += 1
            batch = tensor[None]
            assert batch.shape == (1, 3, 224, 224)
            with torch.no_grad():
                direct = model(torch.from_numpy(batch)).numpy()
                wrapped = wrapper(torch.from_numpy(batch)).numpy()
            # Wrapper emits raw logits identically to model (no embedded softmax).
            assert wrapped.shape == (1, 4)
            np.testing.assert_array_equal(wrapped, direct)

    assert tested_224 >= 4


def test_export_coreml_keeps_strict_v1_model_json_and_binds_coreml_sidecar(tmp_path):
    pytest.importorskip("torch")
    from ripecheck_ml.export import export_run

    run_dir, _ = _make_dummy_run(tmp_path, input_size=224, temperature=0.7949842482283117, synthetic=False)
    onnx_dir = export_run(run_dir, tmp_path / "onnx", kind="candidate", version="0.2.0", parity_samples=4)

    fake_ct = _FakeCoreMLTools()
    out_dir = tmp_path / "bundle"
    ec.export_coreml(
        run_dir,
        out_dir,
        kind="candidate",
        version="0.2.0",
        precision="float32",
        deployment_target="iOS16",
        parity_samples=4,
        onnx_dir=onnx_dir,
        coremltools_module=fake_ct,
    )

    # Confirm ct.convert received ML Program FLOAT32 + explicit float32 TensorType I/O, no ImageType.
    assert len(fake_ct.calls) == 1
    call = fake_ct.calls[0]
    assert call["source"] == "pytorch"
    assert call["convert_to"] == "mlprogram"
    assert call["minimum_deployment_target"] == "iOS16"
    assert call["compute_precision"] == "float32"
    assert len(call["inputs"]) == 1
    assert call["inputs"][0].name == "input"
    assert call["inputs"][0].shape == (1, 3, 224, 224)
    assert call["inputs"][0].dtype == np.float32
    assert len(call["outputs"]) == 1
    assert call["outputs"][0].name == "logits"
    assert call["outputs"][0].dtype == np.float32

    # Confirm model.json stayed strictly v1 (no extra keys, .onnx filename intact).
    raw_model_json = json.loads((out_dir / "model.json").read_text(encoding="utf-8"))
    assert v1_problems(raw_model_json) == []
    assert "coreml" not in raw_model_json
    assert raw_model_json["file"]["path"] == "model.onnx"
    assert (out_dir / "model.json").read_bytes() == (onnx_dir / "model.json").read_bytes()

    # Confirm coreml.json sidecar cryptographically binds every artifact with exact unified keys.
    onnx_meta, sidecar, pkg_path = ec.load_coreml_dir(out_dir)
    assert set(sidecar) == ec.SIDECAR_EXACT_KEYS
    assert pkg_path.name == "RipeCheck.mlpackage"
    assert sidecar["schemaVersion"] == "ripecheck-coreml-v1"
    assert sidecar["modelId"] == onnx_meta["modelId"]
    assert sidecar["modelVersion"] == "0.2.0"
    assert sidecar["packageName"] == "RipeCheck.mlpackage"
    assert sidecar["modelJsonSha256"] == sha256_file(out_dir / "model.json")
    assert sidecar["onnxSha256"] == onnx_meta["file"]["sha256"]
    assert sidecar["checkpointSha256"] == sha256_file(run_dir / "best.pt")
    assert sidecar["fileCount"] == 3
    assert sidecar["packageBytes"] > 0
    assert sidecar["precision"] == "float32"
    assert sidecar["inputName"] == "input"
    assert sidecar["outputName"] == "logits"
    assert sidecar["classes"] == ["firm", "breaking", "ready", "overripe"]
    assert sidecar["parityReportSha256"] == sha256_file(out_dir / ec.COREML_PARITY_FILENAME)
    assert sidecar["releaseReportSha256"] is None

    parity = json.loads((out_dir / ec.COREML_PARITY_FILENAME).read_text(encoding="utf-8"))
    assert parity["traced_onnx_parity"]["pass"] is True
    assert parity["traced_onnx_parity"]["max_abs_prob_diff"] <= 1e-4
    assert parity["traced_onnx_parity"]["argmax_agreement"] == 1.0
    assert parity["traced_onnx_parity"]["status_agreement"] == 1.0
    assert parity["coreml_runtime_parity"]["pass"] is True
    assert parity["coreml_runtime_parity"]["max_abs_prob_diff"] <= 1e-4
    assert parity["coreml_runtime_parity"]["argmax_agreement"] == 1.0
    assert parity["coreml_runtime_parity"]["status_agreement"] == 1.0

    # Even a whitespace-only raw-byte edit to model.json is detected by modelJsonSha256.
    orig_model_json = (out_dir / "model.json").read_bytes()
    (out_dir / "model.json").write_bytes(orig_model_json + b"\n")
    with pytest.raises(ContractError, match="modelJsonSha256"):
        ec.load_coreml_dir(out_dir)
    (out_dir / "model.json").write_bytes(orig_model_json)

    # Tampering with RipeCheck.mlpackage is detected immediately.
    (pkg_path / "Data" / "com.apple.CoreML" / "weights" / "weight.bin").write_bytes(b"corrupted")
    with pytest.raises(ContractError, match="mismatch"):
        ec.load_coreml_dir(out_dir)


def test_export_coreml_validates_manifest_hash_and_never_falls_back_to_test_split(tmp_path, monkeypatch):
    pytest.importorskip("torch")
    from ripecheck_ml.export import export_run

    run_dir, split_path = _make_dummy_run(tmp_path, input_size=64, temperature=1.0, synthetic=True)
    onnx_dir = export_run(run_dir, tmp_path / "onnx", kind="smoke", parity_samples=2)
    fake_ct = _FakeCoreMLTools()

    # 1. Tampering with manifest (or supplying a mismatched manifest) fails BEFORE reading samples.
    opened_paths: list[Path] = []
    real_load = ec.load_image_srgb

    def _spy_load(p: str | Path):
        opened_paths.append(Path(p))
        return real_load(p)

    monkeypatch.setattr(ec, "load_image_srgb", _spy_load)

    alt_manifest = split_path.with_name("manifest.tampered.csv")
    alt_manifest.write_bytes(split_path.read_bytes() + b"\n")
    with pytest.raises(ContractError, match="manifest sha256 mismatch"):
        ec.export_coreml(
            run_dir,
            tmp_path / "bad-hash",
            kind="smoke",
            onnx_dir=onnx_dir,
            manifest_path=alt_manifest,
            coremltools_module=fake_ct,
        )
    assert opened_paths == []

    # 2. A manifest with zero val samples (only train + test) MUST raise and NEVER touch test photos.
    manifest_no_val = load_manifest(split_path)
    for sample in manifest_no_val.samples:
        if sample.split == "val":
            sample.split = "test"
    no_val_path = write_manifest(manifest_no_val, split_path.with_name("manifest.no_val.csv"))
    run_info = json.loads((run_dir / "run.json").read_text(encoding="utf-8"))
    run_info["manifest"] = str(no_val_path.resolve())
    run_info["manifest_sha256"] = sha256_file(no_val_path)
    (run_dir / "run.json").write_text(json.dumps(run_info, indent=2) + "\n", encoding="utf-8")

    with pytest.raises(ContractError, match="requires validation samples"):
        ec.export_coreml(
            run_dir,
            tmp_path / "no-val",
            kind="smoke",
            onnx_dir=onnx_dir,
            coremltools_module=fake_ct,
        )
    assert opened_paths == []
    assert not (tmp_path / "no-val" / ec.COREML_SIDECAR_FILENAME).exists()


def test_export_coreml_standalone_generates_onnx_and_enforces_guards(tmp_path):
    pytest.importorskip("torch")

    run_dir, _ = _make_dummy_run(tmp_path, input_size=64, temperature=1.0, synthetic=True)
    fake_ct = _FakeCoreMLTools()

    with pytest.raises(ContractError, match="synthetic dataset can only produce a 'smoke' model"):
        ec.export_coreml(run_dir, tmp_path / "nope", kind="candidate", coremltools_module=fake_ct)

    with pytest.raises(ContractError, match="only produces kind 'smoke' or 'candidate'"):
        ec.export_coreml(run_dir, tmp_path / "nope2", kind="released", coremltools_module=fake_ct)

    with pytest.raises(ec.CoreMLExportError, match="float32"):
        ec.export_coreml(run_dir, tmp_path / "nope3", kind="smoke", precision="float16", coremltools_module=fake_ct)

    # Standalone smoke export (no --onnx-dir) automatically produces strict v1 model.json + model.onnx + coreml.json.
    out_dir = ec.export_coreml(
        run_dir, tmp_path / "smoke-out", kind="smoke", parity_samples=2, coremltools_module=fake_ct
    )
    meta, _ = load_model_dir(out_dir)
    assert meta["kind"] == "smoke"
    _, sidecar, _ = ec.load_coreml_dir(out_dir)
    assert sidecar["inputShape"] == [1, 3, 64, 64]

    # Perturbed Core ML output fails parity and does NOT leave behind a coreml.json sidecar.
    bad_dir = tmp_path / "bad-parity"
    with pytest.raises(ContractError, match="Core ML↔ONNX runtime parity failed"):
        ec.export_coreml(
            run_dir,
            bad_dir,
            kind="smoke",
            parity_samples=2,
            onnx_dir=out_dir,
            coremltools_module=_FakeCoreMLTools(perturb=2.0),
        )
    assert not (bad_dir / ec.COREML_SIDECAR_FILENAME).exists()


def test_verify_logits_onnx_parity_detects_status_mismatch(tmp_path):
    pytest.importorskip("torch")
    from ripecheck_ml.export import export_run

    run_dir, _ = _make_dummy_run(tmp_path, input_size=64, temperature=1.0, synthetic=True)
    onnx_dir = export_run(run_dir, tmp_path / "onnx", kind="smoke", min_confidence=0.6, parity_samples=2)
    x = np.zeros((1, 3, 64, 64), dtype=np.float32)

    # Strongly peaking class 0 changes both probability and uncertain/evaluation-result status.
    rep = ec.verify_logits_onnx_parity(lambda _x: np.array([[5.0, -5.0, -5.0, -5.0]], dtype=np.float32), onnx_dir, [x])
    assert rep["pass"] is False
    assert rep["max_abs_prob_diff"] > 1e-4


def test_export_coreml_records_not_run_honestly_when_runtime_predict_unavailable(tmp_path, monkeypatch):
    pytest.importorskip("torch")

    run_dir, _ = _make_dummy_run(tmp_path, input_size=64, temperature=1.2, synthetic=True)
    fake_ct = _FakeCoreMLTools(simulate_platform_error=True)
    monkeypatch.setattr(ec.sys, "platform", "linux")

    out_dir = ec.export_coreml(
        run_dir,
        tmp_path / "linux-export",
        kind="smoke",
        parity_samples=2,
        coremltools_module=fake_ct,
    )
    parity = json.loads((out_dir / ec.COREML_PARITY_FILENAME).read_text(encoding="utf-8"))
    assert parity["traced_onnx_parity"]["pass"] is True
    assert parity["coreml_runtime_parity"]["status"] == "not-run"
    assert parity["coreml_runtime_parity"]["pass"] is None


def test_cli_export_coreml_exits_cleanly_when_coremltools_missing(tmp_path, monkeypatch, capsys):
    pytest.importorskip("torch")

    run_dir, _ = _make_dummy_run(tmp_path, input_size=64, temperature=None, synthetic=True)
    monkeypatch.setattr(
        ec,
        "import_coremltools",
        lambda: (_ for _ in ()).throw(ec.CoreMLExportError("coremltools not installed")),
    )
    code = main(["export-coreml", "--run", str(run_dir), "--out", str(tmp_path / "out"), "--kind", "smoke"])
    assert code == 1
    assert "coremltools not installed" in capsys.readouterr().err


def test_real_coremltools_conversion_when_installed(tmp_path):
    pytest.importorskip("torch")
    pytest.importorskip("coremltools")

    run_dir, _ = _make_dummy_run(tmp_path, input_size=64, temperature=0.85, synthetic=True)
    out_dir = ec.export_coreml(
        run_dir,
        tmp_path / "real-coreml",
        kind="smoke",
        precision="float32",
        deployment_target="iOS16",
        parity_samples=2,
    )
    _, sidecar, pkg = ec.load_coreml_dir(out_dir)
    assert pkg.is_dir()
    assert pkg.name == "RipeCheck.mlpackage"
    assert sidecar["schemaVersion"] == "ripecheck-coreml-v1"
    assert sidecar["packageName"] == "RipeCheck.mlpackage"
    assert sidecar["precision"] == "float32"
    assert sidecar["fileCount"] > 0
