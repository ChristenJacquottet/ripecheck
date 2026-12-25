import CryptoKit
import Foundation

public enum ModelKind: String, Codable, CaseIterable, Sendable {
    case syntheticFixture = "synthetic-fixture"
    case smoke = "smoke"
    case candidate = "candidate"
    case released = "released"
}

public enum ModelOutputType: String, Codable, Sendable {
    case logits
    case probabilities
}

public enum EvaluationStatus: String, Codable, Sendable {
    case notEvaluated = "not-evaluated"
    case failed
    case passed
}

public struct ModelFileSpec: Equatable, Hashable, Codable, Sendable {
    public let path: String
    public let sha256: String
    public let bytes: Int

    public init(path: String, sha256: String, bytes: Int) {
        self.path = path
        self.sha256 = sha256
        self.bytes = bytes
    }
}

public struct ModelInputSpec: Equatable, Hashable, Codable, Sendable {
    public let name: String
    public let layout: String
    public let width: Int
    public let height: Int
    public let channels: Int
    public let colorSpace: String
    public let preprocessing: String
    public let mean: [Double]
    public let std: [Double]

    public init(
        name: String,
        layout: String = "NCHW",
        width: Int,
        height: Int,
        channels: Int = 3,
        colorSpace: String = "srgb",
        preprocessing: String = PreprocessV1.identifier,
        mean: [Double],
        std: [Double]
    ) {
        self.name = name
        self.layout = layout
        self.width = width
        self.height = height
        self.channels = channels
        self.colorSpace = colorSpace
        self.preprocessing = preprocessing
        self.mean = mean
        self.std = std
    }

    public var preprocessSpec: PreprocessSpec {
        PreprocessSpec(width: width, height: height, mean: mean, std: std)
    }
}

public struct ModelOutputSpec: Equatable, Hashable, Codable, Sendable {
    public let name: String
    public let type: ModelOutputType
    public let temperature: Double

    public init(name: String, type: ModelOutputType, temperature: Double) {
        self.name = name
        self.type = type
        self.temperature = temperature
    }
}

public struct ClassSpec: Equatable, Hashable, Codable, Sendable {
    public let id: String
    public let label: String
    public let description: String

    public init(id: String, label: String, description: String) {
        self.id = id
        self.label = label
        self.description = description
    }
}

public struct DecisionSpec: Equatable, Hashable, Codable, Sendable {
    public let minConfidence: Double
    public let calibrated: Bool

    public init(minConfidence: Double, calibrated: Bool) {
        self.minConfidence = minConfidence
        self.calibrated = calibrated
    }
}

public struct ProvenanceSpec: Equatable, Hashable, Codable, Sendable {
    public let dataset: String
    public let dataCard: String?
    public let trainingRun: String?
    public let notes: String

    enum CodingKeys: String, CodingKey {
        case dataset
        case dataCard
        case trainingRun
        case notes
    }

    public init(dataset: String, dataCard: String?, trainingRun: String?, notes: String) {
        self.dataset = dataset
        self.dataCard = dataCard
        self.trainingRun = trainingRun
        self.notes = notes
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.dataset = try container.decode(String.self, forKey: .dataset)
        self.dataCard = try Self.decodeRequiredNullableString(from: container, forKey: .dataCard)
        self.trainingRun = try Self.decodeRequiredNullableString(from: container, forKey: .trainingRun)
        self.notes = try container.decode(String.self, forKey: .notes)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(dataset, forKey: .dataset)
        try container.encode(dataCard, forKey: .dataCard)
        try container.encode(trainingRun, forKey: .trainingRun)
        try container.encode(notes, forKey: .notes)
    }

    private static func decodeRequiredNullableString(
        from container: KeyedDecodingContainer<CodingKeys>,
        forKey key: CodingKeys
    ) throws -> String? {
        guard container.contains(key) else {
            throw DecodingError.keyNotFound(
                key,
                DecodingError.Context(
                    codingPath: container.codingPath,
                    debugDescription: "Missing required nullable key '\(key.stringValue)'"
                )
            )
        }
        if try container.decodeNil(forKey: key) {
            return nil
        }
        return try container.decode(String.self, forKey: key)
    }
}

public struct EvaluationSpec: Equatable, Hashable, Codable, Sendable {
    public let status: EvaluationStatus
    public let report: String?
    public let testSet: String?
    public let summary: String?

    enum CodingKeys: String, CodingKey {
        case status
        case report
        case testSet
        case summary
    }

    public init(status: EvaluationStatus, report: String?, testSet: String?, summary: String?) {
        self.status = status
        self.report = report
        self.testSet = testSet
        self.summary = summary
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.status = try container.decode(EvaluationStatus.self, forKey: .status)
        self.report = try Self.decodeRequiredNullableString(from: container, forKey: .report)
        self.testSet = try Self.decodeRequiredNullableString(from: container, forKey: .testSet)
        self.summary = try Self.decodeRequiredNullableString(from: container, forKey: .summary)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(status, forKey: .status)
        try container.encode(report, forKey: .report)
        try container.encode(testSet, forKey: .testSet)
        try container.encode(summary, forKey: .summary)
    }

    private static func decodeRequiredNullableString(
        from container: KeyedDecodingContainer<CodingKeys>,
        forKey key: CodingKeys
    ) throws -> String? {
        guard container.contains(key) else {
            throw DecodingError.keyNotFound(
                key,
                DecodingError.Context(
                    codingPath: container.codingPath,
                    debugDescription: "Missing required nullable key '\(key.stringValue)'"
                )
            )
        }
        if try container.decodeNil(forKey: key) {
            return nil
        }
        return try container.decode(String.self, forKey: key)
    }
}

/// Strict v1 representation of `contracts/model-metadata.schema.json`.
/// Never adds iOS-only fields to `model.json`; Core ML package hashes live in the `coreml.json` sidecar.
public struct ModelMetadata: Equatable, Hashable, Codable, Sendable {
    public let schemaVersion: Int
    public let modelId: String
    public let version: String
    public let kind: ModelKind
    public let task: String
    public let createdAt: String
    public let file: ModelFileSpec
    public let input: ModelInputSpec
    public let output: ModelOutputSpec
    public let classes: [ClassSpec]
    public let decision: DecisionSpec
    public let provenance: ProvenanceSpec
    public let evaluation: EvaluationSpec

    public init(
        schemaVersion: Int = 1,
        modelId: String,
        version: String,
        kind: ModelKind,
        task: String,
        createdAt: String,
        file: ModelFileSpec,
        input: ModelInputSpec,
        output: ModelOutputSpec,
        classes: [ClassSpec],
        decision: DecisionSpec,
        provenance: ProvenanceSpec,
        evaluation: EvaluationSpec
    ) {
        self.schemaVersion = schemaVersion
        self.modelId = modelId
        self.version = version
        self.kind = kind
        self.task = task
        self.createdAt = createdAt
        self.file = file
        self.input = input
        self.output = output
        self.classes = classes
        self.decision = decision
        self.provenance = provenance
        self.evaluation = evaluation
    }
}

public enum MetadataParseResult: Equatable, Sendable {
    case valid(ModelMetadata)
    case invalid(problems: [String], unknownClassMap: Bool)
}

public enum ModelMetadataValidator {
    private static let modelIdRegex = "^[a-z0-9][a-z0-9-]{1,63}$"
    private static let semverRegex = #"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$"#
    private static let sha256Regex = "^[a-f0-9]{64}$"
    private static let classIdRegex = "^[a-z0-9][a-z0-9-]{0,31}$"
    private static let onnxPathRegex = #"^[A-Za-z0-9._-]+\.onnx$"#
    private static let isoDateTimeCaptureRegex = try! NSRegularExpression(
        pattern: #"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$"#
    )
    private static let maxSafeInteger: Int = 9_007_199_254_740_991

    private static let allowedRootKeys: Set<String> = [
        "schemaVersion", "modelId", "version", "kind", "task", "createdAt",
        "file", "input", "output", "classes", "decision", "provenance", "evaluation",
    ]
    private static let allowedFileKeys: Set<String> = ["path", "sha256", "bytes"]
    private static let allowedInputKeys: Set<String> = [
        "name", "layout", "width", "height", "channels", "colorSpace", "preprocessing", "mean", "std",
    ]
    private static let allowedOutputKeys: Set<String> = ["name", "type", "temperature"]
    private static let allowedClassKeys: Set<String> = ["id", "label", "description"]
    private static let allowedDecisionKeys: Set<String> = ["minConfidence", "calibrated"]
    private static let allowedProvenanceKeys: Set<String> = ["dataset", "dataCard", "trainingRun", "notes"]
    private static let allowedEvaluationKeys: Set<String> = ["status", "report", "testSet", "summary"]

    /// Strictly parses and validates `model.json` against `contracts/model-metadata.schema.json` (v1)
    /// plus the cross-field release-gate rules from `docs/MODEL_CONTRACT.md`.
    public static func parse(jsonData: Data) -> MetadataParseResult {
        guard let rawObject = try? JSONSerialization.jsonObject(with: jsonData, options: []),
              let dict = rawObject as? [String: Any] else {
            return .invalid(problems: ["(root): expected a JSON object"], unknownClassMap: false)
        }

        if let classesRaw = dict["classes"], !(classesRaw is [Any]) {
            return .invalid(
                problems: ["classes: must be an ordered array of class specifications"],
                unknownClassMap: true
            )
        }
        if dict["classes"] == nil {
            return .invalid(
                problems: ["classes: missing class order"],
                unknownClassMap: true
            )
        }

        var keyProblems: [String] = []
        checkExactKeys(dict, required: allowedRootKeys, path: "(root)", into: &keyProblems)
        if let file = dict["file"] as? [String: Any] {
            checkExactKeys(file, required: allowedFileKeys, path: "file", into: &keyProblems)
        }
        if let input = dict["input"] as? [String: Any] {
            checkExactKeys(input, required: allowedInputKeys, path: "input", into: &keyProblems)
        }
        if let output = dict["output"] as? [String: Any] {
            checkExactKeys(output, required: allowedOutputKeys, path: "output", into: &keyProblems)
        }
        if let classes = dict["classes"] as? [[String: Any]] {
            for (idx, item) in classes.enumerated() {
                checkExactKeys(item, required: allowedClassKeys, path: "classes[\(idx)]", into: &keyProblems)
            }
        }
        if let decision = dict["decision"] as? [String: Any] {
            checkExactKeys(decision, required: allowedDecisionKeys, path: "decision", into: &keyProblems)
        }
        if let provenance = dict["provenance"] as? [String: Any] {
            checkExactKeys(provenance, required: allowedProvenanceKeys, path: "provenance", into: &keyProblems)
        }
        if let evaluation = dict["evaluation"] as? [String: Any] {
            checkExactKeys(evaluation, required: allowedEvaluationKeys, path: "evaluation", into: &keyProblems)
        }

        let decoder = JSONDecoder()
        let decoded: ModelMetadata
        do {
            decoded = try decoder.decode(ModelMetadata.self, from: jsonData)
        } catch {
            let description = String(describing: error)
            let isClassError = description.contains("classes")
            return .invalid(
                problems: keyProblems + ["decode: \(error.localizedDescription)"],
                unknownClassMap: isClassError
            )
        }

        let semanticProblems = validate(decoded)
        let allProblems = keyProblems + semanticProblems
        if allProblems.isEmpty {
            return .valid(decoded)
        }
        let hasClassProblem = allProblems.contains { $0.hasPrefix("classes") }
        return .invalid(problems: allProblems, unknownClassMap: hasClassProblem)
    }

    public static func validate(_ m: ModelMetadata) -> [String] {
        var problems: [String] = []

        if m.schemaVersion != 1 {
            problems.append("schemaVersion: must be 1")
        }
        if !matches(m.modelId, pattern: modelIdRegex) {
            problems.append("modelId: must match \(modelIdRegex)")
        }
        if !matches(m.version, pattern: semverRegex) {
            problems.append("version: must be semver")
        }
        if m.task.isEmpty || m.task.count > 80 {
            problems.append("task: length must be 1...80")
        }
        if !isValidISO8601DateTime(m.createdAt) {
            problems.append("createdAt: must be a valid calendar ISO-8601 date-time with timezone offset")
        }

        if !matches(m.file.path, pattern: onnxPathRegex) {
            problems.append("file.path: must be a bare .onnx filename matching v1 schema ('\(m.file.path)')")
        }
        if !matches(m.file.sha256, pattern: sha256Regex) {
            problems.append("file.sha256: must be 64 lowercase hex characters")
        }
        if m.file.bytes <= 0 || m.file.bytes > maxSafeInteger {
            problems.append("file.bytes: must be in 1...\(maxSafeInteger)")
        }

        if m.input.name.isEmpty {
            problems.append("input.name: must be non-empty")
        }
        if m.input.layout != "NCHW" {
            problems.append("input.layout: must be NCHW")
        }
        if !(16...1024).contains(m.input.width) {
            problems.append("input.width: must be in 16...1024")
        }
        if !(16...1024).contains(m.input.height) {
            problems.append("input.height: must be in 16...1024")
        }
        if m.input.channels != 3 {
            problems.append("input.channels: must be 3")
        }
        if m.input.colorSpace != "srgb" {
            problems.append("input.colorSpace: must be srgb")
        }
        if m.input.preprocessing != PreprocessV1.identifier {
            problems.append("input.preprocessing: must be \(PreprocessV1.identifier)")
        }
        if m.input.mean.count != 3 || !m.input.mean.allSatisfy(\.isFinite) {
            problems.append("input.mean: must contain 3 finite numbers")
        }
        if m.input.std.count != 3 || !m.input.std.allSatisfy({ $0.isFinite && $0 > 0 }) {
            problems.append("input.std: must contain 3 finite numbers > 0")
        }

        if m.output.name.isEmpty {
            problems.append("output.name: must be non-empty")
        }
        if !m.output.temperature.isFinite || m.output.temperature <= 0 {
            problems.append("output.temperature: must be finite and > 0")
        }

        if !(2...16).contains(m.classes.count) {
            problems.append("classes: must contain between 2 and 16 classes")
        }
        var seenIds = Set<String>()
        for (idx, cls) in m.classes.enumerated() {
            if !matches(cls.id, pattern: classIdRegex) {
                problems.append("classes[\(idx)].id: must match \(classIdRegex)")
            }
            if cls.label.isEmpty || cls.label.count > 60 {
                problems.append("classes[\(idx)].label: length must be 1...60")
            }
            if cls.description.count > 400 {
                problems.append("classes[\(idx)].description: length must be <= 400")
            }
            if !seenIds.insert(cls.id).inserted {
                problems.append("classes: class ids must be unique (duplicate '\(cls.id)')")
            }
        }

        if !m.decision.minConfidence.isFinite || m.decision.minConfidence <= 0 || m.decision.minConfidence > 1 {
            problems.append("decision.minConfidence: must be in (0, 1]")
        }
        if m.provenance.dataset.isEmpty {
            problems.append("provenance.dataset: must be non-empty")
        }

        if m.kind == .released {
            let hasReport = (m.evaluation.report?.isEmpty == false)
            if m.evaluation.status != .passed || !hasReport {
                problems.append("evaluation: a released model requires evaluation.status 'passed' and a non-empty report path")
            }
        }
        if (m.kind == .syntheticFixture || m.kind == .smoke) && m.evaluation.status == .passed {
            problems.append("evaluation.status: synthetic or smoke models cannot pass the ripeness evaluation gate")
        }

        return problems
    }

    /// Validates an ISO-8601 date-time with timezone offset against both `ISO8601DateFormatter`
    /// and a strict proleptic Gregorian calendar component check (rejects impossible dates like `2026-02-31`).
    public static func isValidISO8601DateTime(_ raw: String) -> Bool {
        let nsRaw = raw as NSString
        let range = NSRange(location: 0, length: nsRaw.length)
        guard let match = isoDateTimeCaptureRegex.firstMatch(in: raw, options: [], range: range),
              match.range == range else {
            return false
        }

        func captureInt(_ index: Int) -> Int? {
            let r = match.range(at: index)
            guard r.location != NSNotFound else { return nil }
            return Int(nsRaw.substring(with: r))
        }

        guard let year = captureInt(1),
              let month = captureInt(2),
              let day = captureInt(3),
              let hour = captureInt(4),
              let minute = captureInt(5),
              let second = captureInt(6) else {
            return false
        }

        guard (1...12).contains(month),
              (1...31).contains(day),
              (0...23).contains(hour),
              (0...59).contains(minute),
              (0...59).contains(second) else {
            return false
        }

        let tzRange = match.range(at: 8)
        let tzString = nsRaw.substring(with: tzRange)
        let offsetSeconds: Int
        if tzString == "Z" {
            offsetSeconds = 0
        } else {
            guard let tzHour = captureInt(10),
                  let tzMinute = captureInt(11),
                  (0...23).contains(tzHour),
                  (0...59).contains(tzMinute) else {
                return false
            }
            let sign = nsRaw.substring(with: match.range(at: 9)) == "-" ? -1 : 1
            offsetSeconds = sign * (tzHour * 3600 + tzMinute * 60)
        }

        guard let timeZone = TimeZone(secondsFromGMT: offsetSeconds) else {
            return false
        }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let expectedComponents = DateComponents(
            calendar: calendar,
            timeZone: timeZone,
            year: year,
            month: month,
            day: day,
            hour: hour,
            minute: minute,
            second: second
        )
        guard expectedComponents.isValidDate(in: calendar),
              let calendarDate = calendar.date(from: expectedComponents) else {
            return false
        }

        let hasFractional = match.range(at: 7).location != NSNotFound
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = hasFractional
            ? [.withInternetDateTime, .withFractionalSeconds]
            : [.withInternetDateTime]

        guard let parsed = formatter.date(from: raw) else {
            return false
        }

        // Verify parsed date round-trips to the exact input calendar components in the declared offset
        let roundTrip = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: parsed)
        guard roundTrip.year == year,
              roundTrip.month == month,
              roundTrip.day == day,
              roundTrip.hour == hour,
              roundTrip.minute == minute,
              roundTrip.second == second else {
            return false
        }

        // Ensure fractional seconds don't shift outside the same second
        let delta = parsed.timeIntervalSince(calendarDate)
        return delta >= -0.001 && delta < 1.0
    }

    private static func checkExactKeys(
        _ dict: [String: Any],
        required: Set<String>,
        path: String,
        into problems: inout [String]
    ) {
        for key in required.sorted() where dict[key] == nil {
            problems.append("\(path).\(key): missing required property")
        }
        for key in dict.keys.sorted() where !required.contains(key) {
            problems.append("\(path).\(key): unexpected property")
        }
    }

    private static func matches(_ value: String, pattern: String) -> Bool {
        value.range(of: pattern, options: .regularExpression) != nil
    }
}

// MARK: - Core ML Sidecar Contract (`coreml.json`, exact match to `ml/ripecheck_ml/export_coreml.py`)

/// Sidecar contract (`coreml.json`) paired next to strict v1 `model.json` for iOS Core ML bundles.
/// Matches the exact unified `ripecheck-coreml-v1` schema emitted by `ml/ripecheck_ml/export_coreml.py`.
public struct CoreMLSidecarMetadata: Equatable, Hashable, Codable, Sendable {
    public static let expectedSchemaVersion = "ripecheck-coreml-v1"
    public static let expectedPackageName = "RipeCheck.mlpackage"

    public let schemaVersion: String
    public let modelId: String
    public let modelVersion: String
    /// Lowercase SHA-256 hex over the exact raw bytes of `model.json`.
    public let modelJsonSha256: String
    /// Lowercase SHA-256 hex matching `model.json` -> `file.sha256`.
    public let onnxSha256: String
    /// Nullable lowercase SHA-256 hex of the source PyTorch checkpoint (`best.pt`).
    public let checkpointSha256: String?
    /// Raw `.mlpackage` directory name next to `coreml.json` (`"RipeCheck.mlpackage"` only).
    public let packageName: String
    /// SHA-256 of UTF-8 manifest lines `<lowercase_sha256>  <relative_posix_path>\n` sorted by UTF-8 path bytes.
    public let packageSha256: String
    /// Total regular-file byte size across the `.mlpackage` directory.
    public let packageBytes: Int
    /// Total regular-file count across the `.mlpackage` directory.
    public let fileCount: Int
    /// Must be `"float32"` for ONNX parity.
    public let precision: String
    /// Explicit Core ML tensor input name (`"input"`).
    public let inputName: String
    /// Explicit 4D NCHW shape `[1, 3, H, W]`.
    public let inputShape: [Int]
    /// Explicit Core ML raw logits output name (`"logits"`).
    public let outputName: String
    /// Ordered class IDs matching `model.json` -> `classes[i].id`.
    public let classes: [String]
    /// Nullable lowercase SHA-256 hex of `export_coreml_parity.json`.
    public let parityReportSha256: String?
    /// Nullable lowercase SHA-256 hex of the release gate report.
    public let releaseReportSha256: String?

    enum CodingKeys: String, CodingKey {
        case schemaVersion
        case modelId
        case modelVersion
        case modelJsonSha256
        case onnxSha256
        case checkpointSha256
        case packageName
        case packageSha256
        case packageBytes
        case fileCount
        case precision
        case inputName
        case inputShape
        case outputName
        case classes
        case parityReportSha256
        case releaseReportSha256
    }

    public init(
        schemaVersion: String = CoreMLSidecarMetadata.expectedSchemaVersion,
        modelId: String,
        modelVersion: String,
        modelJsonSha256: String,
        onnxSha256: String,
        checkpointSha256: String? = nil,
        packageName: String = CoreMLSidecarMetadata.expectedPackageName,
        packageSha256: String,
        packageBytes: Int,
        fileCount: Int,
        precision: String = "float32",
        inputName: String = "input",
        inputShape: [Int],
        outputName: String = "logits",
        classes: [String],
        parityReportSha256: String? = nil,
        releaseReportSha256: String? = nil
    ) {
        self.schemaVersion = schemaVersion
        self.modelId = modelId
        self.modelVersion = modelVersion
        self.modelJsonSha256 = modelJsonSha256
        self.onnxSha256 = onnxSha256
        self.checkpointSha256 = checkpointSha256
        self.packageName = packageName
        self.packageSha256 = packageSha256
        self.packageBytes = packageBytes
        self.fileCount = fileCount
        self.precision = precision
        self.inputName = inputName
        self.inputShape = inputShape
        self.outputName = outputName
        self.classes = classes
        self.parityReportSha256 = parityReportSha256
        self.releaseReportSha256 = releaseReportSha256
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.schemaVersion = try c.decode(String.self, forKey: .schemaVersion)
        self.modelId = try c.decode(String.self, forKey: .modelId)
        self.modelVersion = try c.decode(String.self, forKey: .modelVersion)
        self.modelJsonSha256 = try c.decode(String.self, forKey: .modelJsonSha256)
        self.onnxSha256 = try c.decode(String.self, forKey: .onnxSha256)
        self.checkpointSha256 = try Self.decodeRequiredNullableString(from: c, forKey: .checkpointSha256)
        self.packageName = try c.decode(String.self, forKey: .packageName)
        self.packageSha256 = try c.decode(String.self, forKey: .packageSha256)
        self.packageBytes = try c.decode(Int.self, forKey: .packageBytes)
        self.fileCount = try c.decode(Int.self, forKey: .fileCount)
        self.precision = try c.decode(String.self, forKey: .precision)
        self.inputName = try c.decode(String.self, forKey: .inputName)
        self.inputShape = try c.decode([Int].self, forKey: .inputShape)
        self.outputName = try c.decode(String.self, forKey: .outputName)
        self.classes = try c.decode([String].self, forKey: .classes)
        self.parityReportSha256 = try Self.decodeRequiredNullableString(from: c, forKey: .parityReportSha256)
        self.releaseReportSha256 = try Self.decodeRequiredNullableString(from: c, forKey: .releaseReportSha256)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(schemaVersion, forKey: .schemaVersion)
        try c.encode(modelId, forKey: .modelId)
        try c.encode(modelVersion, forKey: .modelVersion)
        try c.encode(modelJsonSha256, forKey: .modelJsonSha256)
        try c.encode(onnxSha256, forKey: .onnxSha256)
        try c.encode(checkpointSha256, forKey: .checkpointSha256)
        try c.encode(packageName, forKey: .packageName)
        try c.encode(packageSha256, forKey: .packageSha256)
        try c.encode(packageBytes, forKey: .packageBytes)
        try c.encode(fileCount, forKey: .fileCount)
        try c.encode(precision, forKey: .precision)
        try c.encode(inputName, forKey: .inputName)
        try c.encode(inputShape, forKey: .inputShape)
        try c.encode(outputName, forKey: .outputName)
        try c.encode(classes, forKey: .classes)
        try c.encode(parityReportSha256, forKey: .parityReportSha256)
        try c.encode(releaseReportSha256, forKey: .releaseReportSha256)
    }

    private static func decodeRequiredNullableString(
        from container: KeyedDecodingContainer<CodingKeys>,
        forKey key: CodingKeys
    ) throws -> String? {
        guard container.contains(key) else {
            throw DecodingError.keyNotFound(
                key,
                DecodingError.Context(
                    codingPath: container.codingPath,
                    debugDescription: "Missing required nullable key '\(key.stringValue)'"
                )
            )
        }
        if try container.decodeNil(forKey: key) {
            return nil
        }
        return try container.decode(String.self, forKey: key)
    }
}

public enum CoreMLSidecarParseResult: Equatable, Sendable {
    case valid(CoreMLSidecarMetadata)
    case invalid(problems: [String])
}

public enum CoreMLSidecarValidator {
    private static let sha256Regex = "^[a-f0-9]{64}$"
    private static let modelIdRegex = "^[a-z0-9][a-z0-9-]{1,63}$"
    private static let semverRegex = #"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$"#

    private static let requiredKeys: Set<String> = [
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
    ]

    public static func parse(
        jsonData: Data,
        matching modelMetadata: ModelMetadata,
        modelJsonData: Data? = nil
    ) -> CoreMLSidecarParseResult {
        guard let rawObject = try? JSONSerialization.jsonObject(with: jsonData, options: []),
              let dict = rawObject as? [String: Any] else {
            return .invalid(problems: ["coreml.json: expected a JSON object"])
        }

        var problems: [String] = []
        for key in requiredKeys.sorted() where dict[key] == nil {
            problems.append("coreml.json.\(key): missing required property")
        }
        for key in dict.keys.sorted() where !requiredKeys.contains(key) {
            problems.append("coreml.json.\(key): unexpected property")
        }
        if !problems.isEmpty {
            return .invalid(problems: problems)
        }

        let decoded: CoreMLSidecarMetadata
        do {
            decoded = try JSONDecoder().decode(CoreMLSidecarMetadata.self, from: jsonData)
        } catch {
            return .invalid(problems: ["coreml.json: \(error.localizedDescription)"])
        }

        if decoded.schemaVersion != CoreMLSidecarMetadata.expectedSchemaVersion {
            problems.append("coreml.json.schemaVersion: must be '\(CoreMLSidecarMetadata.expectedSchemaVersion)'")
        }
        if decoded.modelId.range(of: modelIdRegex, options: .regularExpression) == nil {
            problems.append("coreml.json.modelId: must match contract modelId pattern")
        }
        if decoded.modelId != modelMetadata.modelId {
            problems.append("coreml.json.modelId: does not match model.json ('\(modelMetadata.modelId)')")
        }
        if decoded.modelVersion.range(of: semverRegex, options: .regularExpression) == nil {
            problems.append("coreml.json.modelVersion: must be semver")
        }
        if decoded.modelVersion != modelMetadata.version {
            problems.append("coreml.json.modelVersion: does not match model.json ('\(modelMetadata.version)')")
        }
        if decoded.packageName != CoreMLSidecarMetadata.expectedPackageName {
            problems.append("coreml.json.packageName: must be '\(CoreMLSidecarMetadata.expectedPackageName)' (raw .mlpackage only)")
        }

        for (label, value) in [
            ("modelJsonSha256", decoded.modelJsonSha256),
            ("onnxSha256", decoded.onnxSha256),
            ("packageSha256", decoded.packageSha256),
        ] {
            if value.range(of: sha256Regex, options: .regularExpression) == nil {
                problems.append("coreml.json.\(label): must be 64 lowercase hex characters")
            }
        }

        if let modelJsonData {
            let actualModelJsonSha = ChecksumUtility.sha256Hex(of: modelJsonData)
            if decoded.modelJsonSha256 != actualModelJsonSha {
                problems.append("coreml.json.modelJsonSha256: model.json checksum mismatch")
            }
        }
        if decoded.onnxSha256 != modelMetadata.file.sha256 {
            problems.append("coreml.json.onnxSha256: does not match model.json file.sha256")
        }

        for (label, optValue) in [
            ("checkpointSha256", decoded.checkpointSha256),
            ("parityReportSha256", decoded.parityReportSha256),
            ("releaseReportSha256", decoded.releaseReportSha256),
        ] {
            if let val = optValue, val.range(of: sha256Regex, options: .regularExpression) == nil {
                problems.append("coreml.json.\(label): must be null or 64 lowercase hex characters")
            }
        }

        if decoded.packageBytes <= 0 {
            problems.append("coreml.json.packageBytes: must be a positive integer")
        }
        if decoded.fileCount <= 0 {
            problems.append("coreml.json.fileCount: must be a positive integer")
        }
        if decoded.precision != "float32" {
            problems.append("coreml.json.precision: must be 'float32'")
        }
        if decoded.inputName != "input" || decoded.inputName != modelMetadata.input.name {
            problems.append("coreml.json.inputName: must be 'input' and match model.json")
        }
        if decoded.outputName != "logits" || decoded.outputName != modelMetadata.output.name {
            problems.append("coreml.json.outputName: must be 'logits' and match model.json")
        }

        let expectedShape = [1, modelMetadata.input.channels, modelMetadata.input.height, modelMetadata.input.width]
        if decoded.inputShape.count != 4
            || decoded.inputShape[0] != 1
            || decoded.inputShape[1] != 3
            || !(16...1024).contains(decoded.inputShape[2])
            || !(16...1024).contains(decoded.inputShape[3]) {
            problems.append("coreml.json.inputShape: must be [1, 3, H, W] with H, W in 16...1024")
        } else if decoded.inputShape != expectedShape {
            problems.append("coreml.json.inputShape: \(decoded.inputShape) disagrees with model.json \(expectedShape)")
        }

        let expectedClasses = modelMetadata.classes.map(\.id)
        if !(2...16).contains(decoded.classes.count)
            || decoded.classes.contains(where: \.isEmpty)
            || Set(decoded.classes).count != decoded.classes.count {
            problems.append("coreml.json.classes: must be 2...16 unique non-empty class IDs")
        } else if decoded.classes != expectedClasses {
            problems.append("coreml.json.classes: \(decoded.classes) disagrees with model.json \(expectedClasses)")
        }

        return problems.isEmpty ? .valid(decoded) : .invalid(problems: problems)
    }
}

// MARK: - Deterministic SHA-256 Package Manifest Verification

public struct MLPackageManifestDigest: Equatable, Sendable {
    public let sha256Hex: String
    public let byteCount: Int
    public let fileCount: Int
    public let manifestText: String

    public init(sha256Hex: String, byteCount: Int, fileCount: Int, manifestText: String) {
        self.sha256Hex = sha256Hex
        self.byteCount = byteCount
        self.fileCount = fileCount
        self.manifestText = manifestText
    }
}

public enum PackageChecksumError: Error, Equatable, LocalizedError {
    case missingDirectory
    case notADirectory
    case symlinkNotAllowed(String)
    case unexpectedFileType(String)
    case hiddenOrUnexpectedFile(String)
    case emptyPackage

    public var errorDescription: String? {
        switch self {
        case .missingDirectory:
            return "Core ML package directory does not exist."
        case .notADirectory:
            return "Core ML package path must be a directory bundle."
        case .symlinkNotAllowed(let path):
            return "Symlinks are forbidden inside a verified Core ML package: \(path)"
        case .unexpectedFileType(let path):
            return "Unexpected special file inside Core ML package: \(path)"
        case .hiddenOrUnexpectedFile(let path):
            return "Hidden or unexpected file inside Core ML package: \(path)"
        case .emptyPackage:
            return "Core ML package contains no regular files."
        }
    }
}

public enum ChecksumUtility {
    private static let unexpectedFileNames: Set<String> = [
        ".ds_store", "thumbs.db", "desktop.ini",
    ]

    public static func sha256Hex(of data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Computes the canonical deterministic `.mlpackage` directory manifest SHA-256 matching
    /// `ml/ripecheck_ml/export_coreml.py`:
    /// - Uses POSIX `opendir`/`readdir` + `lstat` so AppleDouble (`._*`) and hidden files are never hidden by Foundation.
    /// - Rejects symlinks (at root or anywhere inside), non-regular special files,
    ///   hidden/dot segments (`.DS_Store`, `._*`, any segment starting with `.`), and OS junk (`Thumbs.db`, `desktop.ini`).
    /// - Computes lowercase SHA-256 for every regular file.
    /// - Formats UTF-8 lines `<lowercase_sha256>  <relative_posix_path>\n` sorted by UTF-8 path bytes.
    /// - Hashes the complete UTF-8 manifest text with SHA-256.
    public static func digestForMLPackage(at directoryURL: URL) throws -> MLPackageManifestDigest {
        let standardizedRoot = directoryURL.standardizedFileURL

        var rootStat = stat()
        guard lstat(standardizedRoot.path, &rootStat) == 0 else {
            throw PackageChecksumError.missingDirectory
        }
        let rootMode = rootStat.st_mode & S_IFMT
        if rootMode == S_IFLNK {
            throw PackageChecksumError.symlinkNotAllowed(standardizedRoot.lastPathComponent)
        }
        guard rootMode == S_IFDIR else {
            throw PackageChecksumError.notADirectory
        }

        var entries: [(relativePosixPath: String, fileSHA256: String, byteCount: Int)] = []

        func readChildNames(in path: String) throws -> [String] {
            guard let dir = opendir(path) else {
                throw PackageChecksumError.missingDirectory
            }
            defer { closedir(dir) }
            var names: [String] = []
            while let ent = readdir(dir) {
                let name = withUnsafePointer(to: ent.pointee.d_name) { ptr in
                    ptr.withMemoryRebound(to: CChar.self, capacity: Int(NAME_MAX) + 1) {
                        String(cString: $0)
                    }
                }
                if name == "." || name == ".." {
                    continue
                }
                names.append(name)
            }
            return names.sorted { $0.utf8.lexicographicallyPrecedes($1.utf8) }
        }

        func walk(currentURL: URL, relPrefix: String) throws {
            let childNames = try readChildNames(in: currentURL.path)
            for name in childNames {
                let relPath = relPrefix.isEmpty ? name : "\(relPrefix)/\(name)"
                let lowered = name.lowercased()
                if name.hasPrefix(".") || unexpectedFileNames.contains(lowered) {
                    throw PackageChecksumError.hiddenOrUnexpectedFile(relPath)
                }

                let childURL = currentURL.appendingPathComponent(name)
                var childStat = stat()
                guard lstat(childURL.path, &childStat) == 0 else {
                    throw PackageChecksumError.unexpectedFileType(relPath)
                }
                let mode = childStat.st_mode & S_IFMT
                if mode == S_IFLNK {
                    throw PackageChecksumError.symlinkNotAllowed(relPath)
                }
                if mode == S_IFDIR {
                    try walk(currentURL: childURL, relPrefix: relPath)
                    continue
                }
                guard mode == S_IFREG else {
                    throw PackageChecksumError.unexpectedFileType(relPath)
                }

                let data = try Data(contentsOf: childURL)
                entries.append((
                    relativePosixPath: relPath,
                    fileSHA256: sha256Hex(of: data),
                    byteCount: data.count
                ))
            }
        }

        try walk(currentURL: standardizedRoot, relPrefix: "")

        guard !entries.isEmpty else {
            throw PackageChecksumError.emptyPackage
        }

        // Sort strictly by raw UTF-8 path bytes
        entries.sort { lhs, rhs in
            lhs.relativePosixPath.utf8.lexicographicallyPrecedes(rhs.relativePosixPath.utf8)
        }

        let manifestText = entries
            .map { "\($0.fileSHA256)  \($0.relativePosixPath)\n" }
            .joined()
        let totalBytes = entries.reduce(0) { $0 + $1.byteCount }
        let manifestHash = sha256Hex(of: Data(manifestText.utf8))

        return MLPackageManifestDigest(
            sha256Hex: manifestHash,
            byteCount: totalBytes,
            fileCount: entries.count,
            manifestText: manifestText
        )
    }

    public static func verifyMLPackage(
        at directoryURL: URL,
        against sidecar: CoreMLSidecarMetadata
    ) -> Result<MLPackageManifestDigest, Error> {
        do {
            let actual = try digestForMLPackage(at: directoryURL)
            guard actual.sha256Hex == sidecar.packageSha256,
                  actual.byteCount == sidecar.packageBytes,
                  actual.fileCount == sidecar.fileCount else {
                return .failure(NSError(
                    domain: "RipeCheckCore.Checksum",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Core ML package manifest digest, byte size, or file count does not match coreml.json."]
                ))
            }
            return .success(actual)
        } catch {
            return .failure(error)
        }
    }
}
