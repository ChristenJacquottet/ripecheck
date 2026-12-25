import Foundation
import RipeCheckCore
import XCTest
@testable import RipeCheckFieldCollectorCore

private final class ScriptedTransport: SyncHTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private(set) var requests: [URLRequest] = []
    private let responder: @Sendable (URLRequest, Int) -> (Int, Data)

    init(responder: @escaping @Sendable (URLRequest, Int) -> (Int, Data)) {
        self.responder = responder
    }

    convenience init(failOnAnyCall: Bool = false, statusCode: Int = 200) {
        self.init { _, _ in
            if failOnAnyCall {
                XCTFail("Network transport must NEVER be called when Private Owner Sync is disabled or invalid")
            }
            return (statusCode, Data("[]".utf8))
        }
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let index: Int = lock.withLock {
            let idx = requests.count
            requests.append(request)
            return idx
        }
        let (code, body) = responder(request, index)
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: code,
            httpVersion: nil,
            headerFields: nil
        )!
        return (body, response)
    }
}

final class FieldCollectorStoreTests: XCTestCase {
    private let ownerUUID = "11111111-1111-4111-8111-111111111111"

    private func makeTempDir() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("rc-field-\(UUID().uuidString)")
    }

    private func makeJWT(payload: [String: Any]) -> String {
        func b64url(_ dict: [String: Any]) -> String {
            let data = try! JSONSerialization.data(withJSONObject: dict)
            return data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        let header = b64url(["alg": "HS256", "typ": "JWT"])
        let body = b64url(payload)
        return "\(header).\(body).signature"
    }

    private func ownerSessionJWT() -> String {
        makeJWT(payload: ["sub": ownerUUID, "role": "authenticated", "aud": "authenticated"])
    }

    private func serviceRoleJWT() -> String {
        makeJWT(payload: ["role": "service_role", "iss": "supabase"])
    }

    func testStoreDirectoryIsExcludedFromICloudBackupAndStagesAreExactFourClasses() throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let store = try FieldCollectorStore(baseDirectoryURL: root)
        let values = try store.baseDirectoryURL.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true, "Field Collector storage must set isExcludedFromBackup = true")
        XCTAssertEqual(CutCheckStage.allCases.map(\.rawValue), ["firm", "breaking", "ready", "overripe"])
    }

    func testNoModelJSONLBundleRoundTripEmitsExplicitNullsAndRequiredMetadata() throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let store = try FieldCollectorStore(baseDirectoryURL: root)
        let jpegBytes = Data("fake-no-model-jpeg-bytes".utf8)
        let capturedDate = Date(timeIntervalSince1970: 1_793_800_000)
        let tz = TimeZone(secondsFromGMT: -5 * 3600)!

        let rec = try store.logCapture(
            fruitId: "H01",
            jpegData: jpegBytes,
            imageSize: PixelSize(width: 1920, height: 1080),
            crop: CropRect(x: 420, y: 120, width: 840, height: 840),
            outcome: .unavailable(reason: .noModel, detail: "No validated model"),
            appMode: .local,
            splitRole: .phoneTestHoldout,
            sessionId: "sess-holdout-kitchen",
            exif: CaptureEXIFTelemetry(
                exposureEV: 0.25,
                exposureSeconds: 0.01,
                iso: 125.0,
                whiteBalanceKelvin: 5200,
                wbMode: "auto",
                wbRed: 1.8,
                wbGreen: 1.0,
                wbBlue: 1.4
            ),
            perceivedFirmness: 2,
            notes: "Kitchen counter daylight",
            capturedAt: capturedDate,
            timeZone: tz
        )

        _ = try store.updateGroundTruth(
            fruitId: "H01",
            readyDate: "2026-11-08",
            readyEndDate: "2026-11-10",
            cutCheckDate: "2026-11-09",
            cutCheckStage: .ready,
            fleshColour: "Creamy yellow",
            browning: .slight,
            vascularStreaking: false,
            bruising: true,
            internalDefect: true,
            cutCheckNotes: "small dark spot near pit",
            cultivar: "Hass",
            firmnessNewtons: 10.5
        )

        let exportRoot = makeTempDir()
        defer { try? FileManager.default.removeItem(at: exportRoot) }
        let bundle = try store.exportBundle(to: exportRoot, date: capturedDate)
        XCTAssertEqual(bundle.recordCount, 1)
        XCTAssertEqual(bundle.photoCount, 1)

        let jsonlText = try String(contentsOf: bundle.jsonlURL, encoding: .utf8)
        let lines = jsonlText.split(separator: "\n")
        XCTAssertEqual(lines.count, 1)

        // Inspect raw JSON object to verify ALL 4 nullable prediction/model keys are explicitly `null` (never omitted!)
        let rawLineData = Data(lines[0].utf8)
        let rawObj = try XCTUnwrap(JSONSerialization.jsonObject(with: rawLineData) as? [String: Any])
        for nullableKey in ["top_class", "probabilities", "model_id", "model_version"] {
            XCTAssertTrue(rawObj.keys.contains(nullableKey), "JSONL must explicitly emit '\(nullableKey)' even when null")
            XCTAssertTrue(rawObj[nullableKey] is NSNull, "JSONL '\(nullableKey)' must be explicit JSON null for unavailable capture")
        }

        XCTAssertEqual(rawObj["status"] as? String, "unavailable")
        XCTAssertEqual(rawObj["split_role"] as? String, "phone_test_holdout")
        XCTAssertEqual(rawObj["session_id"] as? String, "sess-holdout-kitchen")
        XCTAssertEqual(rawObj["utc_offset_min"] as? Int, -300)
        XCTAssertEqual(rawObj["image_sha256"] as? String, rec.photoSHA256)
        XCTAssertEqual(rawObj["capture_id"] as? String, rec.captureIdLowercase)
        XCTAssertEqual(rawObj["fruit_uuid"] as? String, rec.fruitUUIDLowercase)
        XCTAssertEqual(rawObj["cut_check_stage"] as? String, "ready")
        XCTAssertEqual(rawObj["internal_defect"] as? Bool, true)

        // Round-trip decode JSONL back into FieldCaptureRecord
        let roundTripped = try JSONDecoder().decode(FieldCaptureRecord.self, from: rawLineData)
        XCTAssertEqual(roundTripped.sampleId, rec.sampleId)
        XCTAssertEqual(roundTripped.captureId, rec.captureId)
        XCTAssertEqual(roundTripped.fruitUUID, rec.fruitUUID)
        XCTAssertEqual(roundTripped.splitRole, .phoneTestHoldout)
        XCTAssertEqual(roundTripped.sessionId, "sess-holdout-kitchen")
        XCTAssertEqual(roundTripped.utcOffsetMin, -300)
        XCTAssertEqual(roundTripped.photoSHA256, rec.photoSHA256)
        XCTAssertNil(roundTripped.topClass)
        XCTAssertNil(roundTripped.probabilities)
        XCTAssertNil(roundTripped.modelId)
        XCTAssertNil(roundTripped.modelVersion)
        XCTAssertEqual(roundTripped.cutCheckStage, .ready)
        XCTAssertTrue(roundTripped.internalDefect)

        let csv = try String(contentsOf: bundle.groundTruthCSVURL, encoding: .utf8)
        XCTAssertTrue(csv.contains("fruit_id,ready_date,ready_end_date,cut_check_stage,cut_check_date,firmness_n,cut_check,cultivar"))
        XCTAssertTrue(csv.contains("H01,2026-11-08,2026-11-10,ready,2026-11-09,10.50,ready; flesh=Creamy yellow; browning=slight; bruising; internal-defect; small dark spot near pit,Hass"))
    }

    func testFruitIdGroupingPreCaptureSplitImmutabilityAndInvalidInputs() throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try FieldCollectorStore(baseDirectoryURL: root)

        // Unassigned split role rejected on capture
        XCTAssertThrowsError(
            try store.logCapture(
                fruitId: "A01",
                jpegData: Data([1, 2]),
                imageSize: PixelSize(width: 100, height: 100),
                crop: CropRect(x: 0, y: 0, width: 100, height: 100),
                outcome: .unavailable(reason: .noModel, detail: ""),
                appMode: .local,
                splitRole: .unassigned
            )
        ) { err in
            XCTAssertEqual(err as? FieldCollectorError, .unassignedSplitRole)
        }

        // First capture locks splitRole = .train and stable fruitUUID
        let first = try store.logCapture(
            fruitId: " A01 ",
            jpegData: Data("day1".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .local,
            splitRole: .train
        )

        // Reassigning splitRole on second capture for A01 must throw
        XCTAssertThrowsError(
            try store.logCapture(
                fruitId: "A01",
                jpegData: Data("day2".utf8),
                imageSize: PixelSize(width: 640, height: 480),
                crop: CropRect(x: 80, y: 0, width: 480, height: 480),
                outcome: .unavailable(reason: .noModel, detail: ""),
                appMode: .local,
                splitRole: .val
            )
        ) { err in
            XCTAssertEqual(err as? FieldCollectorError, .splitRoleImmutable(fruitId: "A01", existing: .train, attempted: .val))
        }

        // Second capture with nil splitRole inherits stable fruitUUID + sessionId
        let second = try store.logCapture(
            fruitId: "A01",
            jpegData: Data("day2".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .local
        )
        XCTAssertEqual(second.fruitUUID, first.fruitUUID)
        XCTAssertEqual(second.sessionId, first.sessionId)
        XCTAssertNotEqual(second.captureId, first.captureId)

        // Invalid calendar dates (e.g. 2026-02-31) and reversed window are rejected
        XCTAssertThrowsError(try store.updateGroundTruth(fruitId: "A01", readyDate: "2026-02-31", cutCheckStage: .ready))
        XCTAssertThrowsError(try store.updateGroundTruth(fruitId: "A01", readyDate: "2026-11-10", readyEndDate: "2026-11-08", cutCheckStage: .ready))
    }

    func testPrivateOwnerSyncRejectsDisabledHTTPMissingKeysServiceRoleAndSecretKeys() async throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try FieldCollectorStore(baseDirectoryURL: root)
        _ = try store.logCapture(
            fruitId: "A09",
            jpegData: Data("photo".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .local,
            splitRole: .train
        )

        let zeroTransport = ScriptedTransport(failOnAnyCall: true)
        let client = PrivateOwnerSyncClient(transport: zeroTransport)

        let invalidConfigs: [(PrivateOwnerSyncConfig, PrivateOwnerSyncError)] = [
            (.disabled, .syncDisabled),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "http://example.supabase.co"), accessToken: ownerSessionJWT(), apiKey: "sb_publishable_demo"),
                .insecureSupabaseURL
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: ownerSessionJWT(), apiKey: ""),
                .unconfiguredCredentials
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: "", apiKey: "sb_publishable_demo"),
                .unconfiguredCredentials
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: ownerSessionJWT(), apiKey: "sb_secret_forbidden"),
                .forbiddenSecretOrServiceRoleCredential
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: serviceRoleJWT(), apiKey: "sb_publishable_demo"),
                .forbiddenSecretOrServiceRoleCredential
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: ownerSessionJWT(), apiKey: serviceRoleJWT()),
                .forbiddenSecretOrServiceRoleCredential
            ),
            (
                PrivateOwnerSyncConfig(isEnabled: true, supabaseURL: URL(string: "https://example.supabase.co"), accessToken: "not-a-jwt", apiKey: "sb_publishable_demo"),
                .invalidOwnerSessionJWT
            ),
        ]

        for (cfg, expectedError) in invalidConfigs {
            XCTAssertFalse(cfg.isConfiguredAndEnabled)
            do {
                _ = try await client.syncUnsynced(from: store, config: cfg)
                XCTFail("Expected error \(expectedError)")
            } catch let error as PrivateOwnerSyncError {
                XCTAssertEqual(error, expectedError)
            }
        }
        XCTAssertTrue(zeroTransport.requests.isEmpty)
    }

    func testPrivateOwnerSyncFollows001SQLProtocolSkipsSimulationAndPatchesGroundTruth() async throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try FieldCollectorStore(baseDirectoryURL: root)

        let realRec = try store.logCapture(
            fruitId: "A12",
            jpegData: Data("jpeg-real-bytes".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .local,
            splitRole: .phoneTestHoldout,
            sessionId: "sess-a12",
            exif: CaptureEXIFTelemetry(exposureEV: 0.1, exposureSeconds: 0.02, iso: 100, whiteBalanceKelvin: 5000, wbMode: "auto", wbRed: 1.5, wbGreen: 1.0, wbBlue: 1.3),
            perceivedFirmness: 2,
            timeZone: TimeZone(secondsFromGMT: -3600)!
        )
        // Simulation capture MUST be skipped completely (never uploaded or inserted)
        _ = try store.logCapture(
            fruitId: "A12",
            jpegData: Data("jpeg-sim-bytes".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .simulation
        )

        let transport = ScriptedTransport(statusCode: 201)
        let client = PrivateOwnerSyncClient(transport: transport)
        let jwt = ownerSessionJWT()
        let config = PrivateOwnerSyncConfig(
            isEnabled: true,
            supabaseURL: URL(string: "https://private-owner.supabase.co"),
            accessToken: jwt,
            apiKey: "sb_publishable_demo"
        )

        let report1 = try await client.syncUnsynced(from: store, config: config)
        XCTAssertEqual(report1.uploadedSampleIds, [realRec.sampleId])
        XCTAssertEqual(report1.skippedAlreadySynced, 0)
        XCTAssertEqual(report1.skippedSimulation, 1)

        // Exact 4-request sequence matching 001_field_collector.sql:
        // 1) POST /rest/v1/field_fruits (split_role = 'unassigned')
        // 2) PATCH /rest/v1/field_fruits?fruit_id=eq.<uuid>&split_role=eq.unassigned (split_role = 'phone_test_holdout')
        // 3) POST /storage/v1/object/field-captures/<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg (NO x-upsert!)
        // 4) POST /rest/v1/field_captures (flat typed row, NO merge-duplicates!)
        XCTAssertEqual(transport.requests.count, 4)

        let r0 = transport.requests[0]
        XCTAssertEqual(r0.httpMethod, "POST")
        XCTAssertTrue(r0.url!.path.hasSuffix("/rest/v1/field_fruits"))
        XCTAssertEqual(r0.value(forHTTPHeaderField: "Authorization"), "Bearer \(jwt)")
        XCTAssertEqual(r0.value(forHTTPHeaderField: "apikey"), "sb_publishable_demo")
        let fruitInsertBody = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(r0.httpBody)) as? [String: Any])
        XCTAssertEqual(fruitInsertBody["fruit_id"] as? String, realRec.fruitUUIDLowercase)
        XCTAssertEqual(fruitInsertBody["owner_id"] as? String, ownerUUID)
        XCTAssertEqual(fruitInsertBody["split_role"] as? String, "unassigned")
        XCTAssertEqual(fruitInsertBody["session_id"] as? String, "sess-a12")

        let r1 = transport.requests[1]
        XCTAssertEqual(r1.httpMethod, "PATCH")
        XCTAssertTrue(r1.url!.absoluteString.contains("/rest/v1/field_fruits?fruit_id=eq.\(realRec.fruitUUIDLowercase)"))
        let splitBody = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(r1.httpBody)) as? [String: Any])
        XCTAssertEqual(splitBody["split_role"] as? String, "phone_test_holdout")

        let r2 = transport.requests[2]
        XCTAssertEqual(r2.httpMethod, "POST")
        let expectedPath = "\(ownerUUID)/\(realRec.fruitUUIDLowercase)/\(realRec.captureIdLowercase).jpg"
        XCTAssertTrue(r2.url!.path.hasSuffix("/storage/v1/object/field-captures/\(expectedPath)"))
        XCTAssertNil(r2.value(forHTTPHeaderField: "x-upsert"), "Storage upload must NOT use x-upsert (INSERT-only RLS)")

        let r3 = transport.requests[3]
        XCTAssertEqual(r3.httpMethod, "POST")
        XCTAssertTrue(r3.url!.path.hasSuffix("/rest/v1/field_captures"))
        XCTAssertNotEqual(r3.value(forHTTPHeaderField: "Prefer"), "resolution=merge-duplicates")
        let capBody = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(r3.httpBody)) as? [String: Any])
        XCTAssertEqual(capBody["capture_id"] as? String, realRec.captureIdLowercase)
        XCTAssertEqual(capBody["fruit_id"] as? String, realRec.fruitUUIDLowercase)
        XCTAssertEqual(capBody["storage_path"] as? String, expectedPath)
        XCTAssertEqual(capBody["image_sha256"] as? String, realRec.photoSHA256)
        XCTAssertEqual(capBody["utc_offset_min"] as? Int, -60)
        XCTAssertEqual(capBody["crop_x"] as? Int, 80)
        XCTAssertEqual(capBody["crop_size"] as? Int, 480)
        XCTAssertEqual(capBody["exposure_s"] as? Double, 0.02)
        XCTAssertEqual(capBody["wb_mode"] as? String, "auto")
        XCTAssertEqual(capBody["app_mode"] as? String, "local")
        XCTAssertEqual(capBody["status"] as? String, "unavailable")
        XCTAssertTrue(capBody["predicted_stage"] is NSNull)
        XCTAssertTrue(capBody["predicted_probs"] is NSNull)

        // Second sync before ground truth -> zero additional requests
        let report2 = try await client.syncUnsynced(from: store, config: config)
        XCTAssertTrue(report2.uploadedSampleIds.isEmpty)
        XCTAssertTrue(report2.patchedGroundTruthFruitIds.isEmpty)
        XCTAssertEqual(report2.skippedAlreadySynced, 1)
        XCTAssertEqual(transport.requests.count, 4)

        // Add retrospective ground truth -> third sync sends ONLY PATCH onto `public.field_fruits`
        _ = try store.updateGroundTruth(
            fruitId: "A12",
            readyDate: "2026-11-12",
            readyEndDate: "2026-11-14",
            cutCheckDate: "2026-11-13",
            cutCheckStage: .ready,
            cutCheckNotes: "creamy flesh",
            firmnessNewtons: 11.2
        )
        let report3 = try await client.syncUnsynced(from: store, config: config)
        XCTAssertEqual(report3.patchedGroundTruthFruitIds, ["A12"])
        XCTAssertEqual(transport.requests.count, 5)
        let r4 = transport.requests[4]
        XCTAssertEqual(r4.httpMethod, "PATCH")
        XCTAssertTrue(r4.url!.absoluteString.contains("/rest/v1/field_fruits?fruit_id=eq.\(realRec.fruitUUIDLowercase)"))
        let gtBody = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(r4.httpBody)) as? [String: Any])
        XCTAssertEqual(gtBody["ready_date"] as? String, "2026-11-12")
        XCTAssertEqual(gtBody["ready_end_date"] as? String, "2026-11-14")
        XCTAssertEqual(gtBody["cut_check_stage"] as? String, "ready")
        XCTAssertEqual(gtBody["cut_check_date"] as? String, "2026-11-13")
        XCTAssertEqual(gtBody["firmness_n"] as? Double, 11.2)
        // Identity fields MUST NEVER be included in PATCH payload
        XCTAssertNil(gtBody["fruit_id"])
        XCTAssertNil(gtBody["owner_id"])
        XCTAssertNil(gtBody["session_id"])
    }

    func testPrivateOwnerSyncReconcilesPartialRetryIdempotentlyByCaptureUUID() async throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try FieldCollectorStore(baseDirectoryURL: root)
        let rec = try store.logCapture(
            fruitId: "R01",
            jpegData: Data("retry-photo-bytes".utf8),
            imageSize: PixelSize(width: 640, height: 480),
            crop: CropRect(x: 80, y: 0, width: 480, height: 480),
            outcome: .unavailable(reason: .noModel, detail: ""),
            appMode: .local,
            splitRole: .train
        )
        let fruitUUID = rec.fruitUUIDLowercase
        let captureUUID = rec.captureIdLowercase

        // Simulate partial prior attempt:
        // - fruit already created & assigned `train` (POST returns 409, GET returns split_role=train)
        // - storage object already uploaded (POST returns 409)
        // - field_captures row does NOT exist yet (GET returns []), so POST field_captures succeeds 201!
        let transport = ScriptedTransport { req, _ in
            let path = req.url?.path ?? ""
            let method = req.httpMethod ?? ""
            if method == "POST", path.hasSuffix("/rest/v1/field_fruits") {
                return (409, Data("{\"code\":\"23505\"}".utf8))
            }
            if method == "GET", path.hasSuffix("/rest/v1/field_fruits") {
                return (200, Data("[{\"fruit_id\":\"\(fruitUUID)\",\"split_role\":\"train\"}]".utf8))
            }
            if method == "POST", path.contains("/storage/v1/object/field-captures/") {
                return (409, Data("{\"error\":\"Duplicate\",\"message\":\"The resource already exists\"}".utf8))
            }
            if method == "GET", path.hasSuffix("/rest/v1/field_captures") {
                return (200, Data("[]".utf8))
            }
            if method == "POST", path.hasSuffix("/rest/v1/field_captures") {
                return (201, Data())
            }
            XCTFail("Unexpected request: \(method) \(req.url?.absoluteString ?? "")")
            return (500, Data())
        }

        let client = PrivateOwnerSyncClient(transport: transport)
        let config = PrivateOwnerSyncConfig(
            isEnabled: true,
            supabaseURL: URL(string: "https://private-owner.supabase.co"),
            accessToken: ownerSessionJWT(),
            apiKey: "sb_publishable_demo"
        )
        let report = try await client.syncUnsynced(from: store, config: config)
        XCTAssertEqual(report.reconciledSampleIds, [rec.sampleId])
        XCTAssertTrue(report.uploadedSampleIds.isEmpty)
        XCTAssertEqual(store.allRecords().first?.captureIdLowercase, captureUUID)
        XCTAssertNotNil(store.allRecords().first?.syncedAt)
    }

    func testPrivateOwnerSyncMapsCaptureStatusAndPredictionNullabilityExactly() async throws {
        let root = makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try FieldCollectorStore(baseDirectoryURL: root)

        let modelId = ModelIdentity(modelId: "ripecheck-stage", version: "0.2.0", kind: .candidate)
        let scores = [
            ClassScore(id: "firm", label: "Firm", probability: 0.1),
            ClassScore(id: "breaking", label: "Breaking", probability: 0.2),
            ClassScore(id: "ready", label: "Ready", probability: 0.65),
            ClassScore(id: "overripe", label: "Overripe", probability: 0.05),
        ]
        let uncertainOutcome = AnalysisOutcome.scored(
            ScoredOutcome(
                isUncertain: true,
                resultKind: .evaluationResult,
                label: OutcomeLabels.evaluation,
                top: scores[2],
                scores: scores,
                minConfidence: 0.70,
                model: modelId
            )
        )
        let estimateOutcome = AnalysisOutcome.scored(
            ScoredOutcome(
                isUncertain: false,
                resultKind: .evaluationResult,
                label: OutcomeLabels.evaluation,
                top: scores[2],
                scores: scores,
                minConfidence: 0.60,
                model: modelId
            )
        )

        _ = try store.logCapture(
            fruitId: "S01",
            jpegData: Data("uncertain-img".utf8),
            imageSize: PixelSize(width: 224, height: 224),
            crop: CropRect(x: 0, y: 0, width: 224, height: 224),
            outcome: uncertainOutcome,
            appMode: .evaluation,
            splitRole: .val,
            capturedAt: Date(timeIntervalSince1970: 1_793_800_000)
        )
        _ = try store.logCapture(
            fruitId: "S01",
            jpegData: Data("estimate-img".utf8),
            imageSize: PixelSize(width: 224, height: 224),
            crop: CropRect(x: 0, y: 0, width: 224, height: 224),
            outcome: estimateOutcome,
            appMode: .evaluation,
            capturedAt: Date(timeIntervalSince1970: 1_793_800_100)
        )
        _ = try store.logCapture(
            fruitId: "S01",
            jpegData: Data("error-img".utf8),
            imageSize: PixelSize(width: 224, height: 224),
            crop: CropRect(x: 0, y: 0, width: 224, height: 224),
            outcome: .error(reason: .inferenceFailed, detail: "boom"),
            appMode: .evaluation,
            capturedAt: Date(timeIntervalSince1970: 1_793_800_200)
        )

        let transport = ScriptedTransport(statusCode: 201)
        let client = PrivateOwnerSyncClient(transport: transport)
        let config = PrivateOwnerSyncConfig(
            isEnabled: true,
            supabaseURL: URL(string: "https://private-owner.supabase.co"),
            accessToken: ownerSessionJWT(),
            apiKey: "sb_publishable_demo"
        )
        let report = try await client.syncUnsynced(from: store, config: config)
        XCTAssertEqual(report.uploadedSampleIds.count, 3)

        let capturePosts = transport.requests.filter {
            $0.httpMethod == "POST" && ($0.url?.path.hasSuffix("/rest/v1/field_captures") == true)
        }
        XCTAssertEqual(capturePosts.count, 3)

        let b0 = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(capturePosts[0].httpBody)) as? [String: Any])
        XCTAssertEqual(b0["status"] as? String, "uncertain")
        XCTAssertTrue(b0["predicted_stage"] is NSNull, "predicted_stage must be null when status is uncertain")
        XCTAssertNotNil(b0["predicted_probs"] as? [String: Any])

        let b1 = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(capturePosts[1].httpBody)) as? [String: Any])
        XCTAssertEqual(b1["status"] as? String, "estimate")
        XCTAssertEqual(b1["predicted_stage"] as? String, "ready")
        XCTAssertNotNil(b1["predicted_probs"] as? [String: Any])

        let b2 = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(capturePosts[2].httpBody)) as? [String: Any])
        XCTAssertEqual(b2["status"] as? String, "error")
        XCTAssertTrue(b2["predicted_stage"] is NSNull)
        XCTAssertTrue(b2["predicted_probs"] is NSNull)
    }
}
