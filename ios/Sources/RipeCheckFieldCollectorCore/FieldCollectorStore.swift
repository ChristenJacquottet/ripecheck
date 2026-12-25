import Foundation
import RipeCheckCore

/// Exact 4-class retrospective ripeness stage matching `ml/configs/labels.toml`
/// and `supabase/migrations/001_field_collector.sql` (`public.ripeness_stage`).
/// Internal flesh defects are recorded separately (never mixed into the 4-class stage).
public enum CutCheckStage: String, Codable, CaseIterable, Identifiable, Sendable {
    case firm
    case breaking
    case ready
    case overripe

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .firm: return "Firm (unripe)"
        case .breaking: return "Breaking (almost ready)"
        case .ready: return "Ready (ripe)"
        case .overripe: return "Overripe"
        }
    }
}

/// Fruit-level split assignment matching `public.field_split_role` in `001_field_collector.sql`.
/// Assigned once before the first capture and never reassigned.
public enum FieldSplitRole: String, Codable, CaseIterable, Identifiable, Sendable {
    case unassigned
    case train
    case val
    case phoneTestHoldout = "phone_test_holdout"

    public static let assignableCases: [FieldSplitRole] = [.train, .val, .phoneTestHoldout]

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .unassigned: return "Unassigned"
        case .train: return "Train"
        case .val: return "Validation"
        case .phoneTestHoldout: return "Holdout (test)"
        }
    }
}

/// Internal browning severity observed during a destructive cut check.
public enum BrowningLevel: String, Codable, CaseIterable, Identifiable, Sendable {
    case none
    case slight
    case heavy

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .none: return "None"
        case .slight: return "Slight"
        case .heavy: return "Heavy"
        }
    }
}

/// Stable fruit-level identity and split metadata persisted locally and mirrored to `public.field_fruits`.
public struct FieldFruitMetadata: Equatable, Hashable, Codable, Sendable {
    public let fruitUUID: UUID
    public let fruitCode: String
    public let sessionId: String
    public let cultivar: String
    public let sourceContext: String
    public var splitRole: FieldSplitRole
    public var perceivedFirmnessInitial: Int?
    public var notes: String
    public let createdAt: String
    public var remoteCreatedAt: String?
    public var remoteSplitAssignedAt: String?
    public var remoteGroundTruthSyncedAt: String?

    public init(
        fruitUUID: UUID = UUID(),
        fruitCode: String,
        sessionId: String,
        cultivar: String = "hass",
        sourceContext: String = "home",
        splitRole: FieldSplitRole,
        perceivedFirmnessInitial: Int? = nil,
        notes: String = "",
        createdAt: String,
        remoteCreatedAt: String? = nil,
        remoteSplitAssignedAt: String? = nil,
        remoteGroundTruthSyncedAt: String? = nil
    ) {
        self.fruitUUID = fruitUUID
        self.fruitCode = fruitCode
        self.sessionId = sessionId
        self.cultivar = cultivar
        self.sourceContext = sourceContext
        self.splitRole = splitRole
        self.perceivedFirmnessInitial = perceivedFirmnessInitial
        self.notes = notes
        self.createdAt = createdAt
        self.remoteCreatedAt = remoteCreatedAt
        self.remoteSplitAssignedAt = remoteSplitAssignedAt
        self.remoteGroundTruthSyncedAt = remoteGroundTruthSyncedAt
    }

    public var fruitUUIDLowercase: String {
        fruitUUID.uuidString.lowercased()
    }
}

/// Retrospective ground truth attached to a tracked `fruitId` once the fruit reaches ready / is cut.
public struct FruitGroundTruth: Equatable, Hashable, Codable, Sendable {
    public let fruitId: String
    /// Calendar day `YYYY-MM-DD` (local time) when the fruit first reached ready.
    public var readyDate: String?
    /// Calendar day `YYYY-MM-DD` (local time) — last day still good to eat.
    public var readyEndDate: String?
    /// Calendar day `YYYY-MM-DD` (local time) when the destructive cut check occurred.
    public var cutCheckDate: String?
    /// Exact 4-class stage (`firm`, `breaking`, `ready`, `overripe`).
    public var cutCheckStage: CutCheckStage?
    /// Observed flesh colour at cut check (e.g., `Creamy yellow`, `Pale green`, `Dark yellow`).
    public var fleshColour: String?
    /// Observed internal browning severity (`none`, `slight`, `heavy`).
    public var browning: BrowningLevel?
    /// Whether vascular streaking was present inside the flesh.
    public var vascularStreaking: Bool
    /// Whether internal bruising was present inside the flesh.
    public var bruising: Bool
    /// Separate flag for inedible internal defect (kept distinct from the 4-class ripeness stage).
    public var internalDefect: Bool
    /// Optional local filename of the cut-open fruit photo saved in `photos/`.
    public var cutPhotoFile: String?
    /// Optional SHA-256 hex digest of the local cut-open fruit photo.
    public var cutPhotoSHA256: String?
    /// Internal flesh condition notes (e.g., `ok`, `brown-spots`, `vascular-streaking`, `bruised`).
    public var cutCheckNotes: String
    public var cultivar: String
    /// Optional destructive penetrometer reading in Newtons at cut check.
    public var firmnessNewtons: Double?
    public var updatedAt: String

    public init(
        fruitId: String,
        readyDate: String? = nil,
        readyEndDate: String? = nil,
        cutCheckDate: String? = nil,
        cutCheckStage: CutCheckStage? = nil,
        fleshColour: String? = nil,
        browning: BrowningLevel? = nil,
        vascularStreaking: Bool = false,
        bruising: Bool = false,
        internalDefect: Bool = false,
        cutPhotoFile: String? = nil,
        cutPhotoSHA256: String? = nil,
        cutCheckNotes: String = "",
        cultivar: String = "Hass",
        firmnessNewtons: Double? = nil,
        updatedAt: String
    ) {
        self.fruitId = fruitId
        self.readyDate = readyDate
        self.readyEndDate = readyEndDate
        self.cutCheckDate = cutCheckDate
        self.cutCheckStage = cutCheckStage
        self.fleshColour = fleshColour
        self.browning = browning
        self.vascularStreaking = vascularStreaking
        self.bruising = bruising
        self.internalDefect = internalDefect
        self.cutPhotoFile = cutPhotoFile
        self.cutPhotoSHA256 = cutPhotoSHA256
        self.cutCheckNotes = cutCheckNotes
        self.cultivar = cultivar
        self.firmnessNewtons = firmnessNewtons
        self.updatedAt = updatedAt
    }

    public var structuredCutSummary: String {
        var parts: [String] = []
        if let stage = cutCheckStage { parts.append(stage.rawValue) }
        if let flesh = fleshColour, !flesh.isEmpty { parts.append("flesh=\(flesh)") }
        if let browning { parts.append("browning=\(browning.rawValue)") }
        if vascularStreaking { parts.append("vascular-streaking") }
        if bruising { parts.append("bruising") }
        if internalDefect { parts.append("internal-defect") }
        if !cutCheckNotes.isEmpty { parts.append(cutCheckNotes) }
        return parts.joined(separator: "; ")
    }
}

public struct FieldCropPayload: Equatable, Hashable, Codable, Sendable {
    public let x: Int
    public let y: Int
    public let size: Int

    public init(x: Int, y: Int, size: Int) {
        self.x = x
        self.y = y
        self.size = size
    }
}

/// Field Collector capture record.
///
/// Exported JSONL satisfies both `docs/MODEL_CONTRACT.md` / `ripecheck-ml datasets import-field`
/// (always encoding the 4 nullable prediction/model keys explicitly as JSON `null` when unavailable)
/// AND `ripecheck-ml datasets pull-field --bundle` (`split_role`, `session_id`, `utc_offset_min`,
/// `image_sha256`, stable `capture_id` / `fruit_uuid`, allowlisted camera telemetry).
public struct FieldCaptureRecord: Equatable, Hashable, Codable, Identifiable, Sendable {
    public var id: String { sampleId }

    public let sampleId: String
    public let captureId: UUID
    public let fruitUUID: UUID
    public let source: String
    public let status: String
    public let topClass: String?
    public let probabilities: [String: Double]?
    public let modelId: String?
    public let modelVersion: String?
    public let fruitId: String
    public let sessionId: String
    public let splitRole: FieldSplitRole
    public let capturedAt: String
    public let utcOffsetMin: Int
    public let device: String
    public var notes: String
    public let imageFile: String
    public let imageWidth: Int
    public let imageHeight: Int
    public let crop: FieldCropPayload
    public let appMode: AppMode
    public let imageSource: String
    /// Web-compatible firmness label derived from `perceivedFirmness` (1-5).
    public let firmnessAnswer: String?
    /// Owner's perceived firmness on a 1 (rock hard) to 5 (very soft) scale.
    public let perceivedFirmness: Int?
    public let qualityIssue: String?
    public let viewIndex: Int
    public let photoSHA256: String
    public let exif: CaptureEXIFTelemetry
    public var cutCheckStage: CutCheckStage?
    public var cutCheckDate: String?
    public var internalDefect: Bool
    public var readyDate: String?
    public var readyEndDate: String?
    public var syncedAt: String?

    enum CodingKeys: String, CodingKey {
        case sampleId = "sample_id"
        case captureId = "capture_id"
        case fruitUUID = "fruit_uuid"
        case source
        case status
        case topClass = "top_class"
        case probabilities
        case modelId = "model_id"
        case modelVersion = "model_version"
        case fruitId = "fruit_id"
        case sessionId = "session_id"
        case splitRole = "split_role"
        case capturedAt = "captured_at"
        case utcOffsetMin = "utc_offset_min"
        case device
        case notes
        case imageFile = "image_file"
        case imageWidth = "image_width"
        case imageHeight = "image_height"
        case crop
        case appMode = "app_mode"
        case imageSource = "image_source"
        case firmnessAnswer = "firmness_answer"
        case perceivedFirmness = "perceived_firmness"
        case qualityIssue = "quality_issue"
        case viewIndex = "view_index"
        case imageSHA256 = "image_sha256"
        case photoSHA256Legacy = "photo_sha256"
        case exif
        case exposureS = "exposure_s"
        case iso
        case wbMode = "wb_mode"
        case wbRed = "wb_red"
        case wbGreen = "wb_green"
        case wbBlue = "wb_blue"
        case cutCheckStage = "cut_check_stage"
        case cutCheckDate = "cut_check_date"
        case internalDefect = "internal_defect"
        case readyDate = "ready_date"
        case readyEndDate = "ready_end_date"
        case syncedAt = "synced_at"
    }

    public init(
        sampleId: String,
        captureId: UUID = UUID(),
        fruitUUID: UUID = UUID(),
        source: String = "field",
        status: String,
        topClass: String?,
        probabilities: [String: Double]?,
        modelId: String?,
        modelVersion: String?,
        fruitId: String,
        sessionId: String,
        splitRole: FieldSplitRole,
        capturedAt: String,
        utcOffsetMin: Int,
        device: String,
        notes: String,
        imageFile: String,
        imageWidth: Int,
        imageHeight: Int,
        crop: FieldCropPayload,
        appMode: AppMode,
        imageSource: String,
        firmnessAnswer: String?,
        perceivedFirmness: Int?,
        qualityIssue: String?,
        viewIndex: Int,
        photoSHA256: String,
        exif: CaptureEXIFTelemetry,
        cutCheckStage: CutCheckStage? = nil,
        cutCheckDate: String? = nil,
        internalDefect: Bool = false,
        readyDate: String? = nil,
        readyEndDate: String? = nil,
        syncedAt: String? = nil
    ) {
        self.sampleId = sampleId
        self.captureId = captureId
        self.fruitUUID = fruitUUID
        self.source = source
        self.status = status
        self.topClass = topClass
        self.probabilities = probabilities
        self.modelId = modelId
        self.modelVersion = modelVersion
        self.fruitId = fruitId
        self.sessionId = sessionId
        self.splitRole = splitRole
        self.capturedAt = capturedAt
        self.utcOffsetMin = utcOffsetMin
        self.device = device
        self.notes = notes
        self.imageFile = imageFile
        self.imageWidth = imageWidth
        self.imageHeight = imageHeight
        self.crop = crop
        self.appMode = appMode
        self.imageSource = imageSource
        self.firmnessAnswer = firmnessAnswer
        self.perceivedFirmness = perceivedFirmness
        self.qualityIssue = qualityIssue
        self.viewIndex = viewIndex
        self.photoSHA256 = photoSHA256
        self.exif = exif
        self.cutCheckStage = cutCheckStage
        self.cutCheckDate = cutCheckDate
        self.internalDefect = internalDefect
        self.readyDate = readyDate
        self.readyEndDate = readyEndDate
        self.syncedAt = syncedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.sampleId = try c.decode(String.self, forKey: .sampleId)
        if let rawCapId = try c.decodeIfPresent(String.self, forKey: .captureId),
           let parsedCap = UUID(uuidString: rawCapId) {
            self.captureId = parsedCap
        } else {
            self.captureId = UUID()
        }
        if let rawFruitUUID = try c.decodeIfPresent(String.self, forKey: .fruitUUID),
           let parsedFruit = UUID(uuidString: rawFruitUUID) {
            self.fruitUUID = parsedFruit
        } else {
            self.fruitUUID = UUID()
        }
        self.source = try c.decode(String.self, forKey: .source)
        self.status = try c.decode(String.self, forKey: .status)
        self.topClass = try c.decodeIfPresent(String.self, forKey: .topClass)
        self.probabilities = try c.decodeIfPresent([String: Double].self, forKey: .probabilities)
        self.modelId = try c.decodeIfPresent(String.self, forKey: .modelId)
        self.modelVersion = try c.decodeIfPresent(String.self, forKey: .modelVersion)
        self.fruitId = try c.decode(String.self, forKey: .fruitId)
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? "local-session"
        self.splitRole = try c.decodeIfPresent(FieldSplitRole.self, forKey: .splitRole) ?? .train
        self.capturedAt = try c.decode(String.self, forKey: .capturedAt)
        self.utcOffsetMin = try c.decodeIfPresent(Int.self, forKey: .utcOffsetMin) ?? 0
        self.device = try c.decode(String.self, forKey: .device)
        self.notes = try c.decode(String.self, forKey: .notes)
        self.imageFile = try c.decode(String.self, forKey: .imageFile)
        self.imageWidth = try c.decode(Int.self, forKey: .imageWidth)
        self.imageHeight = try c.decode(Int.self, forKey: .imageHeight)
        self.crop = try c.decode(FieldCropPayload.self, forKey: .crop)
        self.appMode = try c.decode(AppMode.self, forKey: .appMode)
        self.imageSource = try c.decode(String.self, forKey: .imageSource)
        self.firmnessAnswer = try c.decodeIfPresent(String.self, forKey: .firmnessAnswer)
        self.perceivedFirmness = try c.decodeIfPresent(Int.self, forKey: .perceivedFirmness)
        self.qualityIssue = try c.decodeIfPresent(String.self, forKey: .qualityIssue)
        self.viewIndex = try c.decodeIfPresent(Int.self, forKey: .viewIndex) ?? 1
        if let sha = try c.decodeIfPresent(String.self, forKey: .imageSHA256) {
            self.photoSHA256 = sha
        } else {
            self.photoSHA256 = try c.decode(String.self, forKey: .photoSHA256Legacy)
        }
        self.exif = try c.decodeIfPresent(CaptureEXIFTelemetry.self, forKey: .exif) ?? CaptureEXIFTelemetry()
        self.cutCheckStage = try c.decodeIfPresent(CutCheckStage.self, forKey: .cutCheckStage)
        self.cutCheckDate = try c.decodeIfPresent(String.self, forKey: .cutCheckDate)
        self.internalDefect = try c.decodeIfPresent(Bool.self, forKey: .internalDefect) ?? false
        self.readyDate = try c.decodeIfPresent(String.self, forKey: .readyDate)
        self.readyEndDate = try c.decodeIfPresent(String.self, forKey: .readyEndDate)
        self.syncedAt = try c.decodeIfPresent(String.self, forKey: .syncedAt)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(sampleId, forKey: .sampleId)
        try c.encode(captureId.uuidString.lowercased(), forKey: .captureId)
        try c.encode(fruitUUID.uuidString.lowercased(), forKey: .fruitUUID)
        try c.encode(source, forKey: .source)
        try c.encode(status, forKey: .status)
        // Always emit all 4 nullable prediction/model keys explicitly as JSON `null` when unavailable
        // so `ripecheck-ml datasets import-field` and `pull-field` always see required keys.
        try c.encode(topClass, forKey: .topClass)
        try c.encode(probabilities, forKey: .probabilities)
        try c.encode(modelId, forKey: .modelId)
        try c.encode(modelVersion, forKey: .modelVersion)
        try c.encode(fruitId, forKey: .fruitId)
        try c.encode(sessionId, forKey: .sessionId)
        try c.encode(splitRole, forKey: .splitRole)
        try c.encode(capturedAt, forKey: .capturedAt)
        try c.encode(utcOffsetMin, forKey: .utcOffsetMin)
        try c.encode(device, forKey: .device)
        try c.encode(notes, forKey: .notes)
        try c.encode(imageFile, forKey: .imageFile)
        try c.encode(imageWidth, forKey: .imageWidth)
        try c.encode(imageHeight, forKey: .imageHeight)
        try c.encode(crop, forKey: .crop)
        try c.encode(appMode, forKey: .appMode)
        try c.encode(imageSource, forKey: .imageSource)
        try c.encode(firmnessAnswer, forKey: .firmnessAnswer)
        try c.encode(perceivedFirmness, forKey: .perceivedFirmness)
        try c.encode(qualityIssue, forKey: .qualityIssue)
        try c.encode(viewIndex, forKey: .viewIndex)
        try c.encode(photoSHA256, forKey: .imageSHA256)
        try c.encode(exif, forKey: .exif)
        if let expS = exif.exposureSeconds, expS.isFinite, expS > 0 {
            try c.encode(expS, forKey: .exposureS)
        }
        if let iso = exif.iso, iso.isFinite, iso > 0 {
            try c.encode(iso, forKey: .iso)
        }
        if let wbMode = exif.wbMode {
            try c.encode(wbMode, forKey: .wbMode)
        }
        if let wbR = exif.wbRed, wbR.isFinite, wbR > 0 {
            try c.encode(wbR, forKey: .wbRed)
        }
        if let wbG = exif.wbGreen, wbG.isFinite, wbG > 0 {
            try c.encode(wbG, forKey: .wbGreen)
        }
        if let wbB = exif.wbBlue, wbB.isFinite, wbB > 0 {
            try c.encode(wbB, forKey: .wbBlue)
        }
        try c.encodeIfPresent(cutCheckStage, forKey: .cutCheckStage)
        try c.encodeIfPresent(cutCheckDate, forKey: .cutCheckDate)
        try c.encode(internalDefect, forKey: .internalDefect)
        try c.encodeIfPresent(readyDate, forKey: .readyDate)
        try c.encodeIfPresent(readyEndDate, forKey: .readyEndDate)
        try c.encodeIfPresent(syncedAt, forKey: .syncedAt)
    }

    public var captureIdLowercase: String {
        captureId.uuidString.lowercased()
    }

    public var fruitUUIDLowercase: String {
        fruitUUID.uuidString.lowercased()
    }

    public static func firmnessLabel(for rating: Int?) -> String? {
        guard let rating else { return nil }
        switch rating {
        case 1, 2: return "firm"
        case 3: return "slight-give"
        case 4: return "soft"
        case 5: return "very-soft"
        default: return nil
        }
    }
}

/// All scans, fruit identity/split role, and retrospective ground truth grouped under one Fruit ID.
public struct FruitTrack: Equatable, Identifiable, Sendable {
    public var id: String { fruitId }
    public let fruitId: String
    public let fruitMetadata: FieldFruitMetadata?
    public let captures: [FieldCaptureRecord]
    public let groundTruth: FruitGroundTruth?

    public var latestCapture: FieldCaptureRecord? { captures.last }
    public var hasCutCheck: Bool { groundTruth?.cutCheckStage != nil || groundTruth?.readyDate != nil }
    public var unsyncedCount: Int { captures.filter { $0.syncedAt == nil && $0.appMode != .simulation }.count }
}

public struct FieldExportBundle: Equatable, Sendable {
    public let directoryURL: URL
    public let jsonlURL: URL
    public let groundTruthCSVURL: URL
    public let photosDirectoryURL: URL
    public let recordCount: Int
    public let photoCount: Int
}

public enum FieldCollectorError: Error, Equatable, LocalizedError {
    case invalidFruitId(String)
    case invalidFirmnessRating(Int)
    case invalidReadyDate(String)
    case invalidReadyDateWindow(readyDate: String, readyEndDate: String)
    case unassignedSplitRole
    case splitRoleImmutable(fruitId: String, existing: FieldSplitRole, attempted: FieldSplitRole)
    case photoWriteFailed(String)
    case missingPhoto(String)

    public var errorDescription: String? {
        switch self {
        case .invalidFruitId(let raw):
            return "Invalid Fruit ID '\(raw)'. Use 1–32 letters, digits, '-' or '_' starting with a letter or digit."
        case .invalidFirmnessRating(let val):
            return "Perceived firmness must be between 1 and 5 (got \(val))."
        case .invalidReadyDate(let raw):
            return "Date '\(raw)' must be a valid calendar date in YYYY-MM-DD format."
        case .invalidReadyDateWindow(let ready, let end):
            return "Ready end date (\(end)) cannot be earlier than ready date (\(ready))."
        case .unassignedSplitRole:
            return "Assign a split role (train, val, or phone_test_holdout) before logging the first capture."
        case .splitRoleImmutable(let fruitId, let existing, let attempted):
            return "Fruit \(fruitId) is already assigned split '\(existing.rawValue)' and cannot be changed to '\(attempted.rawValue)'."
        case .photoWriteFailed(let message):
            return "Could not save local photo: \(message)"
        case .missingPhoto(let filename):
            return "Local photo '\(filename)' is missing."
        }
    }
}

private struct PersistedFieldStore: Codable {
    var schemaVersion: Int = 2
    var fruits: [String: FieldFruitMetadata]
    var records: [FieldCaptureRecord]
    var groundTruths: [String: FruitGroundTruth]

    enum CodingKeys: String, CodingKey {
        case schemaVersion
        case fruits
        case records
        case groundTruths
    }

    init(
        schemaVersion: Int = 2,
        fruits: [String: FieldFruitMetadata],
        records: [FieldCaptureRecord],
        groundTruths: [String: FruitGroundTruth]
    ) {
        self.schemaVersion = schemaVersion
        self.fruits = fruits
        self.records = records
        self.groundTruths = groundTruths
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.schemaVersion = try c.decodeIfPresent(Int.self, forKey: .schemaVersion) ?? 1
        self.fruits = try c.decodeIfPresent([String: FieldFruitMetadata].self, forKey: .fruits) ?? [:]
        self.records = try c.decode([FieldCaptureRecord].self, forKey: .records)
        self.groundTruths = try c.decode([String: FruitGroundTruth].self, forKey: .groundTruths)
    }
}

/// Local-first persistence for Field Collector captures, saved JPEGs, Fruit ID grouping,
/// pre-capture split roles, retrospective cut-check updates, and `ripecheck-ml`-compatible exports.
///
/// The local Field Collector directory is marked `isExcludedFromBackup = true` so owner field
/// captures never leak into iCloud backups.
public final class FieldCollectorStore {
    public let baseDirectoryURL: URL
    public let photosDirectoryURL: URL
    private let storeFileURL: URL
    private let fileManager: FileManager

    private var fruits: [String: FieldFruitMetadata] = [:]
    private var records: [FieldCaptureRecord] = []
    private var groundTruths: [String: FruitGroundTruth] = [:]

    private static let fruitIdRegex = "^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$"
    private static let calendarDateRegex = try! NSRegularExpression(pattern: #"^(\d{4})-(\d{2})-(\d{2})$"#)

    public init(baseDirectoryURL: URL, fileManager: FileManager = .default) throws {
        self.baseDirectoryURL = baseDirectoryURL
        self.photosDirectoryURL = baseDirectoryURL.appendingPathComponent("photos", isDirectory: true)
        self.storeFileURL = baseDirectoryURL.appendingPathComponent("field-collector-store.json")
        self.fileManager = fileManager

        try fileManager.createDirectory(at: baseDirectoryURL, withIntermediateDirectories: true)
        try fileManager.createDirectory(at: photosDirectoryURL, withIntermediateDirectories: true)

        // Exclude the Field Collector directory (and everything under it) from iCloud backup.
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        var mutableBaseURL = baseDirectoryURL
        try mutableBaseURL.setResourceValues(resourceValues)

        try reload()
    }

    public static func defaultDocumentsStore() throws -> FieldCollectorStore {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("FieldCollector", isDirectory: true)
        return try FieldCollectorStore(baseDirectoryURL: dir)
    }

    public static func normaliseFruitId(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"\s+"#, with: "-", options: .regularExpression)
        guard trimmed.range(of: fruitIdRegex, options: .regularExpression) != nil else {
            return nil
        }
        return trimmed
    }

    public static func isValidCalendarDate(_ raw: String) -> Bool {
        let nsRaw = raw as NSString
        let range = NSRange(location: 0, length: nsRaw.length)
        guard let match = calendarDateRegex.firstMatch(in: raw, options: [], range: range),
              match.range == range,
              let year = Int(nsRaw.substring(with: match.range(at: 1))),
              let month = Int(nsRaw.substring(with: match.range(at: 2))),
              let day = Int(nsRaw.substring(with: match.range(at: 3))),
              (1...12).contains(month),
              (1...31).contains(day) else {
            return false
        }
        let calendar = Calendar(identifier: .gregorian)
        let components = DateComponents(calendar: calendar, year: year, month: month, day: day)
        return components.isValidDate(in: calendar)
    }

    public static func iso8601Timestamp(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter.string(from: date)
    }

    public static func compactTimestamp(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMdd'T'HHmmss"
        return formatter.string(from: date)
    }

    public static func calendarDateString(_ date: Date, timeZone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    public func reload() throws {
        guard fileManager.fileExists(atPath: storeFileURL.path) else {
            fruits = [:]
            records = []
            groundTruths = [:]
            return
        }
        let data = try Data(contentsOf: storeFileURL)
        let decoded = try JSONDecoder().decode(PersistedFieldStore.self, from: data)
        fruits = decoded.fruits
        records = decoded.records
        groundTruths = decoded.groundTruths
    }

    public func allRecords() -> [FieldCaptureRecord] {
        records.sorted { $0.capturedAt < $1.capturedAt }
    }

    public func allFruits() -> [FieldFruitMetadata] {
        fruits.values.sorted { $0.fruitCode < $1.fruitCode }
    }

    public func fruitMetadata(for fruitId: String) -> FieldFruitMetadata? {
        fruits[fruitId]
    }

    public func groundTruth(for fruitId: String) -> FruitGroundTruth? {
        groundTruths[fruitId]
    }

    public func allFruitTracks() -> [FruitTrack] {
        let grouped = Dictionary(grouping: records, by: \.fruitId)
        let allIds = Set(grouped.keys).union(groundTruths.keys).union(fruits.keys)
        return allIds.sorted().map { fruitId in
            let captures = (grouped[fruitId] ?? []).sorted { $0.capturedAt < $1.capturedAt }
            return FruitTrack(
                fruitId: fruitId,
                fruitMetadata: fruits[fruitId],
                captures: captures,
                groundTruth: groundTruths[fruitId]
            )
        }
    }

    public func photoURL(for record: FieldCaptureRecord) -> URL {
        photosDirectoryURL.appendingPathComponent(record.imageFile)
    }

    /// Registers a fruit with a stable UUID, session ID, and pre-capture `splitRole` before logging photos.
    @discardableResult
    public func registerFruit(
        fruitId rawFruitId: String,
        splitRole: FieldSplitRole,
        sessionId: String? = nil,
        cultivar: String = "hass",
        sourceContext: String = "home",
        perceivedFirmnessInitial: Int? = nil,
        notes: String = "",
        createdAt: Date = Date()
    ) throws -> FieldFruitMetadata {
        guard let fruitId = Self.normaliseFruitId(rawFruitId) else {
            throw FieldCollectorError.invalidFruitId(rawFruitId)
        }
        guard splitRole != .unassigned else {
            throw FieldCollectorError.unassignedSplitRole
        }
        if let rating = perceivedFirmnessInitial, !(1...5).contains(rating) {
            throw FieldCollectorError.invalidFirmnessRating(rating)
        }
        if let existing = fruits[fruitId] {
            if existing.splitRole != splitRole {
                throw FieldCollectorError.splitRoleImmutable(
                    fruitId: fruitId,
                    existing: existing.splitRole,
                    attempted: splitRole
                )
            }
            return existing
        }

        let resolvedSession = Self.resolveSessionId(sessionId, sourceContext: sourceContext, date: createdAt)
        let cleanContext = Self.normalizeSourceContext(sourceContext)
        let cleanCultivar = cultivar.trimmingCharacters(in: .whitespacesAndNewlines)
        let meta = FieldFruitMetadata(
            fruitUUID: UUID(),
            fruitCode: fruitId,
            sessionId: resolvedSession,
            cultivar: cleanCultivar.isEmpty ? "hass" : cleanCultivar,
            sourceContext: cleanContext,
            splitRole: splitRole,
            perceivedFirmnessInitial: perceivedFirmnessInitial,
            notes: notes.trimmingCharacters(in: .whitespacesAndNewlines),
            createdAt: Self.iso8601Timestamp(createdAt)
        )
        fruits[fruitId] = meta
        try persist()
        return meta
    }

    /// Saves a JPEG photo locally in Documents (excluded from iCloud backup), computes its SHA-256 hash,
    /// ensures stable fruit/capture UUIDs and immutable pre-capture `splitRole`, and appends the capture record.
    @discardableResult
    public func logCapture(
        fruitId rawFruitId: String,
        jpegData: Data,
        imageSize: PixelSize,
        crop: CropRect,
        outcome: AnalysisOutcome,
        appMode: AppMode,
        splitRole: FieldSplitRole? = nil,
        sessionId: String? = nil,
        sourceContext: String = "home",
        imageSource: String = "camera",
        device: String = "iOS; RipeCheckApp",
        exif: CaptureEXIFTelemetry = CaptureEXIFTelemetry(),
        perceivedFirmness: Int? = nil,
        qualityIssue: QualityIssue? = nil,
        notes: String = "",
        viewIndex: Int = 1,
        capturedAt: Date = Date(),
        timeZone: TimeZone = .current
    ) throws -> FieldCaptureRecord {
        guard let fruitId = Self.normaliseFruitId(rawFruitId) else {
            throw FieldCollectorError.invalidFruitId(rawFruitId)
        }
        if let rating = perceivedFirmness, !(1...5).contains(rating) {
            throw FieldCollectorError.invalidFirmnessRating(rating)
        }

        let fruitMeta: FieldFruitMetadata
        if let existing = fruits[fruitId] {
            if let requestedRole = splitRole, requestedRole != existing.splitRole {
                throw FieldCollectorError.splitRoleImmutable(
                    fruitId: fruitId,
                    existing: existing.splitRole,
                    attempted: requestedRole
                )
            }
            guard existing.splitRole != .unassigned else {
                throw FieldCollectorError.unassignedSplitRole
            }
            fruitMeta = existing
        } else {
            let resolvedRole = splitRole ?? .train
            guard resolvedRole != .unassigned else {
                throw FieldCollectorError.unassignedSplitRole
            }
            fruitMeta = try registerFruit(
                fruitId: fruitId,
                splitRole: resolvedRole,
                sessionId: sessionId,
                sourceContext: sourceContext,
                perceivedFirmnessInitial: perceivedFirmness,
                createdAt: capturedAt
            )
        }

        let baseSampleId = "\(fruitId)-\(Self.compactTimestamp(capturedAt))"
        var sampleId = baseSampleId
        var suffix = 2
        while records.contains(where: { $0.sampleId == sampleId }) {
            sampleId = "\(baseSampleId)-\(suffix)"
            suffix += 1
        }

        let imageFile = "\(sampleId).jpg"
        let destinationURL = photosDirectoryURL.appendingPathComponent(imageFile)
        do {
            try jpegData.write(to: destinationURL, options: [.atomic])
        } catch {
            throw FieldCollectorError.photoWriteFailed(error.localizedDescription)
        }

        let sha256 = ChecksumUtility.sha256Hex(of: jpegData)
        let scored = outcome.scoredValue
        let probMap: [String: Double]? = scored.map {
            Dictionary(uniqueKeysWithValues: $0.scores.map { ($0.id, $0.probability) })
        }
        let utcOffsetMin = min(max(timeZone.secondsFromGMT(for: capturedAt) / 60, -720), 840)

        let existingGT = groundTruths[fruitId]

        let record = FieldCaptureRecord(
            sampleId: sampleId,
            captureId: UUID(),
            fruitUUID: fruitMeta.fruitUUID,
            source: "field",
            status: outcome.statusString,
            topClass: scored?.top.id,
            probabilities: probMap,
            modelId: scored?.model.modelId,
            modelVersion: scored?.model.version,
            fruitId: fruitId,
            sessionId: fruitMeta.sessionId,
            splitRole: fruitMeta.splitRole,
            capturedAt: Self.iso8601Timestamp(capturedAt),
            utcOffsetMin: utcOffsetMin,
            device: device,
            notes: notes,
            imageFile: imageFile,
            imageWidth: imageSize.width,
            imageHeight: imageSize.height,
            crop: FieldCropPayload(x: crop.x, y: crop.y, size: min(crop.width, crop.height)),
            appMode: appMode,
            imageSource: imageSource,
            firmnessAnswer: FieldCaptureRecord.firmnessLabel(for: perceivedFirmness),
            perceivedFirmness: perceivedFirmness,
            qualityIssue: qualityIssue?.rawValue,
            viewIndex: viewIndex,
            photoSHA256: sha256,
            exif: exif,
            cutCheckStage: existingGT?.cutCheckStage,
            cutCheckDate: existingGT?.cutCheckDate,
            internalDefect: existingGT?.internalDefect ?? false,
            readyDate: existingGT?.readyDate,
            readyEndDate: existingGT?.readyEndDate,
            syncedAt: nil
        )

        records.append(record)
        try persist()
        return record
    }

    /// Updates retrospective ground truth (true 4-class stage, ready date, ready end date, cut check date,
    /// flesh colour, browning, vascular streaking, bruising, separate internal defect flag, optional cut photo,
    /// notes, cultivar) for a Fruit ID days after capture, propagating onto all scans of that fruit.
    @discardableResult
    public func updateGroundTruth(
        fruitId rawFruitId: String,
        readyDate: String?,
        readyEndDate: String? = nil,
        cutCheckDate: String? = nil,
        cutCheckStage: CutCheckStage?,
        fleshColour: String? = nil,
        browning: BrowningLevel? = nil,
        vascularStreaking: Bool = false,
        bruising: Bool = false,
        internalDefect: Bool = false,
        cutPhotoJPEG: Data? = nil,
        cutCheckNotes: String = "",
        cultivar: String = "Hass",
        firmnessNewtons: Double? = nil,
        updatedAt: Date = Date()
    ) throws -> FruitGroundTruth {
        guard let fruitId = Self.normaliseFruitId(rawFruitId) else {
            throw FieldCollectorError.invalidFruitId(rawFruitId)
        }
        let cleanReadyDate = readyDate?.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalReadyDate = (cleanReadyDate?.isEmpty == false) ? cleanReadyDate : nil
        if let d = finalReadyDate, !Self.isValidCalendarDate(d) {
            throw FieldCollectorError.invalidReadyDate(d)
        }

        let cleanEndDate = readyEndDate?.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalEndDate = (cleanEndDate?.isEmpty == false) ? cleanEndDate : nil
        if let d = finalEndDate, !Self.isValidCalendarDate(d) {
            throw FieldCollectorError.invalidReadyDate(d)
        }
        if let start = finalReadyDate, let end = finalEndDate, end < start {
            throw FieldCollectorError.invalidReadyDateWindow(readyDate: start, readyEndDate: end)
        }

        let cleanCutDate = cutCheckDate?.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalCutDate: String?
        if let d = cleanCutDate, !d.isEmpty {
            guard Self.isValidCalendarDate(d) else {
                throw FieldCollectorError.invalidReadyDate(d)
            }
            finalCutDate = d
        } else if cutCheckStage != nil {
            finalCutDate = groundTruths[fruitId]?.cutCheckDate ?? Self.calendarDateString(updatedAt)
        } else {
            finalCutDate = groundTruths[fruitId]?.cutCheckDate
        }

        var cutPhotoFile = groundTruths[fruitId]?.cutPhotoFile
        var cutPhotoSHA256 = groundTruths[fruitId]?.cutPhotoSHA256
        if let cutPhotoJPEG {
            let filename = "\(fruitId)-cut-\(Self.compactTimestamp(updatedAt)).jpg"
            let dest = photosDirectoryURL.appendingPathComponent(filename)
            do {
                try cutPhotoJPEG.write(to: dest, options: [.atomic])
            } catch {
                throw FieldCollectorError.photoWriteFailed(error.localizedDescription)
            }
            cutPhotoFile = filename
            cutPhotoSHA256 = ChecksumUtility.sha256Hex(of: cutPhotoJPEG)
        }

        let cleanFlesh = fleshColour?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanCultivar = cultivar.trimmingCharacters(in: .whitespacesAndNewlines)
        let gt = FruitGroundTruth(
            fruitId: fruitId,
            readyDate: finalReadyDate,
            readyEndDate: finalEndDate,
            cutCheckDate: finalCutDate,
            cutCheckStage: cutCheckStage,
            fleshColour: (cleanFlesh?.isEmpty == false) ? cleanFlesh : nil,
            browning: browning,
            vascularStreaking: vascularStreaking,
            bruising: bruising,
            internalDefect: internalDefect,
            cutPhotoFile: cutPhotoFile,
            cutPhotoSHA256: cutPhotoSHA256,
            cutCheckNotes: cutCheckNotes.trimmingCharacters(in: .whitespacesAndNewlines),
            cultivar: cleanCultivar.isEmpty ? "Hass" : cleanCultivar,
            firmnessNewtons: firmnessNewtons,
            updatedAt: Self.iso8601Timestamp(updatedAt)
        )
        groundTruths[fruitId] = gt

        for idx in records.indices where records[idx].fruitId == fruitId {
            records[idx].cutCheckStage = gt.cutCheckStage
            records[idx].cutCheckDate = gt.cutCheckDate
            records[idx].internalDefect = gt.internalDefect
            records[idx].readyDate = gt.readyDate
            records[idx].readyEndDate = gt.readyEndDate
        }
        try persist()
        return gt
    }

    public func cutPhotoURL(for groundTruth: FruitGroundTruth) -> URL? {
        groundTruth.cutPhotoFile.map { photosDirectoryURL.appendingPathComponent($0) }
    }

    public func markSynced(sampleIds: [String], at date: Date = Date()) throws {
        let idSet = Set(sampleIds)
        let ts = Self.iso8601Timestamp(date)
        for idx in records.indices where idSet.contains(records[idx].sampleId) {
            records[idx].syncedAt = ts
        }
        try persist()
    }

    public func markFruitRemoteState(
        fruitId: String,
        created: Bool? = nil,
        splitAssigned: Bool? = nil,
        groundTruthSyncedVersion: String? = nil,
        at date: Date = Date()
    ) throws {
        guard var meta = fruits[fruitId] else { return }
        let ts = Self.iso8601Timestamp(date)
        if created == true, meta.remoteCreatedAt == nil {
            meta.remoteCreatedAt = ts
        }
        if splitAssigned == true, meta.remoteSplitAssignedAt == nil {
            meta.remoteSplitAssignedAt = ts
        }
        if let gtVersion = groundTruthSyncedVersion {
            meta.remoteGroundTruthSyncedAt = gtVersion
        }
        fruits[fruitId] = meta
        try persist()
    }

    public func deleteCapture(sampleId: String) throws {
        if let idx = records.firstIndex(where: { $0.sampleId == sampleId }) {
            let record = records.remove(at: idx)
            let photo = photoURL(for: record)
            if fileManager.fileExists(atPath: photo.path) {
                try? fileManager.removeItem(at: photo)
            }
            try persist()
        }
    }

    /// Serializes records to JSONL matching `docs/MODEL_CONTRACT.md` & `ml/ripecheck_ml/field_sync.py`.
    public func toJSONL() throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        var lines: [String] = []
        for record in allRecords() {
            let data = try encoder.encode(record)
            if let line = String(data: data, encoding: .utf8) {
                lines.append(line)
            }
        }
        return lines.isEmpty ? "" : lines.joined(separator: "\n") + "\n"
    }

    /// Generates `ground-truth.csv` compatible with `ripecheck-ml datasets import-field` and `pull-field`.
    public func toGroundTruthCSV() -> String {
        var rows: [String] = ["fruit_id,ready_date,ready_end_date,cut_check_stage,cut_check_date,firmness_n,cut_check,cultivar"]
        for fruitId in groundTruths.keys.sorted() {
            guard let gt = groundTruths[fruitId] else { continue }
            let ready = gt.readyDate ?? ""
            let end = gt.readyEndDate ?? ""
            let stage = gt.cutCheckStage?.rawValue ?? ""
            let cutDate = gt.cutCheckDate ?? ""
            let firmness = gt.firmnessNewtons.map { String(format: "%.2f", $0) } ?? ""
            let cutCheckValue = gt.structuredCutSummary
            let escapedCut = csvEscape(cutCheckValue)
            let escapedCultivar = csvEscape(gt.cultivar)
            rows.append("\(fruitId),\(ready),\(end),\(stage),\(cutDate),\(firmness),\(escapedCut),\(escapedCultivar)")
        }
        return rows.joined(separator: "\n") + "\n"
    }

    /// Writes a self-contained export directory with JSONL log, `ground-truth.csv`, and all saved photos.
    public func exportBundle(to destinationRoot: URL, date: Date = Date()) throws -> FieldExportBundle {
        let dateStamp = Self.calendarDateString(date, timeZone: TimeZone(secondsFromGMT: 0)!)
        let bundleDir = destinationRoot.appendingPathComponent("ripecheck-field-export-\(dateStamp)", isDirectory: true)
        let exportPhotosDir = bundleDir.appendingPathComponent("photos", isDirectory: true)

        if fileManager.fileExists(atPath: bundleDir.path) {
            try fileManager.removeItem(at: bundleDir)
        }
        try fileManager.createDirectory(at: exportPhotosDir, withIntermediateDirectories: true)

        let jsonlURL = bundleDir.appendingPathComponent("ripecheck-field-log-\(dateStamp).jsonl")
        let jsonl = try toJSONL()
        try Data(jsonl.utf8).write(to: jsonlURL, options: [.atomic])

        let gtCSVURL = bundleDir.appendingPathComponent("ground-truth.csv")
        let csv = toGroundTruthCSV()
        try Data(csv.utf8).write(to: gtCSVURL, options: [.atomic])

        var copiedPhotos = 0
        for record in allRecords() {
            let src = photoURL(for: record)
            if fileManager.fileExists(atPath: src.path) {
                let dst = exportPhotosDir.appendingPathComponent(record.imageFile)
                try fileManager.copyItem(at: src, to: dst)
                copiedPhotos += 1
            }
        }
        for gt in groundTruths.values {
            if let cutFile = gt.cutPhotoFile {
                let src = photosDirectoryURL.appendingPathComponent(cutFile)
                if fileManager.fileExists(atPath: src.path) {
                    let dst = exportPhotosDir.appendingPathComponent(cutFile)
                    if !fileManager.fileExists(atPath: dst.path) {
                        try fileManager.copyItem(at: src, to: dst)
                        copiedPhotos += 1
                    }
                }
            }
        }

        return FieldExportBundle(
            directoryURL: bundleDir,
            jsonlURL: jsonlURL,
            groundTruthCSVURL: gtCSVURL,
            photosDirectoryURL: exportPhotosDir,
            recordCount: records.count,
            photoCount: copiedPhotos
        )
    }

    private func persist() throws {
        let payload = PersistedFieldStore(fruits: fruits, records: records, groundTruths: groundTruths)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let data = try encoder.encode(payload)
        try data.write(to: storeFileURL, options: [.atomic])
    }

    private static func resolveSessionId(_ raw: String?, sourceContext: String, date: Date) -> String {
        if let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
           !trimmed.isEmpty,
           trimmed.count <= 128 {
            return trimmed
        }
        let day = calendarDateString(date)
        let ctx = normalizeSourceContext(sourceContext)
        let shortId = UUID().uuidString.prefix(8).lowercased()
        return "\(day)-\(ctx)-\(shortId)"
    }

    private static func normalizeSourceContext(_ raw: String) -> String {
        let lower = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch lower {
        case "home", "store", "market", "other":
            return lower
        default:
            return "home"
        }
    }

    private func csvEscape(_ value: String) -> String {
        if value.contains(",") || value.contains("\"") || value.contains("\n") {
            return "\"" + value.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        return value
    }
}
