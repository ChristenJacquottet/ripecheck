import Foundation
import XCTest
@testable import RipeCheckCore

final class ModelMetadataTests: XCTestCase {
    private func validMetadataJSON(
        kind: String = "candidate",
        evalStatus: String = "not-evaluated",
        report: String? = nil,
        filePath: String = "model.onnx",
        createdAt: String = "2026-11-04T12:00:00Z",
        extraRootKey: Bool = false
    ) -> Data {
        let reportJSON = report.map { "\"\($0)\"" } ?? "null"
        let extra = extraRootKey ? ", \"unexpectedField\": true" : ""
        let json = """
        {
          "schemaVersion": 1,
          "modelId": "ripecheck-hass-v1",
          "version": "1.0.0-rc.1",
          "kind": "\(kind)",
          "task": "ripeness-stage-v1",
          "createdAt": "\(createdAt)",
          "file": {
            "path": "\(filePath)",
            "sha256": "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90",
            "bytes": 1024
          },
          "input": {
            "name": "input",
            "layout": "NCHW",
            "width": 224,
            "height": 224,
            "channels": 3,
            "colorSpace": "srgb",
            "preprocessing": "ripecheck-preprocess-v1",
            "mean": [0.485, 0.456, 0.406],
            "std": [0.229, 0.224, 0.225]
          },
          "output": {
            "name": "logits",
            "type": "logits",
            "temperature": 1.25
          },
          "classes": [
            {"id": "firm", "label": "Firm", "description": "Unripe"},
            {"id": "breaking", "label": "Breaking", "description": "Almost ready"},
            {"id": "ready", "label": "Ready", "description": "Ready to eat"},
            {"id": "overripe", "label": "Overripe", "description": "Past its best"}
          ],
          "decision": {
            "minConfidence": 0.65,
            "calibrated": true
          },
          "provenance": {
            "dataset": "hass-mendeley",
            "dataCard": "docs/datasets/hass-mendeley.md",
            "trainingRun": "runs/2026-11-04",
            "notes": "Test metadata"
          },
          "evaluation": {
            "status": "\(evalStatus)",
            "report": \(reportJSON),
            "testSet": null,
            "summary": null
          }\(extra)
        }
        """
        return Data(json.utf8)
    }

    func testValidCandidateAndReleasedStrictV1Metadata() {
        let candidate = ModelMetadataValidator.parse(jsonData: validMetadataJSON())
        guard case .valid(let meta) = candidate else {
            return XCTFail("Expected valid candidate metadata, got \(candidate)")
        }
        XCTAssertEqual(meta.modelId, "ripecheck-hass-v1")
        XCTAssertEqual(meta.classes.map(\.id), ["firm", "breaking", "ready", "overripe"])

        let released = ModelMetadataValidator.parse(
            jsonData: validMetadataJSON(kind: "released", evalStatus: "passed", report: "docs/reports/gate.md")
        )
        guard case .valid(let releasedMeta) = released else {
            return XCTFail("Expected valid released metadata, got \(released)")
        }
        XCTAssertEqual(releasedMeta.kind, .released)

        // model.json stays strictly v1 (.onnx only — Core ML bundle paths belong in coreml.json sidecar)
        let nonOnnx = ModelMetadataValidator.parse(jsonData: validMetadataJSON(filePath: "model.mlpackage"))
        if case .valid = nonOnnx {
            XCTFail("model.json must remain strictly v1 (.onnx file.path); Core ML details belong in coreml.json")
        }
    }

    func testMissingNullableRequiredKeysAreRejectedWhileExplicitNullSucceeds() throws {
        // Explicit null for all 5 nullable required keys must succeed
        let explicitNulls = Data("""
        {
          "schemaVersion": 1,
          "modelId": "ripecheck-hass-v1",
          "version": "1.0.0",
          "kind": "candidate",
          "task": "ripeness-stage-v1",
          "createdAt": "2026-11-04T12:00:00Z",
          "file": {"path": "model.onnx", "sha256": "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90", "bytes": 1024},
          "input": {"name": "input", "layout": "NCHW", "width": 224, "height": 224, "channels": 3, "colorSpace": "srgb", "preprocessing": "ripecheck-preprocess-v1", "mean": [0.5, 0.5, 0.5], "std": [0.25, 0.25, 0.25]},
          "output": {"name": "logits", "type": "logits", "temperature": 1.0},
          "classes": [
            {"id": "firm", "label": "Firm", "description": "Unripe"},
            {"id": "ready", "label": "Ready", "description": "Ready"}
          ],
          "decision": {"minConfidence": 0.6, "calibrated": false},
          "provenance": {"dataset": "test", "dataCard": null, "trainingRun": null, "notes": ""},
          "evaluation": {"status": "not-evaluated", "report": null, "testSet": null, "summary": null}
        }
        """.utf8)
        guard case .valid = ModelMetadataValidator.parse(jsonData: explicitNulls) else {
            return XCTFail("Explicit nulls for nullable required keys must succeed")
        }

        // Omitting ANY required nullable key must fail BOTH ModelMetadataValidator.parse AND direct JSONDecoder
        let removableKeys: [(section: String, key: String)] = [
            ("provenance", "dataCard"),
            ("provenance", "trainingRun"),
            ("evaluation", "report"),
            ("evaluation", "testSet"),
            ("evaluation", "summary"),
        ]
        for (section, key) in removableKeys {
            var root = try XCTUnwrap(JSONSerialization.jsonObject(with: explicitNulls) as? [String: Any])
            var sub = try XCTUnwrap(root[section] as? [String: Any])
            sub.removeValue(forKey: key)
            root[section] = sub
            let mutated = try JSONSerialization.data(withJSONObject: root)

            if case .valid = ModelMetadataValidator.parse(jsonData: mutated) {
                XCTFail("Missing required nullable key \(section).\(key) must be rejected by validator")
            }
            XCTAssertThrowsError(
                try JSONDecoder().decode(ModelMetadata.self, from: mutated),
                "Missing required nullable key \(section).\(key) must throw in custom init(from:)"
            )
        }
    }

    func testStrictISO8601CalendarDateValidation() {
        let validDates = [
            "2026-11-04T12:00:00Z",
            "2024-02-29T23:59:59Z",
            "2000-02-29T00:00:00+00:00",
            "2026-11-04T12:34:56.789Z",
            "2026-11-04T12:34:56.123456+02:00",
            "2026-11-04T08:15:00-05:30",
        ]
        for ts in validDates {
            guard case .valid = ModelMetadataValidator.parse(jsonData: validMetadataJSON(createdAt: ts)) else {
                return XCTFail("Expected valid ISO-8601 timestamp '\(ts)' to pass")
            }
        }

        let invalidDates = [
            "2026-02-31T00:00:00Z",
            "2026-02-29T00:00:00Z", // 2026 is not a leap year
            "2100-02-29T00:00:00Z", // 2100 is not a leap year
            "2026-04-31T12:00:00Z",
            "2026-13-01T12:00:00Z",
            "2026-00-10T12:00:00Z",
            "2026-11-04T24:00:00Z",
            "2026-11-04T12:60:00Z",
            "2026-11-04T12:00:00", // missing timezone offset
            "2026-11-04T12:00:00+25:00",
        ]
        for ts in invalidDates {
            if case .valid = ModelMetadataValidator.parse(jsonData: validMetadataJSON(createdAt: ts)) {
                XCTFail("Expected invalid ISO-8601 timestamp '\(ts)' to be rejected")
            }
        }
    }

    func testEnforcesReleaseGateCrossFieldRules() {
        let releasedNotPassed = ModelMetadataValidator.parse(
            jsonData: validMetadataJSON(kind: "released", evalStatus: "failed", report: "docs/reports/gate.md")
        )
        if case .valid = releasedNotPassed {
            XCTFail("Released model with failed evaluation must be rejected")
        }

        let releasedNoReport = ModelMetadataValidator.parse(
            jsonData: validMetadataJSON(kind: "released", evalStatus: "passed", report: nil)
        )
        if case .valid = releasedNoReport {
            XCTFail("Released model without report must be rejected")
        }

        let fixturePassed = ModelMetadataValidator.parse(
            jsonData: validMetadataJSON(kind: "synthetic-fixture", evalStatus: "passed", report: "docs/reports/gate.md")
        )
        if case .valid = fixturePassed {
            XCTFail("Synthetic fixture cannot have passed evaluation status")
        }
    }

    func testRejectsUnexpectedKeysAndUnknownClassMap() {
        let extraKey = ModelMetadataValidator.parse(jsonData: validMetadataJSON(extraRootKey: true))
        if case .valid = extraKey {
            XCTFail("Unexpected root property must fail validation")
        }

        let duplicateClasses = Data("""
        {
          "schemaVersion": 1,
          "modelId": "dup-test",
          "version": "1.0.0",
          "kind": "candidate",
          "task": "test",
          "createdAt": "2026-11-04T12:00:00Z",
          "file": {"path": "model.onnx", "sha256": "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90", "bytes": 10},
          "input": {"name": "input", "layout": "NCHW", "width": 224, "height": 224, "channels": 3, "colorSpace": "srgb", "preprocessing": "ripecheck-preprocess-v1", "mean": [0.5,0.5,0.5], "std": [0.25,0.25,0.25]},
          "output": {"name": "logits", "type": "logits", "temperature": 1.0},
          "classes": [
            {"id": "firm", "label": "Firm", "description": ""},
            {"id": "firm", "label": "Firm 2", "description": ""}
          ],
          "decision": {"minConfidence": 0.6, "calibrated": false},
          "provenance": {"dataset": "test", "dataCard": null, "trainingRun": null, "notes": ""},
          "evaluation": {"status": "not-evaluated", "report": null, "testSet": null, "summary": null}
        }
        """.utf8)
        let dupResult = ModelMetadataValidator.parse(jsonData: duplicateClasses)
        guard case .invalid(_, let unknownClassMap) = dupResult else {
            return XCTFail("Expected invalid metadata for duplicate class IDs")
        }
        XCTAssertTrue(unknownClassMap)
    }

    func testParsesRepositoryFixtureModelMetadata() throws {
        let thisFile = URL(fileURLWithPath: #filePath)
        let repoRoot = thisFile
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let fixtureMetaURL = repoRoot.appendingPathComponent("web/public/models/fixture/model.json")
        guard FileManager.default.fileExists(atPath: fixtureMetaURL.path) else {
            return XCTFail("Expected fixture metadata at \(fixtureMetaURL.path)")
        }
        let data = try Data(contentsOf: fixtureMetaURL)
        let parsed = ModelMetadataValidator.parse(jsonData: data)
        guard case .valid(let meta) = parsed else {
            return XCTFail("Repository fixture model.json failed strict v1 schema validation: \(parsed)")
        }
        XCTAssertEqual(meta.modelId, "ripecheck-synthetic-fixture")
        XCTAssertEqual(meta.kind, .syntheticFixture)
    }

    /// Verifies exact compatibility with the `coreml.json` sidecar produced by Python `ml/ripecheck_ml/export_coreml.py`.
    func testPythonExportCoreMLSidecarFixtureAndStrictValidation() throws {
        let modelJsonBytes = validMetadataJSON()
        guard case .valid(let meta) = ModelMetadataValidator.parse(jsonData: modelJsonBytes) else {
            return XCTFail("Expected valid model.json")
        }
        let modelJsonSha = ChecksumUtility.sha256Hex(of: modelJsonBytes)

        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("rc-py-sidecar-\(UUID().uuidString)")
        let packageDir = tempDir.appendingPathComponent("RipeCheck.mlpackage")
        try FileManager.default.createDirectory(
            at: packageDir.appendingPathComponent("Data/com.apple.CoreML/weights"),
            withIntermediateDirectories: true
        )
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let manifestBytes = Data("{\"fileFormatVersion\":\"1.0.0\",\"itemInfoEntries\":{}}\n".utf8)
        let weightBytes = Data("weights-float32".utf8)
        try manifestBytes.write(to: packageDir.appendingPathComponent("Manifest.json"))
        try weightBytes.write(to: packageDir.appendingPathComponent("Data/com.apple.CoreML/weights/weight.bin"))

        let digest = try ChecksumUtility.digestForMLPackage(at: packageDir)
        let checkpointSha = String(repeating: "b", count: 64)
        let paritySha = String(repeating: "c", count: 64)

        // Exact unified `ripecheck-coreml-v1` JSON structure produced by `ml/ripecheck_ml/export_coreml.py`
        let pythonSidecarJSON = """
        {
          "schemaVersion": "ripecheck-coreml-v1",
          "modelId": "ripecheck-hass-v1",
          "modelVersion": "1.0.0-rc.1",
          "modelJsonSha256": "\(modelJsonSha)",
          "onnxSha256": "\(meta.file.sha256)",
          "checkpointSha256": "\(checkpointSha)",
          "packageName": "RipeCheck.mlpackage",
          "packageSha256": "\(digest.sha256Hex)",
          "packageBytes": \(digest.byteCount),
          "fileCount": \(digest.fileCount),
          "precision": "float32",
          "inputName": "input",
          "inputShape": [1, 3, 224, 224],
          "outputName": "logits",
          "classes": ["firm", "breaking", "ready", "overripe"],
          "parityReportSha256": "\(paritySha)",
          "releaseReportSha256": null
        }
        """

        let parsed = CoreMLSidecarValidator.parse(
            jsonData: Data(pythonSidecarJSON.utf8),
            matching: meta,
            modelJsonData: modelJsonBytes
        )
        guard case .valid(let sidecar) = parsed else {
            return XCTFail("Expected Python-produced coreml.json fixture to validate cleanly, got \(parsed)")
        }
        XCTAssertEqual(sidecar.schemaVersion, "ripecheck-coreml-v1")
        XCTAssertEqual(sidecar.modelVersion, "1.0.0-rc.1")
        XCTAssertEqual(sidecar.packageName, "RipeCheck.mlpackage")
        XCTAssertEqual(sidecar.packageBytes, digest.byteCount)
        XCTAssertEqual(sidecar.fileCount, digest.fileCount)
        XCTAssertEqual(sidecar.precision, "float32")
        XCTAssertEqual(sidecar.inputShape, [1, 3, 224, 224])
        XCTAssertEqual(sidecar.classes, ["firm", "breaking", "ready", "overripe"])
        XCTAssertEqual(sidecar.checkpointSha256, checkpointSha)
        XCTAssertEqual(sidecar.parityReportSha256, paritySha)
        XCTAssertNil(sidecar.releaseReportSha256)

        if case .failure(let err) = ChecksumUtility.verifyMLPackage(at: packageDir, against: sidecar) {
            XCTFail("Expected RipeCheck.mlpackage verification to pass, got \(err)")
        }

        // Nullable checkpointSha256 = null must succeed
        let nullCheckpointJSON = pythonSidecarJSON.replacingOccurrences(
            of: "\"checkpointSha256\": \"\(checkpointSha)\"",
            with: "\"checkpointSha256\": null"
        )
        guard case .valid(let nullCkptSidecar) = CoreMLSidecarValidator.parse(
            jsonData: Data(nullCheckpointJSON.utf8),
            matching: meta,
            modelJsonData: modelJsonBytes
        ) else {
            return XCTFail("checkpointSha256: null must be accepted")
        }
        XCTAssertNil(nullCkptSidecar.checkpointSha256)

        // Omitting ANY required nullable key (checkpointSha256, parityReportSha256, releaseReportSha256) must be rejected
        for nullableKey in ["checkpointSha256", "parityReportSha256", "releaseReportSha256"] {
            var dict = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(pythonSidecarJSON.utf8)) as? [String: Any])
            dict.removeValue(forKey: nullableKey)
            let missingKeyData = try JSONSerialization.data(withJSONObject: dict)
            if case .valid = CoreMLSidecarValidator.parse(jsonData: missingKeyData, matching: meta, modelJsonData: modelJsonBytes) {
                XCTFail("Missing required nullable key \(nullableKey) must be rejected")
            }
            XCTAssertThrowsError(try JSONDecoder().decode(CoreMLSidecarMetadata.self, from: missingKeyData))
        }

        // Reject unknown keys
        let extraKeyJSON = pythonSidecarJSON.replacingOccurrences(
            of: "\"releaseReportSha256\": null",
            with: "\"releaseReportSha256\": null, \"computeUnits\": \"cpuOnly\""
        )
        if case .valid = CoreMLSidecarValidator.parse(jsonData: Data(extraKeyJSON.utf8), matching: meta, modelJsonData: modelJsonBytes) {
            XCTFail("Unknown keys in coreml.json must be rejected")
        }

        // Reject compiled .mlmodelc (raw RipeCheck.mlpackage only)
        let compiledPkgJSON = pythonSidecarJSON.replacingOccurrences(of: "RipeCheck.mlpackage", with: "RipeCheck.mlmodelc")
        if case .valid = CoreMLSidecarValidator.parse(jsonData: Data(compiledPkgJSON.utf8), matching: meta, modelJsonData: modelJsonBytes) {
            XCTFail(".mlmodelc must be rejected; raw RipeCheck.mlpackage only")
        }

        // Reject non-float32 precision
        let fp16JSON = pythonSidecarJSON.replacingOccurrences(of: "\"float32\"", with: "\"float16\"")
        if case .valid = CoreMLSidecarValidator.parse(jsonData: Data(fp16JSON.utf8), matching: meta, modelJsonData: modelJsonBytes) {
            XCTFail("float16 precision must be rejected")
        }

        // Reject mismatched model.json raw bytes hash
        var tamperedModelJson = modelJsonBytes
        tamperedModelJson.append(contentsOf: " ".utf8)
        if case .valid = CoreMLSidecarValidator.parse(jsonData: Data(pythonSidecarJSON.utf8), matching: meta, modelJsonData: tamperedModelJson) {
            XCTFail("Mismatched modelJsonSha256 over raw model.json bytes must be rejected")
        }
    }

    func testMLPackageDeterministicManifestSHA256RejectsTamperingSymlinksAndHiddenFiles() throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("rc-pkg-\(UUID().uuidString)")
        let packageDir = tempDir.appendingPathComponent("RipeCheck.mlpackage")
        try FileManager.default.createDirectory(at: packageDir.appendingPathComponent("Data/com.apple.CoreML"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let manifestBytes = Data("{\"version\":1}".utf8)
        let weightsBytes = Data([1, 2, 3, 4, 5, 6])
        let manifestURL = packageDir.appendingPathComponent("Manifest.json")
        let weightsURL = packageDir.appendingPathComponent("Data/com.apple.CoreML/weights.bin")
        try manifestBytes.write(to: manifestURL)
        try weightsBytes.write(to: weightsURL)

        let digest = try ChecksumUtility.digestForMLPackage(at: packageDir)
        let expectedLine1 = "\(ChecksumUtility.sha256Hex(of: weightsBytes))  Data/com.apple.CoreML/weights.bin\n"
        let expectedLine2 = "\(ChecksumUtility.sha256Hex(of: manifestBytes))  Manifest.json\n"
        // UTF-8 byte order: 'D' (0x44) < 'M' (0x4D)
        XCTAssertEqual(digest.manifestText, expectedLine1 + expectedLine2)
        XCTAssertEqual(digest.sha256Hex, ChecksumUtility.sha256Hex(of: Data((expectedLine1 + expectedLine2).utf8)))
        XCTAssertEqual(digest.fileCount, 2)
        XCTAssertEqual(digest.byteCount, manifestBytes.count + weightsBytes.count)

        let sidecar = CoreMLSidecarMetadata(
            modelId: "ripecheck-hass-v1",
            modelVersion: "1.0.0-rc.1",
            modelJsonSha256: String(repeating: "a", count: 64),
            onnxSha256: "5ecdf4fdac759239e07caad76325fe6a6373f65a47b759ec4fd52cff97d13b90",
            checkpointSha256: String(repeating: "b", count: 64),
            packageName: "RipeCheck.mlpackage",
            packageSha256: digest.sha256Hex,
            packageBytes: digest.byteCount,
            fileCount: digest.fileCount,
            inputShape: [1, 3, 224, 224],
            classes: ["firm", "breaking", "ready", "overripe"]
        )
        if case .failure(let err) = ChecksumUtility.verifyMLPackage(at: packageDir, against: sidecar) {
            XCTFail("Expected clean mlpackage verification, got \(err)")
        }

        // Hidden dotfile (.DS_Store) inside .mlpackage must be rejected
        let hiddenURL = packageDir.appendingPathComponent(".DS_Store")
        try Data([0, 1]).write(to: hiddenURL)
        XCTAssertThrowsError(try ChecksumUtility.digestForMLPackage(at: packageDir)) { err in
            XCTAssertEqual(err as? PackageChecksumError, .hiddenOrUnexpectedFile(".DS_Store"))
        }
        try FileManager.default.removeItem(at: hiddenURL)

        // AppleDouble (._*) file nested in subdirectory must be rejected
        let appleDoubleURL = packageDir.appendingPathComponent("Data/._weights.bin")
        try Data([0, 1]).write(to: appleDoubleURL)
        XCTAssertThrowsError(try ChecksumUtility.digestForMLPackage(at: packageDir)) { err in
            XCTAssertEqual(err as? PackageChecksumError, .hiddenOrUnexpectedFile("Data/._weights.bin"))
        }
        try FileManager.default.removeItem(at: appleDoubleURL)

        // Symlink inside .mlpackage must be rejected
        let symlinkURL = packageDir.appendingPathComponent("evil-link")
        try FileManager.default.createSymbolicLink(at: symlinkURL, withDestinationURL: manifestURL)
        XCTAssertThrowsError(try ChecksumUtility.digestForMLPackage(at: packageDir)) { err in
            XCTAssertEqual(err as? PackageChecksumError, .symlinkNotAllowed("evil-link"))
        }
        try FileManager.default.removeItem(at: symlinkURL)

        // Mutating a single byte must fail verification
        try Data([1, 2, 3, 4, 5, 7]).write(to: weightsURL)
        if case .success = ChecksumUtility.verifyMLPackage(at: packageDir, against: sidecar) {
            XCTFail("Tampered mlpackage byte must fail manifest SHA-256 verification")
        }
    }
}
