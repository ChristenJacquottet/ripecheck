import Foundation
import RipeCheckCore

/// Opt-in configuration for Private Owner Sync to an owner-controlled Supabase project.
///
/// Disabled by default (`isEnabled == false`). When disabled or incomplete,
/// `PrivateOwnerSyncClient` never instantiates or sends any network request.
///
/// Enforces owner-RLS authentication only:
/// - Requires `https://` Supabase URL
/// - Requires BOTH a Supabase publishable key (`apiKey`) AND an owner session JWT (`accessToken`)
/// - Explicitly rejects `sb_secret_` keys and `service_role` JWTs.
public struct PrivateOwnerSyncConfig: Equatable, Sendable {
    public var isEnabled: Bool
    public var supabaseURL: URL?
    public var accessToken: String?
    public var apiKey: String?
    public var fruitsTableName: String
    public var capturesTableName: String
    public var storageBucket: String

    public init(
        isEnabled: Bool = false,
        supabaseURL: URL? = nil,
        accessToken: String? = nil,
        apiKey: String? = nil,
        fruitsTableName: String = "field_fruits",
        capturesTableName: String = "field_captures",
        storageBucket: String = "field-captures"
    ) {
        self.isEnabled = isEnabled
        self.supabaseURL = supabaseURL
        self.accessToken = accessToken
        self.apiKey = apiKey
        self.fruitsTableName = fruitsTableName
        self.capturesTableName = capturesTableName
        self.storageBucket = storageBucket
    }

    public static let disabled = PrivateOwnerSyncConfig(isEnabled: false)

    /// True only when explicitly enabled with a valid HTTPS URL, non-secret publishable key,
    /// and a valid non-service-role owner session JWT carrying a UUID `sub` (`owner_id`).
    public var isConfiguredAndEnabled: Bool {
        (try? validatedCredentials()) != nil
    }

    public func validatedCredentials() throws -> ValidatedSupabaseOwnerCredentials {
        guard isEnabled else {
            throw PrivateOwnerSyncError.syncDisabled
        }
        guard let url = supabaseURL,
              let scheme = url.scheme?.lowercased(),
              let host = url.host,
              !host.isEmpty else {
            throw PrivateOwnerSyncError.unconfiguredCredentials
        }
        guard scheme == "https" else {
            throw PrivateOwnerSyncError.insecureSupabaseURL
        }

        let cleanKey = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cleanToken = accessToken?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !cleanKey.isEmpty, !cleanToken.isEmpty else {
            throw PrivateOwnerSyncError.unconfiguredCredentials
        }

        // Explicitly reject Supabase secret keys (`sb_secret_*`) in either field.
        if cleanKey.lowercased().hasPrefix("sb_secret_") || cleanToken.lowercased().hasPrefix("sb_secret_") {
            throw PrivateOwnerSyncError.forbiddenSecretOrServiceRoleCredential
        }

        // If the publishable key happens to be a legacy JWT, reject `service_role`.
        if let keyClaims = SupabaseJWTParser.decodeClaims(from: cleanKey),
           keyClaims.role?.lowercased() == "service_role" {
            throw PrivateOwnerSyncError.forbiddenSecretOrServiceRoleCredential
        }

        // Owner session token must be a valid JWT with a UUID `sub` and MUST NOT be `service_role` or `anon`.
        guard let tokenClaims = SupabaseJWTParser.decodeClaims(from: cleanToken) else {
            throw PrivateOwnerSyncError.invalidOwnerSessionJWT
        }
        if let role = tokenClaims.role?.lowercased(), role == "service_role" {
            throw PrivateOwnerSyncError.forbiddenSecretOrServiceRoleCredential
        }
        if let role = tokenClaims.role?.lowercased(), role == "anon" {
            throw PrivateOwnerSyncError.invalidOwnerSessionJWT
        }
        guard let sub = tokenClaims.sub, let ownerUUID = UUID(uuidString: sub) else {
            throw PrivateOwnerSyncError.invalidOwnerSessionJWT
        }

        return ValidatedSupabaseOwnerCredentials(
            baseURL: url,
            publishableKey: cleanKey,
            accessToken: cleanToken,
            ownerUUID: ownerUUID.uuidString.lowercased()
        )
    }
}

public struct ValidatedSupabaseOwnerCredentials: Equatable, Sendable {
    public let baseURL: URL
    public let publishableKey: String
    public let accessToken: String
    public let ownerUUID: String
}

enum SupabaseJWTParser {
    struct Claims {
        let sub: String?
        let role: String?
    }

    static func decodeClaims(from jwt: String) -> Claims? {
        let parts = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        guard let payloadData = base64URLDecode(String(parts[1])),
              let json = try? JSONSerialization.jsonObject(with: payloadData, options: []),
              let dict = json as? [String: Any] else {
            return nil
        }
        let sub = dict["sub"] as? String
        let role = dict["role"] as? String
        return Claims(sub: sub, role: role)
    }

    private static func base64URLDecode(_ segment: String) -> Data? {
        var base64 = segment
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = base64.count % 4
        if remainder > 0 {
            base64 += String(repeating: "=", count: 4 - remainder)
        }
        return Data(base64Encoded: base64)
    }
}

public protocol SyncHTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionSyncTransport: SyncHTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw PrivateOwnerSyncError.invalidResponse
        }
        return (data, http)
    }
}

public enum PrivateOwnerSyncError: Error, Equatable, LocalizedError {
    case syncDisabled
    case insecureSupabaseURL
    case unconfiguredCredentials
    case forbiddenSecretOrServiceRoleCredential
    case invalidOwnerSessionJWT
    case invalidResponse
    case splitRoleConflict(fruitId: String, remote: String, local: String)
    case captureDigestMismatch(captureId: String)
    case httpFailure(statusCode: Int, message: String)

    public var errorDescription: String? {
        switch self {
        case .syncDisabled:
            return "Private Owner Sync is disabled. Photos and logs stay strictly on this device."
        case .insecureSupabaseURL:
            return "Private Owner Sync requires an HTTPS Supabase project URL."
        case .unconfiguredCredentials:
            return "Private Owner Sync requires an HTTPS Supabase URL, a publishable key, and an owner session JWT."
        case .forbiddenSecretOrServiceRoleCredential:
            return "Service-role JWTs and sb_secret_ keys are forbidden on iOS. Use the Supabase publishable key plus your owner session JWT."
        case .invalidOwnerSessionJWT:
            return "The owner session token must be an authenticated Supabase user JWT containing a valid UUID 'sub' claim."
        case .invalidResponse:
            return "Received an invalid HTTP response from Supabase."
        case .splitRoleConflict(let fruitId, let remote, let local):
            return "Split role conflict for fruit \(fruitId): Supabase already has '\(remote)' (local '\(local)')."
        case .captureDigestMismatch(let captureId):
            return "Existing remote capture \(captureId) has a different image SHA-256 than the local photo."
        case .httpFailure(let statusCode, let message):
            return "Supabase sync failed (HTTP \(statusCode)): \(message)"
        }
    }
}

public struct PrivateOwnerSyncReport: Equatable, Sendable {
    public let uploadedSampleIds: [String]
    public let reconciledSampleIds: [String]
    public let patchedGroundTruthFruitIds: [String]
    public let skippedAlreadySynced: Int
    public let skippedSimulation: Int

    public init(
        uploadedSampleIds: [String],
        reconciledSampleIds: [String] = [],
        patchedGroundTruthFruitIds: [String] = [],
        skippedAlreadySynced: Int,
        skippedSimulation: Int = 0
    ) {
        self.uploadedSampleIds = uploadedSampleIds
        self.reconciledSampleIds = reconciledSampleIds
        self.patchedGroundTruthFruitIds = patchedGroundTruthFruitIds
        self.skippedAlreadySynced = skippedAlreadySynced
        self.skippedSimulation = skippedSimulation
    }
}

// MARK: - Typed Supabase Payloads (`supabase/migrations/001_field_collector.sql`)

private struct FieldFruitInsertPayload: Encodable {
    let fruitId: String
    let ownerId: String
    let fruitCode: String
    let sessionId: String
    let cultivar: String
    let splitRole: String
    let sourceContext: String
    let perceivedFirmnessInitial: Int?
    let notes: String

    enum CodingKeys: String, CodingKey {
        case fruitId = "fruit_id"
        case ownerId = "owner_id"
        case fruitCode = "fruit_code"
        case sessionId = "session_id"
        case cultivar
        case splitRole = "split_role"
        case sourceContext = "source_context"
        case perceivedFirmnessInitial = "perceived_firmness_initial"
        case notes
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(fruitId, forKey: .fruitId)
        try c.encode(ownerId, forKey: .ownerId)
        try c.encode(fruitCode, forKey: .fruitCode)
        try c.encode(sessionId, forKey: .sessionId)
        try c.encode(cultivar, forKey: .cultivar)
        try c.encode(splitRole, forKey: .splitRole)
        try c.encode(sourceContext, forKey: .sourceContext)
        try c.encode(perceivedFirmnessInitial, forKey: .perceivedFirmnessInitial)
        try c.encode(notes, forKey: .notes)
    }
}

private struct FieldFruitSplitRolePatchPayload: Encodable {
    let splitRole: String

    enum CodingKeys: String, CodingKey {
        case splitRole = "split_role"
    }
}

private struct FieldFruitGroundTruthPatchPayload: Encodable {
    let readyDate: String?
    let readyEndDate: String?
    let cutCheckStage: String?
    let cutCheckDate: String?
    let cutCheckNotes: String
    let firmnessN: Double?
    let notes: String

    enum CodingKeys: String, CodingKey {
        case readyDate = "ready_date"
        case readyEndDate = "ready_end_date"
        case cutCheckStage = "cut_check_stage"
        case cutCheckDate = "cut_check_date"
        case cutCheckNotes = "cut_check_notes"
        case firmnessN = "firmness_n"
        case notes
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(readyDate, forKey: .readyDate)
        try c.encode(readyEndDate, forKey: .readyEndDate)
        try c.encode(cutCheckStage, forKey: .cutCheckStage)
        try c.encode(cutCheckDate, forKey: .cutCheckDate)
        try c.encode(cutCheckNotes, forKey: .cutCheckNotes)
        try c.encode(firmnessN, forKey: .firmnessN)
        try c.encode(notes, forKey: .notes)
    }
}

private struct FieldCaptureInsertPayload: Encodable {
    let captureId: String
    let fruitId: String
    let ownerId: String
    let capturedAt: String
    let utcOffsetMin: Int
    let storagePath: String
    let imageSha256: String
    let imageWidth: Int
    let imageHeight: Int
    let cropX: Int
    let cropY: Int
    let cropSize: Int
    let exifOrientation: Int
    let exposureS: Double?
    let iso: Double?
    let wbMode: String?
    let wbRed: Double?
    let wbGreen: Double?
    let wbBlue: Double?
    let deviceModel: String
    let perceivedFirmness: Int?
    let modelId: String?
    let modelVersion: String?
    let status: String
    let predictedStage: String?
    let predictedProbs: [String: Double]?
    let appMode: String

    enum CodingKeys: String, CodingKey {
        case captureId = "capture_id"
        case fruitId = "fruit_id"
        case ownerId = "owner_id"
        case capturedAt = "captured_at"
        case utcOffsetMin = "utc_offset_min"
        case storagePath = "storage_path"
        case imageSha256 = "image_sha256"
        case imageWidth = "image_width"
        case imageHeight = "image_height"
        case cropX = "crop_x"
        case cropY = "crop_y"
        case cropSize = "crop_size"
        case exifOrientation = "exif_orientation"
        case exposureS = "exposure_s"
        case iso
        case wbMode = "wb_mode"
        case wbRed = "wb_red"
        case wbGreen = "wb_green"
        case wbBlue = "wb_blue"
        case deviceModel = "device_model"
        case perceivedFirmness = "perceived_firmness"
        case modelId = "model_id"
        case modelVersion = "model_version"
        case status
        case predictedStage = "predicted_stage"
        case predictedProbs = "predicted_probs"
        case appMode = "app_mode"
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(captureId, forKey: .captureId)
        try c.encode(fruitId, forKey: .fruitId)
        try c.encode(ownerId, forKey: .ownerId)
        try c.encode(capturedAt, forKey: .capturedAt)
        try c.encode(utcOffsetMin, forKey: .utcOffsetMin)
        try c.encode(storagePath, forKey: .storagePath)
        try c.encode(imageSha256, forKey: .imageSha256)
        try c.encode(imageWidth, forKey: .imageWidth)
        try c.encode(imageHeight, forKey: .imageHeight)
        try c.encode(cropX, forKey: .cropX)
        try c.encode(cropY, forKey: .cropY)
        try c.encode(cropSize, forKey: .cropSize)
        try c.encode(exifOrientation, forKey: .exifOrientation)
        try c.encode(exposureS, forKey: .exposureS)
        try c.encode(iso, forKey: .iso)
        try c.encode(wbMode, forKey: .wbMode)
        try c.encode(wbRed, forKey: .wbRed)
        try c.encode(wbGreen, forKey: .wbGreen)
        try c.encode(wbBlue, forKey: .wbBlue)
        try c.encode(deviceModel, forKey: .deviceModel)
        try c.encode(perceivedFirmness, forKey: .perceivedFirmness)
        try c.encode(modelId, forKey: .modelId)
        try c.encode(modelVersion, forKey: .modelVersion)
        try c.encode(status, forKey: .status)
        try c.encode(predictedStage, forKey: .predictedStage)
        try c.encode(predictedProbs, forKey: .predictedProbs)
        try c.encode(appMode, forKey: .appMode)
    }
}

private struct RemoteFruitRow: Decodable {
    let fruitId: String
    let splitRole: String

    enum CodingKeys: String, CodingKey {
        case fruitId = "fruit_id"
        case splitRole = "split_role"
    }
}

private struct RemoteCaptureRow: Decodable {
    let captureId: String
    let imageSha256: String

    enum CodingKeys: String, CodingKey {
        case captureId = "capture_id"
        case imageSha256 = "image_sha256"
    }
}

/// Strictly opt-in Private Owner Sync client for Field Collector records & photos, aligned
/// directly with `supabase/migrations/001_field_collector.sql` triggers and owner-only RLS.
///
/// Public / standard scanning never links or invokes this client.
public final class PrivateOwnerSyncClient: Sendable {
    private static let canonicalStages: Set<String> = ["firm", "breaking", "ready", "overripe"]
    private static let allowedWBModes: Set<String> = ["auto", "locked", "custom", "unknown"]

    private let transport: any SyncHTTPTransport

    public init(transport: any SyncHTTPTransport = URLSessionSyncTransport()) {
        self.transport = transport
    }

    public func syncUnsynced(
        from store: FieldCollectorStore,
        config: PrivateOwnerSyncConfig
    ) async throws -> PrivateOwnerSyncReport {
        let creds = try config.validatedCredentials()

        let all = store.allRecords()
        let simulationCount = all.filter { $0.appMode == .simulation }.count
        let eligible = all.filter { $0.appMode != .simulation }
        let unsynced = eligible.filter { $0.syncedAt == nil }
        let skippedAlreadySynced = eligible.count - unsynced.count

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]

        var uploadedSampleIds: [String] = []
        var reconciledSampleIds: [String] = []
        var patchedGroundTruthFruitIds: [String] = []

        // Group unsynced captures by fruitId while also checking fruits with pending ground truth patches
        let unsyncedByFruit = Dictionary(grouping: unsynced, by: \.fruitId)
        let tracks = store.allFruitTracks()

        for track in tracks {
            let fruitCaptures = unsyncedByFruit[track.fruitId] ?? []
            let hasRealCaptureOrRemoteFruit = track.captures.contains { $0.appMode != .simulation }
                || track.fruitMetadata?.remoteCreatedAt != nil
            let gtNeedsPatch: Bool = {
                guard hasRealCaptureOrRemoteFruit,
                      let gt = track.groundTruth,
                      let meta = track.fruitMetadata else { return false }
                return meta.remoteGroundTruthSyncedAt != gt.updatedAt
            }()

            guard !fruitCaptures.isEmpty || gtNeedsPatch else { continue }
            guard let fruitMeta = track.fruitMetadata else { continue }
            guard fruitMeta.splitRole != .unassigned else { continue }

            // 1. Ensure parent row exists in `public.field_fruits` (inserted as `split_role = 'unassigned'`),
            //    then perform one-way `PATCH` to assign `split_role` before any upload/capture.
            try await ensureRemoteFruitAndSplitRole(
                fruit: fruitMeta,
                store: store,
                config: config,
                creds: creds,
                encoder: encoder
            )

            // 2. Upload each unsynced non-simulation capture: Storage POST (no upsert) + append-only `field_captures` POST.
            for record in fruitCaptures {
                let outcome = try await syncSingleCapture(
                    record: record,
                    store: store,
                    config: config,
                    creds: creds,
                    encoder: encoder
                )
                switch outcome {
                case .uploaded:
                    uploadedSampleIds.append(record.sampleId)
                case .reconciledExisting:
                    reconciledSampleIds.append(record.sampleId)
                }
            }

            // 3. PATCH retrospective ground truth onto `public.field_fruits` (mutable fields only).
            if gtNeedsPatch, let gt = track.groundTruth {
                try await patchGroundTruth(
                    fruit: fruitMeta,
                    groundTruth: gt,
                    store: store,
                    config: config,
                    creds: creds,
                    encoder: encoder
                )
                patchedGroundTruthFruitIds.append(track.fruitId)
            }
        }

        return PrivateOwnerSyncReport(
            uploadedSampleIds: uploadedSampleIds,
            reconciledSampleIds: reconciledSampleIds,
            patchedGroundTruthFruitIds: patchedGroundTruthFruitIds,
            skippedAlreadySynced: skippedAlreadySynced,
            skippedSimulation: simulationCount
        )
    }

    // MARK: - Step 1: Parent `public.field_fruits` create + pre-capture `split_role` assignment

    private func ensureRemoteFruitAndSplitRole(
        fruit: FieldFruitMetadata,
        store: FieldCollectorStore,
        config: PrivateOwnerSyncConfig,
        creds: ValidatedSupabaseOwnerCredentials,
        encoder: JSONEncoder
    ) async throws {
        var created = fruit.remoteCreatedAt != nil
        var splitAssigned = fruit.remoteSplitAssignedAt != nil

        if !created {
            let insertPayload = FieldFruitInsertPayload(
                fruitId: fruit.fruitUUIDLowercase,
                ownerId: creds.ownerUUID,
                fruitCode: fruit.fruitCode,
                sessionId: fruit.sessionId,
                cultivar: fruit.cultivar,
                splitRole: FieldSplitRole.unassigned.rawValue,
                sourceContext: fruit.sourceContext,
                perceivedFirmnessInitial: fruit.perceivedFirmnessInitial,
                notes: fruit.notes
            )
            let url = creds.baseURL.appendingPathComponent("rest/v1/\(config.fruitsTableName)")
            var req = authorizedRequest(url: url, method: "POST", creds: creds)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
            req.httpBody = try encoder.encode(insertPayload)

            let (data, http) = try await transport.send(req)
            if (200..<300).contains(http.statusCode) {
                created = true
                try store.markFruitRemoteState(fruitId: fruit.fruitCode, created: true)
            } else if http.statusCode == 409 {
                // Reconcile partial retry: row already exists in `public.field_fruits`.
                let existing = try await fetchRemoteFruit(
                    fruitUUID: fruit.fruitUUIDLowercase,
                    config: config,
                    creds: creds
                )
                guard let remote = existing else {
                    throw PrivateOwnerSyncError.httpFailure(
                        statusCode: http.statusCode,
                        message: String(data: data, encoding: .utf8) ?? "Fruit conflict without readable row"
                    )
                }
                created = true
                if remote.splitRole == fruit.splitRole.rawValue {
                    splitAssigned = true
                    try store.markFruitRemoteState(fruitId: fruit.fruitCode, created: true, splitAssigned: true)
                } else if remote.splitRole == FieldSplitRole.unassigned.rawValue {
                    try store.markFruitRemoteState(fruitId: fruit.fruitCode, created: true)
                } else {
                    throw PrivateOwnerSyncError.splitRoleConflict(
                        fruitId: fruit.fruitCode,
                        remote: remote.splitRole,
                        local: fruit.splitRole.rawValue
                    )
                }
            } else {
                let body = String(data: data, encoding: .utf8) ?? ""
                throw PrivateOwnerSyncError.httpFailure(statusCode: http.statusCode, message: body)
            }
        }

        if !splitAssigned {
            let patchURL = try postgrestURL(
                baseURL: creds.baseURL,
                table: config.fruitsTableName,
                queryItems: [
                    URLQueryItem(name: "fruit_id", value: "eq.\(fruit.fruitUUIDLowercase)"),
                    URLQueryItem(name: "split_role", value: "eq.unassigned"),
                ]
            )
            var req = authorizedRequest(url: patchURL, method: "PATCH", creds: creds)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
            req.httpBody = try encoder.encode(FieldFruitSplitRolePatchPayload(splitRole: fruit.splitRole.rawValue))

            let (data, http) = try await transport.send(req)
            if (200..<300).contains(http.statusCode) {
                try store.markFruitRemoteState(fruitId: fruit.fruitCode, splitAssigned: true)
            } else if http.statusCode == 400 || http.statusCode == 409 {
                if let remote = try await fetchRemoteFruit(
                    fruitUUID: fruit.fruitUUIDLowercase,
                    config: config,
                    creds: creds
                ) {
                    if remote.splitRole == fruit.splitRole.rawValue {
                        try store.markFruitRemoteState(fruitId: fruit.fruitCode, splitAssigned: true)
                        return
                    }
                    throw PrivateOwnerSyncError.splitRoleConflict(
                        fruitId: fruit.fruitCode,
                        remote: remote.splitRole,
                        local: fruit.splitRole.rawValue
                    )
                }
                let body = String(data: data, encoding: .utf8) ?? ""
                throw PrivateOwnerSyncError.httpFailure(statusCode: http.statusCode, message: body)
            } else {
                let body = String(data: data, encoding: .utf8) ?? ""
                throw PrivateOwnerSyncError.httpFailure(statusCode: http.statusCode, message: body)
            }
        }
    }

    // MARK: - Step 2: Storage POST (no overwrite) + Append-only `public.field_captures` POST

    private enum CaptureSyncOutcome {
        case uploaded
        case reconciledExisting
    }

    private func syncSingleCapture(
        record: FieldCaptureRecord,
        store: FieldCollectorStore,
        config: PrivateOwnerSyncConfig,
        creds: ValidatedSupabaseOwnerCredentials,
        encoder: JSONEncoder
    ) async throws -> CaptureSyncOutcome {
        let storagePath = "\(creds.ownerUUID)/\(record.fruitUUIDLowercase)/\(record.captureIdLowercase).jpg"
        let photoURL = store.photoURL(for: record)
        let photoData = try Data(contentsOf: photoURL)

        // Upload JPEG via POST without x-upsert (matches storage.objects INSERT-only RLS).
        let uploadURL = creds.baseURL.appendingPathComponent("storage/v1/object/\(config.storageBucket)/\(storagePath)")
        var photoReq = authorizedRequest(url: uploadURL, method: "POST", creds: creds)
        photoReq.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        photoReq.httpBody = photoData

        let (photoRespData, photoHTTP) = try await transport.send(photoReq)
        var photoExistedPreviously = false
        if (200..<300).contains(photoHTTP.statusCode) {
            photoExistedPreviously = false
        } else if isStorageDuplicateResponse(statusCode: photoHTTP.statusCode, body: photoRespData) {
            photoExistedPreviously = true
            // Check whether the capture row already exists before attempting DB insert.
            if let existing = try await fetchRemoteCapture(
                captureId: record.captureIdLowercase,
                config: config,
                creds: creds
            ) {
                guard existing.imageSha256.lowercased() == record.photoSHA256.lowercased() else {
                    throw PrivateOwnerSyncError.captureDigestMismatch(captureId: record.captureIdLowercase)
                }
                try store.markSynced(sampleIds: [record.sampleId])
                return .reconciledExisting
            }
        } else {
            let body = String(data: photoRespData, encoding: .utf8) ?? ""
            throw PrivateOwnerSyncError.httpFailure(statusCode: photoHTTP.statusCode, message: body)
        }

        // Insert typed flat row into append-only `public.field_captures` (no merge-duplicates).
        let payload = buildCapturePayload(record: record, creds: creds, storagePath: storagePath)
        let rowURL = creds.baseURL.appendingPathComponent("rest/v1/\(config.capturesTableName)")
        var rowReq = authorizedRequest(url: rowURL, method: "POST", creds: creds)
        rowReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        rowReq.setValue("return=minimal", forHTTPHeaderField: "Prefer")
        rowReq.httpBody = try encoder.encode(payload)

        let (rowRespData, rowHTTP) = try await transport.send(rowReq)
        if (200..<300).contains(rowHTTP.statusCode) {
            try store.markSynced(sampleIds: [record.sampleId])
            return photoExistedPreviously ? .reconciledExisting : .uploaded
        } else if rowHTTP.statusCode == 409 {
            if let existing = try await fetchRemoteCapture(
                captureId: record.captureIdLowercase,
                config: config,
                creds: creds
            ) {
                guard existing.imageSha256.lowercased() == record.photoSHA256.lowercased() else {
                    throw PrivateOwnerSyncError.captureDigestMismatch(captureId: record.captureIdLowercase)
                }
                try store.markSynced(sampleIds: [record.sampleId])
                return .reconciledExisting
            }
        }

        let body = String(data: rowRespData, encoding: .utf8) ?? ""
        throw PrivateOwnerSyncError.httpFailure(statusCode: rowHTTP.statusCode, message: body)
    }

    // MARK: - Step 3: Retrospective Ground Truth PATCH onto `public.field_fruits`

    private func patchGroundTruth(
        fruit: FieldFruitMetadata,
        groundTruth: FruitGroundTruth,
        store: FieldCollectorStore,
        config: PrivateOwnerSyncConfig,
        creds: ValidatedSupabaseOwnerCredentials,
        encoder: JSONEncoder
    ) async throws {
        let patchURL = try postgrestURL(
            baseURL: creds.baseURL,
            table: config.fruitsTableName,
            queryItems: [URLQueryItem(name: "fruit_id", value: "eq.\(fruit.fruitUUIDLowercase)")]
        )
        let validFirmnessN: Double? = {
            guard let f = groundTruth.firmnessNewtons, f.isFinite, f > 0 else { return nil }
            return f
        }()
        let payload = FieldFruitGroundTruthPatchPayload(
            readyDate: groundTruth.readyDate,
            readyEndDate: groundTruth.readyEndDate,
            cutCheckStage: groundTruth.cutCheckStage?.rawValue,
            cutCheckDate: groundTruth.cutCheckDate,
            cutCheckNotes: groundTruth.structuredCutSummary,
            firmnessN: validFirmnessN,
            notes: fruit.notes
        )

        var req = authorizedRequest(url: patchURL, method: "PATCH", creds: creds)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
        req.httpBody = try encoder.encode(payload)

        let (data, http) = try await transport.send(req)
        guard (200..<300).contains(http.statusCode) else {
            let body = String(data: data, encoding: .utf8) ?? ""
            throw PrivateOwnerSyncError.httpFailure(statusCode: http.statusCode, message: body)
        }
        try store.markFruitRemoteState(
            fruitId: fruit.fruitCode,
            groundTruthSyncedVersion: groundTruth.updatedAt
        )
    }

    // MARK: - Helpers & Reconciliation Queries

    private func buildCapturePayload(
        record: FieldCaptureRecord,
        creds: ValidatedSupabaseOwnerCredentials,
        storagePath: String
    ) -> FieldCaptureInsertPayload {
        func positive(_ value: Double?) -> Double? {
            guard let value, value.isFinite, value > 0 else { return nil }
            return value
        }

        let wbMode: String? = {
            guard let raw = record.exif.wbMode?.lowercased(), Self.allowedWBModes.contains(raw) else { return nil }
            return raw
        }()

        let dbStatus: String = {
            switch record.status.lowercased() {
            case "unavailable":
                return "unavailable"
            case "error":
                return "error"
            case "uncertain":
                return "uncertain"
            case "result", "evaluation-result", "estimate":
                return "estimate"
            default:
                return "unavailable"
            }
        }()

        // `predicted_stage` is `null` unless `status == 'estimate'` and the class is a canonical ripeness stage.
        let predictedStage: String? = {
            guard dbStatus == "estimate",
                  let top = record.topClass?.lowercased(),
                  Self.canonicalStages.contains(top) else {
                return nil
            }
            return top
        }()

        // `predicted_probs` is `null` when `status` is `'unavailable'` or `'error'`.
        let predictedProbs: [String: Double]? = (dbStatus == "unavailable" || dbStatus == "error")
            ? nil
            : record.probabilities

        let cleanDevice: String = {
            let trimmed = record.device.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? "iOS" : String(trimmed.prefix(128))
        }()

        return FieldCaptureInsertPayload(
            captureId: record.captureIdLowercase,
            fruitId: record.fruitUUIDLowercase,
            ownerId: creds.ownerUUID,
            capturedAt: record.capturedAt,
            utcOffsetMin: min(max(record.utcOffsetMin, -720), 840),
            storagePath: storagePath,
            imageSha256: record.photoSHA256.lowercased(),
            imageWidth: record.imageWidth,
            imageHeight: record.imageHeight,
            cropX: record.crop.x,
            cropY: record.crop.y,
            cropSize: record.crop.size,
            exifOrientation: 1,
            exposureS: positive(record.exif.exposureSeconds),
            iso: positive(record.exif.iso),
            wbMode: wbMode,
            wbRed: positive(record.exif.wbRed),
            wbGreen: positive(record.exif.wbGreen),
            wbBlue: positive(record.exif.wbBlue),
            deviceModel: cleanDevice,
            perceivedFirmness: record.perceivedFirmness,
            modelId: record.modelId,
            modelVersion: record.modelVersion,
            status: dbStatus,
            predictedStage: predictedStage,
            predictedProbs: predictedProbs,
            appMode: record.appMode == .evaluation ? "evaluation" : "local"
        )
    }

    private func fetchRemoteFruit(
        fruitUUID: String,
        config: PrivateOwnerSyncConfig,
        creds: ValidatedSupabaseOwnerCredentials
    ) async throws -> RemoteFruitRow? {
        let url = try postgrestURL(
            baseURL: creds.baseURL,
            table: config.fruitsTableName,
            queryItems: [
                URLQueryItem(name: "fruit_id", value: "eq.\(fruitUUID)"),
                URLQueryItem(name: "select", value: "fruit_id,split_role"),
            ]
        )
        var req = authorizedRequest(url: url, method: "GET", creds: creds)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await transport.send(req)
        guard (200..<300).contains(http.statusCode) else { return nil }
        let rows = try JSONDecoder().decode([RemoteFruitRow].self, from: data)
        return rows.first
    }

    private func fetchRemoteCapture(
        captureId: String,
        config: PrivateOwnerSyncConfig,
        creds: ValidatedSupabaseOwnerCredentials
    ) async throws -> RemoteCaptureRow? {
        let url = try postgrestURL(
            baseURL: creds.baseURL,
            table: config.capturesTableName,
            queryItems: [
                URLQueryItem(name: "capture_id", value: "eq.\(captureId)"),
                URLQueryItem(name: "select", value: "capture_id,image_sha256"),
            ]
        )
        var req = authorizedRequest(url: url, method: "GET", creds: creds)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await transport.send(req)
        guard (200..<300).contains(http.statusCode) else { return nil }
        let rows = try JSONDecoder().decode([RemoteCaptureRow].self, from: data)
        return rows.first
    }

    private func authorizedRequest(
        url: URL,
        method: String,
        creds: ValidatedSupabaseOwnerCredentials
    ) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(creds.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue(creds.publishableKey, forHTTPHeaderField: "apikey")
        return req
    }

    private func postgrestURL(
        baseURL: URL,
        table: String,
        queryItems: [URLQueryItem]
    ) throws -> URL {
        let tableURL = baseURL.appendingPathComponent("rest/v1/\(table)")
        guard var components = URLComponents(url: tableURL, resolvingAgainstBaseURL: false) else {
            throw PrivateOwnerSyncError.unconfiguredCredentials
        }
        components.queryItems = queryItems
        guard let url = components.url else {
            throw PrivateOwnerSyncError.unconfiguredCredentials
        }
        return url
    }

    private func isStorageDuplicateResponse(statusCode: Int, body: Data) -> Bool {
        if statusCode == 409 {
            return true
        }
        if statusCode == 400, let text = String(data: body, encoding: .utf8)?.lowercased() {
            return text.contains("already exists") || text.contains("duplicate") || text.contains("\"409\"")
        }
        return false
    }
}
