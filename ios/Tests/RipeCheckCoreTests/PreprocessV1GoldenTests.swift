import Foundation
import XCTest
@testable import RipeCheckCore

final class PreprocessV1GoldenTests: XCTestCase {
    private struct GoldenFile: Decodable {
        let preprocessing: String
        let tolerance: Double
        let cases: [GoldenCase]
    }

    private struct GoldenCase: Decodable {
        let name: String
        let image: GoldenImage
        let crop: CropRect
        let spec: PreprocessSpec
        let expected: GoldenExpected
    }

    private struct GoldenImage: Decodable {
        let pattern: String
        let width: Int
        let height: Int
    }

    private struct GoldenSample: Decodable {
        let index: Int
        let value: Double
    }

    private struct GoldenExpected: Decodable {
        let length: Int
        let sum_per_channel: [Double]
        let samples: [GoldenSample]
    }

    /// Resolves `<repo-root>/contracts/golden/preprocess-v1.json` directly from the repository.
    private func goldenVectorURL() -> URL {
        if let envRoot = ProcessInfo.processInfo.environment["RIPECHECK_REPO_ROOT"] {
            return URL(fileURLWithPath: envRoot)
                .appendingPathComponent("contracts/golden/preprocess-v1.json")
        }
        // #filePath = <repo>/ios/Tests/RipeCheckCoreTests/PreprocessV1GoldenTests.swift
        let thisFile = URL(fileURLWithPath: #filePath)
        let repoRoot = thisFile
            .deletingLastPathComponent() // RipeCheckCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // repo root
        return repoRoot.appendingPathComponent("contracts/golden/preprocess-v1.json")
    }

    func testMatchesSharedGoldenVectorsWithin1eMinus5() throws {
        let url = goldenVectorURL()
        XCTAssertTrue(
            FileManager.default.fileExists(atPath: url.path),
            "Expected shared golden vectors at \(url.path)"
        )

        let data = try Data(contentsOf: url)
        let golden = try JSONDecoder().decode(GoldenFile.self, from: data)

        XCTAssertEqual(golden.preprocessing, PreprocessV1.identifier)
        XCTAssertEqual(golden.cases.count, 6, "Expected all 6 canonical golden cases including imagenet-normalisation-160")
        XCTAssertTrue(golden.cases.contains { $0.name == "imagenet-normalisation-160" })

        let strictTolerance: Double = 1e-5
        var maxSampleDiff: Double = 0.0

        for testCase in golden.cases {
            XCTAssertEqual(testCase.image.pattern, "golden", "Unexpected pattern in \(testCase.name)")
            let image = PreprocessV1.goldenPattern(width: testCase.image.width, height: testCase.image.height)
            let out = try PreprocessV1.preprocess(image, crop: testCase.crop, spec: testCase.spec)

            XCTAssertEqual(out.count, testCase.expected.length, "Length mismatch for \(testCase.name)")
            let plane = testCase.spec.width * testCase.spec.height

            for (ch, expectedSum) in testCase.expected.sum_per_channel.enumerated() {
                var sum = 0.0
                for i in 0..<plane {
                    sum += Double(out[ch * plane + i])
                }
                let meanDiff = abs(sum - expectedSum) / Double(plane)
                XCTAssertLessThan(
                    meanDiff,
                    strictTolerance,
                    "\(testCase.name) channel \(ch) mean diff \(meanDiff) >= \(strictTolerance) (sum=\(sum), expected=\(expectedSum))"
                )
                XCTAssertLessThan(
                    abs(sum - expectedSum),
                    golden.tolerance * Double(plane),
                    "\(testCase.name) channel \(ch) sum exceeded contract tolerance"
                )
            }

            for sample in testCase.expected.samples {
                let actual = Double(out[sample.index])
                let diff = abs(actual - sample.value)
                maxSampleDiff = max(maxSampleDiff, diff)
                XCTAssertLessThan(
                    diff,
                    strictTolerance,
                    "\(testCase.name)[\(sample.index)] actual=\(actual) expected=\(sample.value) diff=\(diff)"
                )
            }
        }

        XCTAssertLessThan(maxSampleDiff, strictTolerance)
    }

    func testProducesNCHWFloat32NormalisedValues() throws {
        let img = solidImage(width: 300, height: 300, r: 255, g: 128, b: 0)
        let spec = PreprocessSpec(width: 224, height: 224, mean: [0.5, 0.5, 0.5], std: [0.25, 0.25, 0.25])
        let out = try PreprocessV1.preprocess(img, crop: CropRect(x: 0, y: 0, width: 300, height: 300), spec: spec)

        XCTAssertEqual(out.count, 3 * 224 * 224)
        XCTAssertEqual(out[0], 2.0, accuracy: 1e-6)
        XCTAssertEqual(out[224 * 224], Float((128.0 / 255.0 - 0.5) / 0.25), accuracy: 1e-6)
        XCTAssertEqual(out[2 * 224 * 224], -2.0, accuracy: 1e-6)
    }

    func testOnlyReadsPixelsInsideCrop() throws {
        var imgData = [UInt8](repeating: 0, count: 400 * 400 * 4)
        for y in 0..<400 {
            for x in 0..<400 {
                let i = (y * 400 + x) * 4
                let outside = x < 100 || y < 100 || x >= 300 || y >= 300
                imgData[i] = outside ? 255 : 0
                imgData[i + 1] = outside ? 0 : 255
                imgData[i + 2] = 0
                imgData[i + 3] = 255
            }
        }
        let img = RGBAImage(width: 400, height: 400, data: imgData)
        let spec = PreprocessSpec(width: 224, height: 224, mean: [0.5, 0.5, 0.5], std: [0.25, 0.25, 0.25])
        let out = try PreprocessV1.preprocess(img, crop: CropRect(x: 100, y: 100, width: 200, height: 200), spec: spec)
        let maxRed = out[0..<(224 * 224)].max() ?? 999
        XCTAssertEqual(maxRed, -2.0, accuracy: 1e-6)
    }

    func testRejectsOutOfBoundsAndZeroCrops() {
        let img = PreprocessV1.goldenPattern(width: 50, height: 50)
        let spec = PreprocessSpec(width: 224, height: 224, mean: [0.5, 0.5, 0.5], std: [0.25, 0.25, 0.25])
        XCTAssertThrowsError(try PreprocessV1.preprocess(img, crop: CropRect(x: 10, y: 10, width: 50, height: 50), spec: spec))
        XCTAssertThrowsError(try PreprocessV1.preprocess(img, crop: CropRect(x: 0, y: 0, width: 0, height: 0), spec: spec))
        XCTAssertThrowsError(try PreprocessV1.preprocess(img, crop: CropRect(x: -1, y: 0, width: 20, height: 20), spec: spec))
    }

    func testBoxPrefilterAveragesKxKBlocks() throws {
        let c = try PreprocessV1.cropRGB(PreprocessV1.goldenPattern(width: 8, height: 8), crop: CropRect(x: 0, y: 0, width: 8, height: 8))
        let d = PreprocessV1.boxDownsample(c, outWidth: 4, outHeight: 4)
        XCTAssertEqual(d.width, 4)
        XCTAssertEqual(d.height, 4)
        // red(x,y) = (7x + 3y) % 256; block (0,0) -> (0 + 7 + 3 + 10) / 4 = 5.0
        XCTAssertEqual(d.planes[0], 5.0, accuracy: 1e-12)
    }

    func testExtractCropPlusPreprocessIsBitIdenticalToInPlace() throws {
        let img = PreprocessV1.goldenPattern(width: 97, height: 61)
        let spec = PreprocessSpec(width: 224, height: 224, mean: [0.5, 0.5, 0.5], std: [0.25, 0.25, 0.25])
        let crops = [
            CropRect(x: 0, y: 0, width: 61, height: 61),
            CropRect(x: 13, y: 5, width: 48, height: 48),
            CropRect(x: 36, y: 0, width: 61, height: 61),
            CropRect(x: 3, y: 7, width: 33, height: 20),
        ]
        for crop in crops {
            let copy = try PreprocessV1.extractCrop(img, crop: crop)
            let inPlace = try PreprocessV1.preprocess(img, crop: crop, spec: spec)
            let handedOff = try PreprocessV1.preprocess(
                copy,
                crop: CropRect(x: 0, y: 0, width: crop.width, height: crop.height),
                spec: spec
            )
            XCTAssertEqual(handedOff, inPlace, "Bit-identical mismatch for \(crop)")
        }
    }

    func testPhotoQualityChecksBrightnessBlurResolutionAndFraming() throws {
        // Too dark
        let dark = solidImage(width: 240, height: 240, r: 20, g: 20, b: 20)
        let full240 = CropRect(x: 0, y: 0, width: 240, height: 240)
        XCTAssertEqual(PhotoQuality.assess(dark, crop: full240).issue, .tooDark)

        // Too bright
        let bright = solidImage(width: 240, height: 240, r: 254, g: 254, b: 254)
        XCTAssertEqual(PhotoQuality.assess(bright, crop: full240).issue, .tooBright)

        // Low detail (flat mid-grey)
        let flat = solidImage(width: 240, height: 240, r: 128, g: 128, b: 128)
        XCTAssertEqual(PhotoQuality.assess(flat, crop: full240).issue, .lowDetail)

        // Low resolution crop
        let tiny = PreprocessV1.goldenPattern(width: 80, height: 80)
        XCTAssertEqual(PhotoQuality.assess(tiny, crop: CropRect(x: 0, y: 0, width: 80, height: 80)).issue, .lowResolution)

        // Blurry: smooth low-frequency gradient has high contrast (> 6) but near-zero Laplacian variance (< 12)
        var gradient = [UInt8](repeating: 0, count: 240 * 240 * 4)
        for y in 0..<240 {
            let val = UInt8(60 + (y * 120) / 239)
            for x in 0..<240 {
                let i = (y * 240 + x) * 4
                gradient[i] = val
                gradient[i + 1] = val
                gradient[i + 2] = val
                gradient[i + 3] = 255
            }
        }
        let gradImg = RGBAImage(width: 240, height: 240, data: gradient)
        let gradResult = PhotoQuality.assess(gradImg, crop: full240)
        XCTAssertEqual(gradResult.issue, .blurry)

        // Off-centre: flat neutral interior, sharp textured object only in top-left corner strip
        var edgeData = [UInt8](repeating: 0, count: 240 * 240 * 4)
        for y in 0..<240 {
            for x in 0..<240 {
                let i = (y * 240 + x) * 4
                let inCorner = x < 42 && y < 240
                let v: UInt8 = inCorner ? (((x / 3 + y / 3) % 2 == 0) ? 40 : 210) : 140
                edgeData[i] = v
                edgeData[i + 1] = v
                edgeData[i + 2] = v
                edgeData[i + 3] = 255
            }
        }
        let edgeImg = RGBAImage(width: 240, height: 240, data: edgeData)
        XCTAssertEqual(PhotoQuality.assess(edgeImg, crop: full240).issue, .offCentre)

        // Procedural samples: well-framed firm & ripe pass cleanly; dim-off-centre fails quality check
        for id in [ProceduralSampleId.firm, .breaking, .ripe, .overripe] {
            let img = ProceduralSamples.render(ProceduralSamples.spec(for: id), width: 300, height: 400)
            let crop = try CropGeometry.defaultCrop(source: PixelSize(width: 300, height: 400))
            let quality = PhotoQuality.assess(img, crop: crop)
            XCTAssertNil(quality.issue, "Expected clean quality for procedural sample '\(id.rawValue)', got \(String(describing: quality.issue)) (\(quality.metrics))")
        }
        let dimImg = ProceduralSamples.render(ProceduralSamples.spec(for: .dimOffCentre), width: 300, height: 400)
        let dimCrop = try CropGeometry.defaultCrop(source: PixelSize(width: 300, height: 400))
        XCTAssertEqual(PhotoQuality.assess(dimImg, crop: dimCrop).issue, .tooDark)
    }

    func testCoverReticleMapsToSourcePixels() throws {
        let crop = try CropGeometry.coverReticleToSource(
            container: ViewportSize(width: 390, height: 844),
            frame: PixelSize(width: 1080, height: 1920),
            fraction: 0.72
        )
        XCTAssertTrue(crop.isSquare)
        XCTAssertGreaterThanOrEqual(crop.x, 0)
        XCTAssertGreaterThanOrEqual(crop.y, 0)
        XCTAssertLessThanOrEqual(crop.x + crop.width, 1080)
        XCTAssertLessThanOrEqual(crop.y + crop.height, 1920)
    }

    private func solidImage(width: Int, height: Int, r: UInt8, g: UInt8, b: UInt8) -> RGBAImage {
        var data = [UInt8](repeating: 0, count: width * height * 4)
        for i in 0..<(width * height) {
            data[i * 4] = r
            data[i * 4 + 1] = g
            data[i * 4 + 2] = b
            data[i * 4 + 3] = 255
        }
        return RGBAImage(width: width, height: height, data: data)
    }
}
