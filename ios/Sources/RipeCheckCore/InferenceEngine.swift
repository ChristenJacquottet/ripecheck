import CoreML
import Foundation

/// On-device inference boundary. Every implementation must enforce the RipeCheck contract:
/// missing, unvalidated, corrupted, or incompatible models return `.unavailable`, and
/// malformed/non-finite outputs return `.error` — never a guessed ripeness class.
public protocol InferenceEngine: Sendable {
    var mode: AppMode { get }
    var metadata: ModelMetadata? { get }
    var statusOutcome: AnalysisOutcome? { get }
    func analyze(image: RGBAImage, crop: CropRect) async -> AnalysisOutcome
}

/// Engine used in Standard (`local`) mode whenever no validated, released model is bundled.
public struct UnavailableInferenceEngine: InferenceEngine {
    public let mode: AppMode
    public let metadata: ModelMetadata? = nil
    public let reason: UnavailableReason
    public let detail: String

    public init(
        mode: AppMode = .local,
        reason: UnavailableReason = .noModel,
        detail: String = "No validated ripeness model is installed in this build, so RipeCheck will not guess. Your photo stays on this device."
    ) {
        self.mode = mode
        self.reason = reason
        self.detail = detail
    }

    public var statusOutcome: AnalysisOutcome? {
        .unavailable(reason: reason, detail: detail)
    }

    public func analyze(image: RGBAImage, crop: CropRect) async -> AnalysisOutcome {
        .unavailable(reason: reason, detail: detail)
    }
}

/// Deterministic synthetic plumbing engine matching `ml/ripecheck_ml/fixture_model.py`.
///
/// Runs canonical `ripecheck-preprocess-v1` (224x224, mean 0.5, std 0.25), computes channel
/// means across HxW, and applies `W = [[4, -4], [-4, 4], [0, 0]]`. Every answer is labelled
/// *Simulated output — not a ripeness assessment*.
public struct FixtureSimulationEngine: InferenceEngine {
    public let mode: AppMode = .simulation
    public let metadata: ModelMetadata?
    public let statusOutcome: AnalysisOutcome? = nil

    public static let defaultMetadata = ModelMetadata(
        schemaVersion: 1,
        modelId: "ripecheck-synthetic-fixture",
        version: "1.0.0",
        kind: .syntheticFixture,
        task: "synthetic-plumbing-test",
        createdAt: "2026-11-03T00:00:00Z",
        file: ModelFileSpec(
            path: "model.onnx",
            sha256: "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90",
            bytes: 380
        ),
        input: ModelInputSpec(
            name: "input",
            layout: "NCHW",
            width: 224,
            height: 224,
            channels: 3,
            colorSpace: "srgb",
            preprocessing: PreprocessV1.identifier,
            mean: [0.5, 0.5, 0.5],
            std: [0.25, 0.25, 0.25]
        ),
        output: ModelOutputSpec(
            name: "logits",
            type: .logits,
            temperature: 1.0
        ),
        classes: [
            ClassSpec(
                id: "class-a",
                label: "Class A (synthetic)",
                description: "Synthetic fixture class: responds to a red-dominant crop. Not a ripeness stage."
            ),
            ClassSpec(
                id: "class-b",
                label: "Class B (synthetic)",
                description: "Synthetic fixture class: responds to a green-dominant crop. Not a ripeness stage."
            ),
        ],
        decision: DecisionSpec(minConfidence: 0.6, calibrated: false),
        provenance: ProvenanceSpec(
            dataset: "none — hand-built graph",
            dataCard: nil,
            trainingRun: nil,
            notes: "Deterministic 3-node graph (channel mean -> linear). Exists to verify preprocessing and output handling."
        ),
        evaluation: EvaluationSpec(
            status: .notEvaluated,
            report: nil,
            testSet: nil,
            summary: nil
        )
    )

    public init(metadata: ModelMetadata = FixtureSimulationEngine.defaultMetadata) {
        self.metadata = metadata
    }

    public func analyze(image: RGBAImage, crop: CropRect) async -> AnalysisOutcome {
        guard let meta = metadata else {
            return .unavailable(reason: .noModel, detail: "Synthetic fixture metadata is missing.")
        }
        let tensor: [Float]
        do {
            tensor = try PreprocessV1.preprocess(image, crop: crop, spec: meta.input.preprocessSpec)
        } catch {
            return .error(reason: .preprocessFailed, detail: error.localizedDescription)
        }

        let plane = meta.input.width * meta.input.height
        var rSum = 0.0
        var gSum = 0.0
        for i in 0..<plane {
            rSum += Double(tensor[i])
            gSum += Double(tensor[plane + i])
        }
        let rMean = rSum / Double(plane)
        let gMean = gSum / Double(plane)

        let logitA = 4.0 * rMean - 4.0 * gMean
        let logitB = -4.0 * rMean + 4.0 * gMean

        return OutcomeInterpreter.interpret(metadata: meta, raw: [logitA, logitB], mode: .simulation)
    }
}

// MARK: - Core ML Session Abstraction & Stride-Safe MultiArray Access

public struct CoreMLTensorDescriptor: Equatable, Sendable {
    public let name: String
    public let shape: [Int]?

    public init(name: String, shape: [Int]?) {
        self.name = name
        self.shape = shape
    }
}

public struct CoreMLOutputTensor: Equatable, Sendable {
    public let shape: [Int]
    public let values: [Double]

    public init(shape: [Int], values: [Double]) {
        self.shape = shape
        self.values = values
    }
}

public protocol CoreMLModelSession: Sendable {
    var inputDescriptors: [CoreMLTensorDescriptor] { get }
    var outputNames: [String] { get }
    func predict(inputName: String, tensor: [Float], shape: [Int], outputName: String) throws -> CoreMLOutputTensor
}

public protocol CoreMLSessionLoader: Sendable {
    func loadSession(at modelURL: URL, computeUnits: MLComputeUnits) throws -> any CoreMLModelSession
}

/// Real Apple Core ML session backed by explicit `MLMultiArray` float32 NCHW tensors
/// (no Vision resizing, no embedded softmax, honoring `MLMultiArray.strides`, CPU-only default for parity).
public final class AppleCoreMLSession: CoreMLModelSession, @unchecked Sendable {
    private let model: MLModel
    private let lock = NSLock()
    public let inputDescriptors: [CoreMLTensorDescriptor]
    public let outputNames: [String]

    public init(compiledOrPackageURL: URL, computeUnits: MLComputeUnits = .cpuOnly) throws {
        let config = MLModelConfiguration()
        config.computeUnits = computeUnits

        let loadURL: URL
        if compiledOrPackageURL.pathExtension == "mlmodelc" {
            loadURL = compiledOrPackageURL
        } else {
            loadURL = try MLModel.compileModel(at: compiledOrPackageURL)
        }

        let mlModel = try MLModel(contentsOf: loadURL, configuration: config)
        self.model = mlModel
        self.inputDescriptors = mlModel.modelDescription.inputDescriptionsByName.map { name, desc in
            let shape = desc.multiArrayConstraint?.shape.map(\.intValue)
            return CoreMLTensorDescriptor(name: name, shape: shape)
        }
        self.outputNames = Array(mlModel.modelDescription.outputDescriptionsByName.keys)
    }

    public func predict(
        inputName: String,
        tensor: [Float],
        shape: [Int],
        outputName: String
    ) throws -> CoreMLOutputTensor {
        guard shape.count == 4, shape[0] == 1 else {
            throw NSError(
                domain: "RipeCheckCore.CoreML",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Expected 4D NCHW shape [1, C, H, W], got \(shape)."]
            )
        }
        let channels = shape[1]
        let height = shape[2]
        let width = shape[3]
        let expectedCount = channels * height * width
        guard tensor.count == expectedCount else {
            throw NSError(
                domain: "RipeCheckCore.CoreML",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Input tensor count \(tensor.count) does not match expected \(expectedCount)."]
            )
        }

        let nsShape = shape.map { NSNumber(value: $0) }
        let inputArray = try MLMultiArray(shape: nsShape, dataType: .float32)

        // Honor MLMultiArray strides explicitly (never assume contiguous backing storage).
        let strides = inputArray.strides.map(\.intValue)
        let strideC = strides[1]
        let strideH = strides[2]
        let strideW = strides[3]
        let dst = inputArray.dataPointer.assumingMemoryBound(to: Float.self)

        tensor.withUnsafeBufferPointer { src in
            for c in 0..<channels {
                let srcPlaneOff = c * height * width
                let dstPlaneOff = c * strideC
                for y in 0..<height {
                    let srcRowOff = srcPlaneOff + y * width
                    let dstRowOff = dstPlaneOff + y * strideH
                    for x in 0..<width {
                        dst[dstRowOff + x * strideW] = src[srcRowOff + x]
                    }
                }
            }
        }

        let provider = try MLDictionaryFeatureProvider(dictionary: [
            inputName: MLFeatureValue(multiArray: inputArray),
        ])

        let result: MLFeatureProvider = try lock.withLock {
            try model.prediction(from: provider)
        }

        guard let outFeature = result.featureValue(for: outputName),
              let outArray = outFeature.multiArrayValue else {
            throw NSError(
                domain: "RipeCheckCore.CoreML",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "The model produced no MultiArray output named '\(outputName)'."]
            )
        }

        return try Self.extractOutputVector(from: outArray)
    }

    /// Reads 1D `[N]` or 2D `[1, N]` Core ML MultiArray honoring strides and element dataType.
    public static func extractOutputVector(from array: MLMultiArray) throws -> CoreMLOutputTensor {
        let shape = array.shape.map(\.intValue)
        let strides = array.strides.map(\.intValue)
        let count: Int
        let elementStride: Int

        if shape.count == 2 && shape[0] == 1 {
            count = shape[1]
            elementStride = strides[1]
        } else if shape.count == 1 {
            count = shape[0]
            elementStride = strides[0]
        } else {
            // Return shape directly so caller reports `.malformedOutput` cleanly
            return CoreMLOutputTensor(shape: shape, values: [])
        }

        var values = [Double](repeating: 0.0, count: count)
        switch array.dataType {
        case .float32:
            let ptr = array.dataPointer.assumingMemoryBound(to: Float.self)
            for i in 0..<count {
                values[i] = Double(ptr[i * elementStride])
            }
        case .double:
            let ptr = array.dataPointer.assumingMemoryBound(to: Double.self)
            for i in 0..<count {
                values[i] = ptr[i * elementStride]
            }
        default:
            // Fallback covers Float16 / Int32 safely using NSNumber subscripting
            if shape.count == 2 {
                for i in 0..<count {
                    values[i] = array[[0, NSNumber(value: i)]].doubleValue
                }
            } else {
                for i in 0..<count {
                    values[i] = array[[NSNumber(value: i)]].doubleValue
                }
            }
        }
        return CoreMLOutputTensor(shape: shape, values: values)
    }
}

public struct DefaultCoreMLSessionLoader: CoreMLSessionLoader {
    public init() {}

    public func loadSession(at modelURL: URL, computeUnits: MLComputeUnits) throws -> any CoreMLModelSession {
        try AppleCoreMLSession(compiledOrPackageURL: modelURL, computeUnits: computeUnits)
    }
}

/// Core ML inference engine enforcing:
/// 1. Strict v1 `model.json` metadata validation (zero extra fields)
/// 2. Mode permission boundary (`local` accepts ONLY `released`)
/// 3. `coreml.json` sidecar validation (bound to `model.json`'s `modelId`, `version`, and `file.sha256`)
/// 4. Deterministic `.mlpackage` directory manifest SHA-256 verification BEFORE `MLModel.compileModel(at:)`
/// 5. Explicit `MLMultiArray` `[1, 3, H, W]` -> `[1, N]` compatibility & refusal/uncertainty/error rules
public final class CoreMLInferenceEngine: InferenceEngine, @unchecked Sendable {
    public let mode: AppMode
    public let metadata: ModelMetadata?
    public let sidecar: CoreMLSidecarMetadata?
    public let statusOutcome: AnalysisOutcome?
    private let session: (any CoreMLModelSession)?

    private init(
        mode: AppMode,
        metadata: ModelMetadata?,
        sidecar: CoreMLSidecarMetadata?,
        session: (any CoreMLModelSession)?,
        unavailable: AnalysisOutcome?
    ) {
        self.mode = mode
        self.metadata = metadata
        self.sidecar = sidecar
        self.session = session
        self.statusOutcome = unavailable
    }

    public static func load(
        from directoryURL: URL?,
        mode: AppMode,
        computeUnitsOverride: MLComputeUnits? = nil,
        sessionLoader: any CoreMLSessionLoader = DefaultCoreMLSessionLoader()
    ) -> CoreMLInferenceEngine {
        guard let directoryURL else {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: nil,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(
                    reason: .noModel,
                    detail: "No validated ripeness model is installed in this build, so RipeCheck will not guess. Your photo stays on this device."
                )
            )
        }

        // 1. Strictly parse v1 model.json
        let metadataURL = directoryURL.appendingPathComponent("model.json")
        guard let metadataBytes = try? Data(contentsOf: metadataURL) else {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: nil,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(
                    reason: .modelNotFound,
                    detail: "No model.json metadata file was found for \(mode.rawValue) mode."
                )
            )
        }

        let parsed = ModelMetadataValidator.parse(jsonData: metadataBytes)
        let meta: ModelMetadata
        switch parsed {
        case .valid(let validMeta):
            meta = validMeta
        case .invalid(let problems, let unknownClassMap):
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: nil,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(
                    reason: unknownClassMap ? .unknownClassMap : .invalidMetadata,
                    detail: "The model metadata is invalid: \(problems.prefix(3).joined(separator: "; "))"
                )
            )
        }

        // 2. Enforce mode permission rules
        guard mode.permittedKinds.contains(meta.kind) else {
            let detail = mode == .local
                ? "The installed model (\(meta.modelId) \(meta.version)) has not passed the evaluation gate, so it is not used."
                : "A '\(meta.kind.rawValue)' model cannot be used in \(mode.rawValue) mode."
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(reason: .modelNotPermitted, detail: detail)
            )
        }

        // 3. Parse and cross-verify coreml.json sidecar against model.json
        let sidecarURL = directoryURL.appendingPathComponent("coreml.json")
        guard let sidecarBytes = try? Data(contentsOf: sidecarURL) else {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(
                    reason: .modelNotFound,
                    detail: "No coreml.json sidecar manifest was found next to model.json."
                )
            )
        }

        let sidecar: CoreMLSidecarMetadata
        switch CoreMLSidecarValidator.parse(jsonData: sidecarBytes, matching: meta, modelJsonData: metadataBytes) {
        case .valid(let validSidecar):
            sidecar = validSidecar
        case .invalid(let problems):
            let isHashMismatch = problems.contains {
                $0.contains("onnxSha256") || $0.contains("modelJsonSha256")
            }
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: nil,
                session: nil,
                unavailable: .unavailable(
                    reason: isHashMismatch ? .checksumMismatch : .invalidMetadata,
                    detail: "Invalid coreml.json sidecar: \(problems.prefix(3).joined(separator: "; "))"
                )
            )
        }

        // Optional parity report checksum verification when present alongside coreml.json
        if let expectedParitySha = sidecar.parityReportSha256 {
            let parityURL = directoryURL.appendingPathComponent("export_coreml_parity.json")
            if let parityBytes = try? Data(contentsOf: parityURL) {
                let actualParitySha = ChecksumUtility.sha256Hex(of: parityBytes)
                if actualParitySha != expectedParitySha {
                    return CoreMLInferenceEngine(
                        mode: mode,
                        metadata: meta,
                        sidecar: sidecar,
                        session: nil,
                        unavailable: .unavailable(
                            reason: .checksumMismatch,
                            detail: "export_coreml_parity.json checksum does not match coreml.json."
                        )
                    )
                }
            }
        }

        // 4. Verify deterministic .mlpackage directory SHA-256 BEFORE MLModel.compileModel(at:)
        let packageURL = directoryURL.appendingPathComponent(sidecar.packageName)
        guard FileManager.default.fileExists(atPath: packageURL.path) else {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: sidecar,
                session: nil,
                unavailable: .unavailable(
                    reason: .modelNotFound,
                    detail: "The Core ML package '\(sidecar.packageName)' is missing."
                )
            )
        }

        if case .failure(let error) = ChecksumUtility.verifyMLPackage(at: packageURL, against: sidecar) {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: sidecar,
                session: nil,
                unavailable: .unavailable(
                    reason: .checksumMismatch,
                    detail: "Core ML package verification failed before compilation: \(error.localizedDescription)"
                )
            )
        }

        // 5. Compile / load Core ML session (CPU-only default for initial numerical parity)
        let resolvedComputeUnits = computeUnitsOverride ?? .cpuOnly
        let session: any CoreMLModelSession
        do {
            session = try sessionLoader.loadSession(at: packageURL, computeUnits: resolvedComputeUnits)
        } catch {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: sidecar,
                session: nil,
                unavailable: .unavailable(
                    reason: .runtimeUnavailable,
                    detail: "Core ML could not start the on-device model: \(error.localizedDescription)"
                )
            )
        }

        // 6. Verify input/output tensor compatibility
        if let incompatibility = checkCompatibility(session: session, metadata: meta) {
            return CoreMLInferenceEngine(
                mode: mode,
                metadata: meta,
                sidecar: sidecar,
                session: nil,
                unavailable: .unavailable(reason: .incompatibleModel, detail: incompatibility)
            )
        }

        return CoreMLInferenceEngine(mode: mode, metadata: meta, sidecar: sidecar, session: session, unavailable: nil)
    }

    public static func checkCompatibility(
        session: any CoreMLModelSession,
        metadata: ModelMetadata
    ) -> String? {
        guard let inputDesc = session.inputDescriptors.first(where: { $0.name == metadata.input.name }) else {
            return "The Core ML model has no input named '\(metadata.input.name)'."
        }
        guard session.outputNames.contains(metadata.output.name) else {
            return "The Core ML model has no output named '\(metadata.output.name)'."
        }
        if let shape = inputDesc.shape, !shape.isEmpty {
            let expected = [1, 3, metadata.input.height, metadata.input.width]
            if shape.count != 4 {
                return "The model input has rank \(shape.count); expected 4 (NCHW)."
            }
            for i in 1..<4 {
                if shape[i] != expected[i] {
                    return "The model input shape \(shape) does not match metadata \(expected)."
                }
            }
        }
        return nil
    }

    public func analyze(image: RGBAImage, crop: CropRect) async -> AnalysisOutcome {
        if let statusOutcome {
            return statusOutcome
        }
        guard let metadata, let session else {
            return .unavailable(reason: .runtimeUnavailable, detail: "The Core ML session is unavailable.")
        }

        let tensor: [Float]
        do {
            tensor = try PreprocessV1.preprocess(image, crop: crop, spec: metadata.input.preprocessSpec)
        } catch {
            return .error(reason: .preprocessFailed, detail: error.localizedDescription)
        }

        let expectedShape = [1, 3, metadata.input.height, metadata.input.width]
        let output: CoreMLOutputTensor
        do {
            output = try session.predict(
                inputName: metadata.input.name,
                tensor: tensor,
                shape: expectedShape,
                outputName: metadata.output.name
            )
        } catch {
            return .error(reason: .inferenceFailed, detail: "Core ML inference failed: \(error.localizedDescription)")
        }

        let n = metadata.classes.count
        let shapeOK = (output.shape.count == 2 && output.shape[0] == 1 && output.shape[1] == n)
            || (output.shape.count == 1 && output.shape[0] == n)
        guard shapeOK else {
            return .error(
                reason: .malformedOutput,
                detail: "Unexpected output shape \(output.shape); expected [1, \(n)]."
            )
        }

        return OutcomeInterpreter.interpret(metadata: metadata, raw: output.values, mode: mode)
    }
}
