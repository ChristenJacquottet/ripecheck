import CoreML
import Foundation
import XCTest
@testable import RipeCheckCore

private final class MockCoreMLSession: CoreMLModelSession, @unchecked Sendable {
    let inputDescriptors: [CoreMLTensorDescriptor]
    let outputNames: [String]
    let handler: @Sendable (String, [Float], [Int], String) throws -> CoreMLOutputTensor

    init(
        inputDescriptors: [CoreMLTensorDescriptor],
        outputNames: [String],
        handler: @escaping @Sendable (String, [Float], [Int], String) throws -> CoreMLOutputTensor
    ) {
        self.inputDescriptors = inputDescriptors
        self.outputNames = outputNames
        self.handler = handler
    }

    func predict(inputName: String, tensor: [Float], shape: [Int], outputName: String) throws -> CoreMLOutputTensor {
        try handler(inputName, tensor, shape, outputName)
    }
}

private final class RecordingCoreMLLoader: CoreMLSessionLoader, @unchecked Sendable {
    private let lock = NSLock()
    private(set) var loadCallCount: Int = 0
    private(set) var lastComputeUnits: MLComputeUnits?
    let session: any CoreMLModelSession

    init(session: any CoreMLModelSession) {
        self.session = session
    }

    func loadSession(at modelURL: URL, computeUnits: MLComputeUnits) throws -> any CoreMLModelSession {
        lock.withLock {
            loadCallCount += 1
            lastComputeUnits = computeUnits
        }
        return session
    }
}

final class InferenceEngineTests: XCTestCase {
    private func sampleImage(r: UInt8, g: UInt8, b: UInt8, size: Int = 224) -> RGBAImage {
        var data = [UInt8](repeating: 0, count: size * size * 4)
        for i in 0..<(size * size) {
            data[i * 4] = r
            data[i * 4 + 1] = g
            data[i * 4 + 2] = b
            data[i * 4 + 3] = 255
        }
        return RGBAImage(width: size, height: size, data: data)
    }

    private func makeModelDirectory(
        kind: ModelKind = .candidate,
        evalStatus: EvaluationStatus = .notEvaluated,
        report: String? = nil,
        outputType: ModelOutputType = .logits,
        temperature: Double = 1.0,
        minConfidence: Double = 0.65,
        corruptPackageChecksum: Bool = false,
        corruptModelJsonChecksum: Bool = false,
        injectSymlink: Bool = false,
        omitSidecar: Bool = false
    ) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("rc-model-\(UUID().uuidString)")
        let packageName = "RipeCheck.mlpackage"
        let packageDir = dir.appendingPathComponent(packageName)
        try FileManager.default.createDirectory(at: packageDir.appendingPathComponent("Data"), withIntermediateDirectories: true)

        try Data("{\"root\":\"model.mlmodel\"}".utf8).write(to: packageDir.appendingPathComponent("Manifest.json"))
        try Data("mock-coreml-weights".utf8).write(to: packageDir.appendingPathComponent("Data/weights.bin"))

        let pkgDigest = try ChecksumUtility.digestForMLPackage(at: packageDir)
        if injectSymlink {
            try FileManager.default.createSymbolicLink(
                at: packageDir.appendingPathComponent("symlink"),
                withDestinationURL: packageDir.appendingPathComponent("Manifest.json")
            )
        }

        let onnxSha = "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90"
        let meta = ModelMetadata(
            schemaVersion: 1,
            modelId: "ripecheck-hass-test",
            version: "0.2.0",
            kind: kind,
            task: "ripeness-stage-v1",
            createdAt: "2026-11-04T00:00:00Z",
            file: ModelFileSpec(path: "model.onnx", sha256: onnxSha, bytes: 4096),
            input: ModelInputSpec(
                name: "input",
                layout: "NCHW",
                width: 224,
                height: 224,
                channels: 3,
                colorSpace: "srgb",
                preprocessing: PreprocessV1.identifier,
                mean: [0.485, 0.456, 0.406],
                std: [0.229, 0.224, 0.225]
            ),
            output: ModelOutputSpec(name: "logits", type: outputType, temperature: temperature),
            classes: [
                ClassSpec(id: "firm", label: "Firm", description: "Unripe"),
                ClassSpec(id: "breaking", label: "Breaking", description: "Almost ready"),
                ClassSpec(id: "ready", label: "Ready", description: "Ready to eat"),
                ClassSpec(id: "overripe", label: "Overripe", description: "Past its best"),
            ],
            decision: DecisionSpec(minConfidence: minConfidence, calibrated: true),
            provenance: ProvenanceSpec(dataset: "test", dataCard: nil, trainingRun: nil, notes: "Unit test"),
            evaluation: EvaluationSpec(status: evalStatus, report: report, testSet: nil, summary: nil)
        )

        let encoder = JSONEncoder()
        let modelJsonBytes = try encoder.encode(meta)
        try modelJsonBytes.write(to: dir.appendingPathComponent("model.json"))
        let modelJsonSha = ChecksumUtility.sha256Hex(of: modelJsonBytes)

        if !omitSidecar {
            let sidecar = CoreMLSidecarMetadata(
                modelId: meta.modelId,
                modelVersion: meta.version,
                modelJsonSha256: corruptModelJsonChecksum ? String(repeating: "f", count: 64) : modelJsonSha,
                onnxSha256: onnxSha,
                checkpointSha256: String(repeating: "b", count: 64),
                packageName: packageName,
                packageSha256: corruptPackageChecksum ? String(repeating: "0", count: 64) : pkgDigest.sha256Hex,
                packageBytes: pkgDigest.byteCount,
                fileCount: pkgDigest.fileCount,
                precision: "float32",
                inputName: "input",
                inputShape: [1, 3, 224, 224],
                outputName: "logits",
                classes: meta.classes.map(\.id),
                parityReportSha256: nil,
                releaseReportSha256: nil
            )
            try encoder.encode(sidecar).write(to: dir.appendingPathComponent("coreml.json"))
        }
        return dir
    }

    func testStandardModeWithoutActiveModelReturnsUnavailableNeverGuesses() async {
        let engine = CoreMLInferenceEngine.load(from: nil, mode: .local)
        let img = sampleImage(r: 80, g: 130, b: 50)
        let outcome = await engine.analyze(image: img, crop: CropRect(x: 0, y: 0, width: 224, height: 224))

        guard case .unavailable(let reason, _) = outcome else {
            return XCTFail("Expected unavailable outcome when no model is installed, got \(outcome)")
        }
        XCTAssertEqual(reason, .noModel)

        let plain = PlainResult.make(from: outcome)
        XCTAssertEqual(plain.headline, "RipeCheck doesn't rate ripeness")
        XCTAssertNil(plain.provenanceBadge)
    }

    func testStandardModeRefusesCandidateModelBeforeCompile() async throws {
        let dir = try makeModelDirectory(kind: .candidate)
        defer { try? FileManager.default.removeItem(at: dir) }

        let session = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0.1, 0.2, 5.0, 0.1])
        }
        let loader = RecordingCoreMLLoader(session: session)

        let engine = CoreMLInferenceEngine.load(from: dir, mode: .local, sessionLoader: loader)
        XCTAssertEqual(loader.loadCallCount, 0, "Core ML compile/load must NOT run for unpermitted models")
        let outcome = await engine.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason, _) = outcome else {
            return XCTFail("Standard mode must refuse unvalidated candidate model, got \(outcome)")
        }
        XCTAssertEqual(reason, .modelNotPermitted)
    }

    func testBadPackageChecksumAndSymlinkBlockCompileAndReturnUnavailable() async throws {
        let badHashDir = try makeModelDirectory(kind: .candidate, corruptPackageChecksum: true)
        defer { try? FileManager.default.removeItem(at: badHashDir) }

        let session = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0, 0, 5, 0])
        }
        let badHashLoader = RecordingCoreMLLoader(session: session)
        let engine1 = CoreMLInferenceEngine.load(from: badHashDir, mode: .evaluation, sessionLoader: badHashLoader)
        XCTAssertEqual(badHashLoader.loadCallCount, 0, "Package SHA-256 verification must block MLModel.compileModel(at:)")
        let outcome1 = await engine1.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason1, _) = outcome1 else {
            return XCTFail("Corrupt mlpackage checksum must return unavailable, got \(outcome1)")
        }
        XCTAssertEqual(reason1, .checksumMismatch)

        let symlinkDir = try makeModelDirectory(kind: .candidate, injectSymlink: true)
        defer { try? FileManager.default.removeItem(at: symlinkDir) }
        let symlinkLoader = RecordingCoreMLLoader(session: session)
        let engine2 = CoreMLInferenceEngine.load(from: symlinkDir, mode: .evaluation, sessionLoader: symlinkLoader)
        XCTAssertEqual(symlinkLoader.loadCallCount, 0, "Symlink inside .mlpackage must block compilation")
        let outcome2 = await engine2.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason2, _) = outcome2 else {
            return XCTFail("Symlink inside .mlpackage must return unavailable, got \(outcome2)")
        }
        XCTAssertEqual(reason2, .checksumMismatch)

        let badModelJsonHashDir = try makeModelDirectory(kind: .candidate, corruptModelJsonChecksum: true)
        defer { try? FileManager.default.removeItem(at: badModelJsonHashDir) }
        let badModelJsonLoader = RecordingCoreMLLoader(session: session)
        let engine3 = CoreMLInferenceEngine.load(from: badModelJsonHashDir, mode: .evaluation, sessionLoader: badModelJsonLoader)
        XCTAssertEqual(badModelJsonLoader.loadCallCount, 0, "modelJsonSha256 mismatch must block compilation")
        let outcome3 = await engine3.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason3, _) = outcome3 else {
            return XCTFail("modelJsonSha256 mismatch must return unavailable, got \(outcome3)")
        }
        XCTAssertEqual(reason3, .checksumMismatch)
    }

    func testMissingCoreMLSidecarReturnsUnavailable() async throws {
        let dir = try makeModelDirectory(kind: .candidate, omitSidecar: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let session = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0, 0, 5, 0])
        }
        let loader = RecordingCoreMLLoader(session: session)
        let engine = CoreMLInferenceEngine.load(from: dir, mode: .evaluation, sessionLoader: loader)
        XCTAssertEqual(loader.loadCallCount, 0)
        let outcome = await engine.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason, _) = outcome else {
            return XCTFail("Missing coreml.json sidecar must return unavailable, got \(outcome)")
        }
        XCTAssertEqual(reason, .modelNotFound)
    }

    func testIncompatibleModelInputShapeReturnsUnavailable() async throws {
        let dir = try makeModelDirectory(kind: .candidate)
        defer { try? FileManager.default.removeItem(at: dir) }

        let badShapeSession = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 160, 160])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0, 0, 5, 0])
        }
        let loader = RecordingCoreMLLoader(session: badShapeSession)
        let engine = CoreMLInferenceEngine.load(from: dir, mode: .evaluation, sessionLoader: loader)
        XCTAssertEqual(loader.lastComputeUnits, .cpuOnly, "Initial parity default must use CPU-only compute units")
        let outcome = await engine.analyze(image: sampleImage(r: 50, g: 50, b: 50), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .unavailable(let reason, _) = outcome else {
            return XCTFail("Mismatched Core ML input shape must return unavailable, got \(outcome)")
        }
        XCTAssertEqual(reason, .incompatibleModel)
    }

    func testUncertainBelowThresholdEvaluationBadgeAndTieBreakingFirstWins() async throws {
        let dir = try makeModelDirectory(kind: .candidate, temperature: 2.0, minConfidence: 0.70)
        defer { try? FileManager.default.removeItem(at: dir) }

        // Exact tie between `breaking` (index 1) and `ready` (index 2): first maximum (`breaking`) must win!
        let tieSession = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0.0, 2.0, 2.0, 0.0])
        }

        let engine = CoreMLInferenceEngine.load(from: dir, mode: .evaluation, sessionLoader: RecordingCoreMLLoader(session: tieSession))
        let outcome = await engine.analyze(image: sampleImage(r: 90, g: 120, b: 60), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .scored(let scored) = outcome else {
            return XCTFail("Expected scored uncertain outcome, got \(outcome)")
        }
        XCTAssertEqual(scored.top.id, "breaking", "First maximum must win on exact probability ties")
        XCTAssertTrue(scored.isUncertain)
        XCTAssertEqual(scored.statusString, "uncertain")
        XCTAssertEqual(scored.resultKind, .evaluationResult)
        XCTAssertEqual(scored.provenanceBadge, "Unvalidated")
        XCTAssertEqual(scored.label, OutcomeLabels.evaluation)

        let plain = PlainResult.make(from: outcome)
        XCTAssertEqual(plain.headline, "Hard to tell")
        XCTAssertEqual(plain.provenanceBadge, "Unvalidated")
    }

    func testErrorOnNaNMalformedAndOutOfRangeOutputs() async throws {
        let dir = try makeModelDirectory(kind: .candidate)
        defer { try? FileManager.default.removeItem(at: dir) }

        let nanSession = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0.1, .nan, 0.2, 0.3])
        }
        let nanEngine = CoreMLInferenceEngine.load(from: dir, mode: .evaluation, sessionLoader: RecordingCoreMLLoader(session: nanSession))
        let nanOutcome = await nanEngine.analyze(image: sampleImage(r: 90, g: 90, b: 90), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .error(let nanReason, _) = nanOutcome else {
            return XCTFail("Expected error on NaN output, got \(nanOutcome)")
        }
        XCTAssertEqual(nanReason, .nonFiniteOutput)

        let badShapeSession = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 2], values: [0.5, 0.5])
        }
        let badShapeEngine = CoreMLInferenceEngine.load(from: dir, mode: .evaluation, sessionLoader: RecordingCoreMLLoader(session: badShapeSession))
        let badShapeOutcome = await badShapeEngine.analyze(image: sampleImage(r: 90, g: 90, b: 90), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .error(let shapeReason, _) = badShapeOutcome else {
            return XCTFail("Expected malformed-output error, got \(badShapeOutcome)")
        }
        XCTAssertEqual(shapeReason, .malformedOutput)

        let probDir = try makeModelDirectory(kind: .candidate, outputType: .probabilities)
        defer { try? FileManager.default.removeItem(at: probDir) }
        let badProbSession = MockCoreMLSession(
            inputDescriptors: [CoreMLTensorDescriptor(name: "input", shape: [1, 3, 224, 224])],
            outputNames: ["logits"]
        ) { _, _, _, _ in
            CoreMLOutputTensor(shape: [1, 4], values: [0.5, 0.5, 0.5, 0.5])
        }
        let badProbEngine = CoreMLInferenceEngine.load(from: probDir, mode: .evaluation, sessionLoader: RecordingCoreMLLoader(session: badProbSession))
        let badProbOutcome = await badProbEngine.analyze(image: sampleImage(r: 90, g: 90, b: 90), crop: CropRect(x: 0, y: 0, width: 224, height: 224))
        guard case .error(let probReason, _) = badProbOutcome else {
            return XCTFail("Expected out-of-range-output error, got \(badProbOutcome)")
        }
        XCTAssertEqual(probReason, .outOfRangeOutput)
    }

    func testExtractOutputVectorHonorsMLMultiArrayStrides() throws {
        // Construct a [1, 4] float32 MLMultiArray with custom stride [8, 2] (non-contiguous backing buffer)
        var backing: [Float] = [1.25, 999.0, -0.5, 999.0, 3.75, 999.0, 0.0, 999.0]
        let extracted: CoreMLOutputTensor = try backing.withUnsafeMutableBytes { rawBuf in
            let array = try MLMultiArray(
                dataPointer: rawBuf.baseAddress!,
                shape: [1, 4],
                dataType: .float32,
                strides: [8, 2]
            )
            return try AppleCoreMLSession.extractOutputVector(from: array)
        }
        XCTAssertEqual(extracted.shape, [1, 4])
        XCTAssertEqual(extracted.values, [1.25, -0.5, 3.75, 0.0])
    }

    func testFixtureSimulationEngineBadgesSimulatedAndDetectsRedGreenGrey() async {
        let engine = FixtureSimulationEngine()
        let full = CropRect(x: 0, y: 0, width: 224, height: 224)

        let redOutcome = await engine.analyze(image: sampleImage(r: 230, g: 40, b: 40), crop: full)
        guard case .scored(let redScored) = redOutcome else {
            return XCTFail("Expected scored simulation outcome for red image")
        }
        XCTAssertFalse(redScored.isUncertain)
        XCTAssertEqual(redScored.top.id, "class-a")
        XCTAssertEqual(redScored.resultKind, .simulatedResult)
        XCTAssertEqual(redScored.provenanceBadge, "Simulated")
        XCTAssertEqual(redScored.label, OutcomeLabels.simulation)

        let greenOutcome = await engine.analyze(image: sampleImage(r: 40, g: 220, b: 40), crop: full)
        guard case .scored(let greenScored) = greenOutcome else {
            return XCTFail("Expected scored simulation outcome for green image")
        }
        XCTAssertFalse(greenScored.isUncertain)
        XCTAssertEqual(greenScored.top.id, "class-b")
        XCTAssertEqual(greenScored.provenanceBadge, "Simulated")

        let greyOutcome = await engine.analyze(image: sampleImage(r: 128, g: 128, b: 128), crop: full)
        guard case .scored(let greyScored) = greyOutcome else {
            return XCTFail("Expected scored simulation outcome for grey image")
        }
        XCTAssertTrue(greyScored.isUncertain)
        XCTAssertEqual(greyScored.provenanceBadge, "Simulated")
    }

    func testRealCoreMLBundleParityWhenEnvConfigured() async throws {
        guard let dirPath = ProcessInfo.processInfo.environment["RIPECHECK_COREML_PARITY_DIR"],
              !dirPath.isEmpty else {
            throw XCTSkip("Set RIPECHECK_COREML_PARITY_DIR to verify a local exported Core ML bundle.")
        }

        let dirURL = URL(fileURLWithPath: dirPath, isDirectory: true)

        // 1. Standard mode MUST refuse an unvalidated candidate bundle before compilation.
        let localEngine = CoreMLInferenceEngine.load(from: dirURL, mode: .local, computeUnitsOverride: .cpuOnly)
        if localEngine.metadata?.kind != .released {
            guard case .unavailable(let reason, _) = localEngine.statusOutcome else {
                return XCTFail("Expected standard mode to refuse non-released bundle, got \(String(describing: localEngine.statusOutcome))")
            }
            XCTAssertEqual(reason, .modelNotPermitted)
        }

        // 2. Evaluation mode loads and verifies model.json + coreml.json + .mlpackage SHA-256 + MLModel.compileModel.
        let evalEngine = CoreMLInferenceEngine.load(from: dirURL, mode: .evaluation, computeUnitsOverride: .cpuOnly)
        XCTAssertNil(
            evalEngine.statusOutcome,
            "Expected CoreMLInferenceEngine to load cleanly in evaluation mode, got \(String(describing: evalEngine.statusOutcome))"
        )
        let sidecar = try XCTUnwrap(evalEngine.sidecar)
        XCTAssertEqual(sidecar.schemaVersion, CoreMLSidecarMetadata.expectedSchemaVersion)
        XCTAssertEqual(sidecar.precision, "float32")

        guard let refPath = ProcessInfo.processInfo.environment["RIPECHECK_COREML_PARITY_REF"],
              !refPath.isEmpty else {
            let pattern = PreprocessV1.goldenPattern(width: 320, height: 240)
            let outcome = await evalEngine.analyze(image: pattern, crop: CropRect(x: 40, y: 0, width: 240, height: 240))
            guard case .scored(let scored) = outcome else {
                return XCTFail("Expected scored outcome on golden pattern, got \(outcome)")
            }
            XCTAssertEqual(scored.provenanceBadge, "Unvalidated")
            return
        }

        struct ParityReference: Decodable {
            struct Sample: Decodable {
                let sampleId: String
                let rawRGBAPath: String
                let width: Int
                let height: Int
                let crop: CropRect
                let pytorchProbs: [String: Double]
                let onnxProbs: [String: Double]
                let coremlPythonProbs: [String: Double]
                let onnxTopClass: String
                let onnxStatus: String
                let coremlPythonTopClass: String
                let coremlPythonStatus: String
            }
            let packageSha256: String
            let classes: [String]
            let samples: [Sample]
        }

        let refData = try Data(contentsOf: URL(fileURLWithPath: refPath))
        let ref = try JSONDecoder().decode(ParityReference.self, from: refData)
        XCTAssertEqual(sidecar.packageSha256, ref.packageSha256)
        XCTAssertFalse(ref.samples.isEmpty)

        var maxDiffVsOnnx = 0.0
        var maxDiffVsPyTorch = 0.0
        var maxDiffVsPythonCoreML = 0.0
        var argmaxAgreeOnnx = 0
        var statusAgreeOnnx = 0
        var argmaxAgreePythonCoreML = 0
        var statusAgreePythonCoreML = 0

        for sample in ref.samples {
            let rawData = try Data(contentsOf: URL(fileURLWithPath: sample.rawRGBAPath))
            let rgba = RGBAImage(width: sample.width, height: sample.height, data: [UInt8](rawData))
            let outcome = await evalEngine.analyze(image: rgba, crop: sample.crop)
            guard case .scored(let scored) = outcome else {
                return XCTFail("Expected scored outcome for \(sample.sampleId), got \(outcome)")
            }
            XCTAssertEqual(scored.provenanceBadge, "Unvalidated")
            let swiftProbs = Dictionary(uniqueKeysWithValues: scored.scores.map { ($0.id, $0.probability) })

            for classId in ref.classes {
                let sp = try XCTUnwrap(swiftProbs[classId])
                let op = try XCTUnwrap(sample.onnxProbs[classId])
                let pp = try XCTUnwrap(sample.pytorchProbs[classId])
                let cp = try XCTUnwrap(sample.coremlPythonProbs[classId])
                maxDiffVsOnnx = max(maxDiffVsOnnx, abs(sp - op))
                maxDiffVsPyTorch = max(maxDiffVsPyTorch, abs(sp - pp))
                maxDiffVsPythonCoreML = max(maxDiffVsPythonCoreML, abs(sp - cp))
            }

            if scored.top.id == sample.onnxTopClass { argmaxAgreeOnnx += 1 }
            if scored.statusString == sample.onnxStatus { statusAgreeOnnx += 1 }
            if scored.top.id == sample.coremlPythonTopClass { argmaxAgreePythonCoreML += 1 }
            if scored.statusString == sample.coremlPythonStatus { statusAgreePythonCoreML += 1 }
        }

        let n = ref.samples.count
        print(
            String(
                format: "SWIFT_COREML_PARITY samples=%d packageSha256=%@ maxDiffVsOnnx=%.12e maxDiffVsPyTorch=%.12e maxDiffVsPythonCoreML=%.12e argmaxAgreeOnnx=%d/%d statusAgreeOnnx=%d/%d argmaxAgreePyCoreML=%d/%d statusAgreePyCoreML=%d/%d",
                n,
                sidecar.packageSha256,
                maxDiffVsOnnx,
                maxDiffVsPyTorch,
                maxDiffVsPythonCoreML,
                argmaxAgreeOnnx, n,
                statusAgreeOnnx, n,
                argmaxAgreePythonCoreML, n,
                statusAgreePythonCoreML, n
            )
        )

        XCTAssertLessThanOrEqual(maxDiffVsOnnx, 1e-4)
        XCTAssertLessThanOrEqual(maxDiffVsPyTorch, 1e-4)
        XCTAssertLessThanOrEqual(maxDiffVsPythonCoreML, 1e-4)
        XCTAssertEqual(argmaxAgreeOnnx, n)
        XCTAssertEqual(statusAgreeOnnx, n)
        XCTAssertEqual(argmaxAgreePythonCoreML, n)
        XCTAssertEqual(statusAgreePythonCoreML, n)
    }
}
