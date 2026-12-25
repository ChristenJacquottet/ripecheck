import Foundation
import ImageIO
import RipeCheckCore
import UIKit
import XCTest
@testable import RipeCheck

final class RipeCheckAppTests: XCTestCase {
    @MainActor
    func testPublicTargetExcludesFieldCollectorAndRefusesToGuessWithoutModel() async throws {
        #if FIELD_COLLECTOR
        XCTFail("Public RipeCheck target must NEVER define FIELD_COLLECTOR")
        #endif

        let vm = AppViewModel()
        XCTAssertEqual(vm.appMode, .local)

        await vm.runProceduralSample(ProceduralSamples.spec(for: .ripe))
        let analysis = try XCTUnwrap(vm.activeAnalysis)
        guard case .unavailable(let reason, _) = analysis.outcome else {
            return XCTFail("Standard mode without released model must resolve to .unavailable, got \(analysis.outcome)")
        }
        XCTAssertEqual(reason, .noModel)
        XCTAssertEqual(PlainResult.make(from: analysis.outcome).headline, "No ripeness model yet")
    }

    func testBundledFrauncesDisplayFontIsRegistered() {
        let familyNames = UIFont.fontNames(forFamilyName: "Fraunces")
        XCTAssertFalse(familyNames.isEmpty, "Bundled OFL Fraunces TTF must be registered in UIAppFonts")
        XCTAssertNotNil(UIFont(name: "Fraunces-SemiBold", size: 24), "Fraunces-SemiBold named instance must load")
    }

    @MainActor
    func testSimulationModeBadgesEveryResultSimulated() async throws {
        let vm = AppViewModel()
        vm.appMode = .simulation

        await vm.runProceduralSample(ProceduralSamples.spec(for: .firm))
        let analysis = try XCTUnwrap(vm.activeAnalysis)
        guard case .scored(let scored) = analysis.outcome else {
            return XCTFail("Expected scored outcome in simulation mode, got \(analysis.outcome)")
        }
        XCTAssertEqual(scored.provenanceBadge, "Simulated")
        XCTAssertEqual(scored.label, OutcomeLabels.simulation)
    }

    func testImagePixelExtractorRoundTripAndMetadataStrippedJPEG() throws {
        let pattern = PreprocessV1.goldenPattern(width: 128, height: 128)
        let uiImage = try XCTUnwrap(ImagePixelExtractor.makeUIImage(from: pattern))
        let extracted = try XCTUnwrap(ImagePixelExtractor.extractRGBA(from: uiImage))

        XCTAssertEqual(extracted.width, 128)
        XCTAssertEqual(extracted.height, 128)
        XCTAssertEqual(extracted.data, pattern.data)

        let encoded = try XCTUnwrap(ImagePixelExtractor.encodeUprightGPSStrippedJPEG(from: uiImage, quality: 0.95))
        XCTAssertEqual(encoded.size, PixelSize(width: 128, height: 128))
        XCTAssertGreaterThan(encoded.data.count, 100)

        // Confirm GPS dictionary and EXIF maker notes are absent from encoded JPEG
        let source = try XCTUnwrap(CGImageSourceCreateWithData(encoded.data as CFData, nil))
        let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        XCTAssertNil(props[kCGImagePropertyGPSDictionary], "Encoded JPEG must not contain GPS metadata")
        XCTAssertNil(props[kCGImagePropertyExifDictionary], "Encoded JPEG must not contain EXIF camera metadata")
    }

    func testAllSixGoldenVectorsPassInsideIOSSimulatorRuntime() throws {
        let thisFile = URL(fileURLWithPath: #filePath)
        let repoRoot = thisFile
            .deletingLastPathComponent() // RipeCheckAppTests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // repo root
        let url = repoRoot.appendingPathComponent("contracts/golden/preprocess-v1.json")
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path), "Missing golden vectors at \(url.path)")

        struct GoldenFile: Decodable {
            struct Case: Decodable {
                struct Img: Decodable { let width: Int; let height: Int }
                struct Sample: Decodable { let index: Int; let value: Double }
                struct Expected: Decodable {
                    let length: Int
                    let sum_per_channel: [Double]
                    let samples: [Sample]
                }
                let name: String
                let image: Img
                let crop: CropRect
                let spec: PreprocessSpec
                let expected: Expected
            }
            let cases: [Case]
        }

        let golden = try JSONDecoder().decode(GoldenFile.self, from: Data(contentsOf: url))
        XCTAssertEqual(golden.cases.count, 6)
        for c in golden.cases {
            let img = PreprocessV1.goldenPattern(width: c.image.width, height: c.image.height)
            let tensor = try PreprocessV1.preprocess(img, crop: c.crop, spec: c.spec)
            XCTAssertEqual(tensor.count, c.expected.length)
            let plane = c.spec.width * c.spec.height
            for (ch, expectedSum) in c.expected.sum_per_channel.enumerated() {
                var sum = 0.0
                for i in 0..<plane { sum += Double(tensor[ch * plane + i]) }
                XCTAssertLessThan(abs(sum - expectedSum), 1e-4 * Double(plane), "\(c.name) ch \(ch)")
            }
            for s in c.expected.samples {
                XCTAssertLessThan(abs(Double(tensor[s.index]) - s.value), 1e-5, "\(c.name)[\(s.index)]")
            }
        }
    }
}
