import Foundation
import XCTest
@testable import RipeCheckCore

final class PhotoReportTests: XCTestCase {
    /// Expected values come from `web/src/inference/colorStats.ts` run on the shared golden pattern.
    func testColorReadoutMatchesTheWebImplementation() throws {
        let dense = try XCTUnwrap(ColorReadout.measure(
            PreprocessV1.goldenPattern(width: 300, height: 400),
            crop: CropRect(x: 30, y: 60, width: 240, height: 240)
        ))
        XCTAssertEqual(dense.pixelCount, 57_600)
        XCTAssertEqual(dense.meanRed, 127.24888888888889, accuracy: 1e-9)
        XCTAssertEqual(dense.meanGreen, 125.36555555555556, accuracy: 1e-9)
        XCTAssertEqual(dense.meanBlue, 127.48666666666666, accuracy: 1e-9)
        XCTAssertEqual(dense.hue, 293.27396542692486, accuracy: 1e-6)
        XCTAssertEqual(dense.saturation, 0.01663790548902717, accuracy: 1e-9)
        XCTAssertEqual(dense.brightness, 0.49994771241830066, accuracy: 1e-9)

        // Large enough that both implementations skip pixels.
        let sampled = try XCTUnwrap(ColorReadout.measure(
            PreprocessV1.goldenPattern(width: 640, height: 480),
            crop: CropRect(x: 7, y: 11, width: 460, height: 460)
        ))
        XCTAssertEqual(sampled.pixelCount, 52_900)
        XCTAssertEqual(sampled.hue, 207.3989071038252, accuracy: 1e-6)
        XCTAssertEqual(sampled.brightness, 0.5049723117980652, accuracy: 1e-9)
    }

    func testColorReadoutHandlesHueWrapGreyAndBadCrops() throws {
        let full = CropRect(x: 0, y: 0, width: 16, height: 16)
        let pink = try XCTUnwrap(ColorReadout.measure(solid(200, 40, 90), crop: full))
        XCTAssertEqual(pink.hue, 341.25, accuracy: 1e-9)
        let green = try XCTUnwrap(ColorReadout.measure(solid(47, 93, 52), crop: full))
        XCTAssertEqual(green.summary, "Mean hue 127°, brightness 36%. A measurement, not a verdict.")
        let black = try XCTUnwrap(ColorReadout.measure(solid(0, 0, 0), crop: full))
        XCTAssertEqual(black.hue, 0)
        XCTAssertEqual(black.saturation, 0)

        XCTAssertNil(ColorReadout.measure(solid(1, 2, 3), crop: CropRect(x: 0, y: 0, width: 0, height: 0)))
        XCTAssertNil(ColorReadout.measure(solid(1, 2, 3), crop: CropRect(x: 8, y: 0, width: 16, height: 16)))
    }

    func testPhotoCheckLeadsWithTheResultAndListsChecksOnlyWhenTheyAllPassed() throws {
        let size = PixelSize(width: 300, height: 400)
        let crop = try CropGeometry.defaultCrop(source: size)
        let ripe = ProceduralSamples.render(ProceduralSamples.spec(for: .ripe), width: 300, height: 400)
        let clear = PhotoCheckSummary.make(from: PhotoQuality.assess(ripe, crop: crop))
        XCTAssertEqual(clear.headline, "Clear photo")
        XCTAssertTrue(clear.passed)
        XCTAssertEqual(clear.passedChecks.count, 3)

        let dim = ProceduralSamples.render(ProceduralSamples.spec(for: .dimOffCentre), width: 300, height: 400)
        let dark = PhotoCheckSummary.make(from: PhotoQuality.assess(dim, crop: crop))
        XCTAssertEqual(dark.headline, "Too dark")
        XCTAssertEqual(dark.advice, QualityIssue.tooDark.longGuidance)
        XCTAssertFalse(dark.passed)
        XCTAssertTrue(dark.passedChecks.isEmpty)
    }

    func testRefusalNamesNoStageAndPromisesNothing() {
        let plain = PlainResult.make(from: .unavailable(reason: .noModel, detail: "none"))
        XCTAssertEqual(plain.headline, "RipeCheck doesn't rate ripeness")
        XCTAssertEqual(plain.tone, .none)
        XCTAssertNil(plain.provenanceBadge)
        XCTAssertFalse(plain.headline.contains("yet"))
    }

    private func solid(_ r: UInt8, _ g: UInt8, _ b: UInt8) -> RGBAImage {
        RGBAImage(width: 16, height: 16, data: (0..<256).flatMap { _ in [r, g, b, 255] })
    }
}
