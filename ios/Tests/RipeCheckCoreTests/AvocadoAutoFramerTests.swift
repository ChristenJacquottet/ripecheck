import Foundation
import XCTest
@testable import RipeCheckCore

final class AvocadoAutoFramerTests: XCTestCase {
    private func renderSyntheticAvocadoScene(
        width: Int = 360,
        height: Int = 480,
        centerXFraction: Double,
        centerYFraction: Double,
        radiusXFraction: Double = 0.20,
        radiusYFraction: Double = 0.22
    ) -> RGBAImage {
        var data = [UInt8](repeating: 0, count: width * height * 4)
        let cx = Double(width) * centerXFraction
        let cy = Double(height) * centerYFraction
        let rx = Double(width) * radiusXFraction
        let ry = Double(height) * radiusYFraction

        for y in 0..<height {
            for x in 0..<width {
                let i = (y * width + x) * 4
                let nx = (Double(x) - cx) / rx
                let ny = (Double(y) - cy) / ry
                // Slightly pear-shaped avocado silhouette on clean light studio backdrop
                let pearAdjust = ny < 0 ? (1.0 + 0.22 * (-ny)) : 1.0
                let dist = sqrt((nx * pearAdjust) * (nx * pearAdjust) + ny * ny)
                if dist <= 1.0 {
                    let shade = max(0.30, 1.0 - 0.55 * dist)
                    let pebble = ((x * 13 + y * 7) % 19) - 9
                    let r = min(max(Int(46.0 * shade) + pebble, 12), 255)
                    let g = min(max(Int(92.0 * shade) + pebble, 18), 255)
                    let b = min(max(Int(34.0 * shade) + pebble / 2, 10), 255)
                    data[i] = UInt8(r)
                    data[i + 1] = UInt8(g)
                    data[i + 2] = UInt8(b)
                    data[i + 3] = 255
                } else {
                    // Clean warm-white background (`#F4F2EA`)
                    data[i] = 244
                    data[i + 1] = 242
                    data[i + 2] = 234
                    data[i + 3] = 255
                }
            }
        }
        return RGBAImage(width: width, height: height, data: data)
    }

    func testVisionBottomLeftConvertsToTopLeftNormalizedSpace() {
        // Vision bottom-left box at x=0.1, y=0.6, w=0.3, h=0.25 sits near the TOP of the image:
        // top-left y = 1.0 - (0.6 + 0.25) = 0.15
        let rect = NormalizedRect.fromVisionBottomLeft(x: 0.10, y: 0.60, width: 0.30, height: 0.25)
        XCTAssertEqual(rect.x, 0.10, accuracy: 1e-12)
        XCTAssertEqual(rect.y, 0.15, accuracy: 1e-12)
        XCTAssertEqual(rect.width, 0.30, accuracy: 1e-12)
        XCTAssertEqual(rect.height, 0.25, accuracy: 1e-12)
    }

    func testSelectBestCandidateFiltersSpecklesBackgroundAndSliversAndPrefersCentralSubject() {
        let frame = PixelSize(width: 1080, height: 1920)
        let speckle = NormalizedRect(x: 0.48, y: 0.48, width: 0.05, height: 0.05)
        let fullBackground = NormalizedRect(x: 0.0, y: 0.0, width: 0.98, height: 0.96)
        let thinShelfSliver = NormalizedRect(x: 0.05, y: 0.45, width: 0.90, height: 0.10)
        let cornerFruit = NormalizedRect(x: 0.02, y: 0.02, width: 0.26, height: 0.22)
        let centralFruit = NormalizedRect(x: 0.32, y: 0.35, width: 0.36, height: 0.28)

        let selected = AvocadoAutoFramingGeometry.selectBestCandidate(
            [speckle, fullBackground, thinShelfSliver, cornerFruit, centralFruit],
            frameSize: frame
        )
        XCTAssertEqual(selected, centralFruit)

        let noneValid = AvocadoAutoFramingGeometry.selectBestCandidate(
            [speckle, fullBackground, thinShelfSliver],
            frameSize: frame
        )
        XCTAssertNil(noneValid)
    }

    func testSquareCropPadsAndClampsInsideFrameBounds() throws {
        let frame = PixelSize(width: 1000, height: 800)
        // Subject near bottom-right corner
        let cornerBox = NormalizedRect(x: 0.72, y: 0.70, width: 0.24, height: 0.26)
        let crop = try AvocadoAutoFramingGeometry.squareCrop(for: cornerBox, frameSize: frame)

        XCTAssertTrue(crop.isSquare)
        XCTAssertGreaterThanOrEqual(crop.x, 0)
        XCTAssertGreaterThanOrEqual(crop.y, 0)
        XCTAssertLessThanOrEqual(crop.x + crop.width, frame.width)
        XCTAssertLessThanOrEqual(crop.y + crop.height, frame.height)
        XCTAssertGreaterThanOrEqual(crop.width, Int(800.0 * AutoFramingConfig.default.minCropFraction))
    }

    func testBoundingBoxesFromMaskBufferExtractsTightPerInstanceBoxes() {
        let w = 10
        let h = 10
        var buf = [UInt8](repeating: 0, count: w * h)
        // Instance 1 occupies x=1...3, y=2...5 (top-left origin)
        for y in 2...5 {
            for x in 1...3 {
                buf[y * w + x] = 1
            }
        }
        // Instance 2 occupies x=6...8, y=7...8
        for y in 7...8 {
            for x in 6...8 {
                buf[y * w + x] = 2
            }
        }

        let rects = buf.withUnsafeBufferPointer { ptr in
            AvocadoAutoFramingGeometry.boundingBoxesFromMaskBuffer(
                data: ptr.baseAddress!,
                width: w,
                height: h,
                bytesPerRow: w,
                instances: IndexSet([1, 2])
            )
        }

        XCTAssertEqual(rects.count, 2)
        XCTAssertEqual(rects[0].x, 0.1, accuracy: 1e-9)
        XCTAssertEqual(rects[0].y, 0.2, accuracy: 1e-9)
        XCTAssertEqual(rects[0].width, 0.3, accuracy: 1e-9)
        XCTAssertEqual(rects[0].height, 0.4, accuracy: 1e-9)

        XCTAssertEqual(rects[1].x, 0.6, accuracy: 1e-9)
        XCTAssertEqual(rects[1].y, 0.7, accuracy: 1e-9)
        XCTAssertEqual(rects[1].width, 0.3, accuracy: 1e-9)
        XCTAssertEqual(rects[1].height, 0.2, accuracy: 1e-9)
    }

    func testTrackerSmoothsLocksSupportsManualOverrideAndResumesAuto() {
        let frame = PixelSize(width: 1080, height: 1920)
        let viewport = ViewportSize(width: 390, height: 844)
        var tracker = AutoFramingTracker()

        let detectionA = AutoFramingDetection(
            boundingBox: NormalizedRect(x: 0.18, y: 0.22, width: 0.34, height: 0.24),
            confidence: 0.92,
            source: .attentionSaliency
        )

        // Frame 1: first hit initializes smoothing, not yet locked (lockThresholdFrames = 2)
        let (crop1, state1) = tracker.update(detection: detectionA, frameSize: frame, viewportSize: viewport)
        XCTAssertEqual(state1.mode, .auto)
        XCTAssertFalse(state1.isTrackingSubject)
        XCTAssertNotNil(state1.viewportRect)
        XCTAssertTrue(crop1.isSquare)

        // Frame 2: second consecutive hit locks onto foreground subject
        let (crop2, state2) = tracker.update(detection: detectionA, frameSize: frame, viewportSize: viewport)
        XCTAssertTrue(state2.isTrackingSubject)
        XCTAssertEqual(state2.source, .attentionSaliency)
        XCTAssertEqual(crop2, crop1, "Identical detection inside deadband should not jitter")

        // Frame 3: subject shifts smoothly toward right/bottom — EMA moves gradually, not jumping 100%
        let detectionB = AutoFramingDetection(
            boundingBox: NormalizedRect(x: 0.50, y: 0.50, width: 0.34, height: 0.24),
            confidence: 0.95,
            source: .attentionSaliency
        )
        let (crop3, state3) = tracker.update(detection: detectionB, frameSize: frame, viewportSize: viewport)
        XCTAssertTrue(state3.isTrackingSubject)
        XCTAssertGreaterThan(crop3.x, crop2.x)
        XCTAssertGreaterThan(crop3.y, crop2.y)

        // Manual override pins reticle to explicit user tap centre and ignores Vision detections
        tracker.setManualOverride(center: NormalizedPoint(x: 0.5, y: 0.5))
        let (manualCrop, manualState) = tracker.update(detection: detectionB, frameSize: frame, viewportSize: viewport)
        XCTAssertEqual(manualState.mode, .manual)
        XCTAssertEqual(manualState.source, .manualOverride)
        XCTAssertFalse(manualState.isTrackingSubject)
        let centeredReference = try? CropGeometry.coverReticleToSource(
            container: viewport,
            frame: frame,
            fraction: AutoFramingConfig.default.defaultReticleFraction
        )
        XCTAssertEqual(manualCrop, centeredReference)

        // Resume auto-framing and test smooth release after consecutive misses
        tracker.resumeAutoFraming()
        _ = tracker.update(detection: detectionB, frameSize: frame, viewportSize: viewport)
        _ = tracker.update(detection: detectionB, frameSize: frame, viewportSize: viewport)
        XCTAssertTrue(tracker.isTrackingSubject)

        for _ in 0..<AutoFramingConfig.default.missedFrameResetLimit {
            _ = tracker.update(detection: nil, frameSize: frame, viewportSize: viewport)
        }
        XCTAssertFalse(tracker.isTrackingSubject)
        XCTAssertEqual(tracker.lastSource, .fallbackCenter)
    }

    func testCoverViewportMappingRoundTripsCenteredReticle() throws {
        let viewport = ViewportSize(width: 390, height: 844)
        let frame = PixelSize(width: 1080, height: 1920)
        let fraction = 0.62

        let centered = try CropGeometry.coverReticleToSource(container: viewport, frame: frame, fraction: fraction)
        let viaPoint = try CropGeometry.coverPointReticleToSource(
            container: viewport,
            frame: frame,
            center: .center,
            fraction: fraction
        )
        XCTAssertEqual(centered, viaPoint)

        let vpRect = try CropGeometry.coverSourceCropToViewport(crop: centered, frame: frame, container: viewport)
        let expectedSide = min(viewport.width, viewport.height) * fraction
        XCTAssertEqual(vpRect.width, expectedSide, accuracy: 1.5)
        XCTAssertEqual(vpRect.height, expectedSide, accuracy: 1.5)
        XCTAssertEqual(vpRect.x + vpRect.width * 0.5, viewport.width * 0.5, accuracy: 1.5)
        XCTAssertEqual(vpRect.y + vpRect.height * 0.5, viewport.height * 0.5, accuracy: 1.5)
    }

    func testVisionAttentionSaliencyFramesOffCentreAvocadoCorrectly() throws {
        // Place a high-contrast synthetic avocado deliberately in the UPPER-LEFT quadrant
        let upperLeftScene = renderSyntheticAvocadoScene(
            width: 360,
            height: 480,
            centerXFraction: 0.30,
            centerYFraction: 0.30
        )
        var saliencyOnly = AutoFramingConfig.default
        saliencyOnly.preferForegroundInstanceMask = false

        let (upperCrop, upperDetection) = VisionAvocadoAutoFramer.autoCrop(
            for: upperLeftScene,
            config: saliencyOnly
        )
        let detUL = try XCTUnwrap(upperDetection, "Attention saliency should detect high-contrast synthetic avocado")
        XCTAssertEqual(detUL.source, .attentionSaliency)
        XCTAssertLessThan(detUL.boundingBox.center.x, 0.50, "Upper-left subject center X should be < 0.5")
        XCTAssertLessThan(detUL.boundingBox.center.y, 0.50, "Upper-left subject center Y should be < 0.5")
        XCTAssertTrue(upperCrop.isSquare)

        // Confirm PreprocessV1 runs cleanly on the Vision auto-cropped rectangle
        let tensor = try PreprocessV1.preprocess(upperLeftScene, crop: upperCrop, spec: .standard224)
        XCTAssertEqual(tensor.count, 3 * 224 * 224)
        XCTAssertTrue(tensor.allSatisfy(\.isFinite))

        // Place the synthetic avocado in the LOWER-RIGHT quadrant to verify Y-axis orientation
        let lowerRightScene = renderSyntheticAvocadoScene(
            width: 360,
            height: 480,
            centerXFraction: 0.70,
            centerYFraction: 0.72
        )
        let (_, lowerDetection) = VisionAvocadoAutoFramer.autoCrop(
            for: lowerRightScene,
            config: saliencyOnly
        )
        let detLR = try XCTUnwrap(lowerDetection, "Attention saliency should detect lower-right synthetic avocado")
        XCTAssertGreaterThan(detLR.boundingBox.center.x, 0.50, "Lower-right subject center X should be > 0.5")
        XCTAssertGreaterThan(detLR.boundingBox.center.y, 0.50, "Lower-right subject center Y should be > 0.5")
    }

    func testVisionDefaultPipelineDetectsProceduralAvocadoWithCorrectOrientation() throws {
        // Exercises the full default pipeline (VNGenerateForegroundInstanceMaskRequest on macOS 14+/iOS 17+,
        // with automatic fallback to VNGenerateAttentionBasedSaliencyImageRequest).
        let upperScene = renderSyntheticAvocadoScene(
            width: 360,
            height: 480,
            centerXFraction: 0.32,
            centerYFraction: 0.28
        )
        let (upperCrop, upperDet) = VisionAvocadoAutoFramer.autoCrop(for: upperScene)
        let detU = try XCTUnwrap(upperDet, "Default Vision pipeline should frame the upper synthetic avocado")
        XCTAssertTrue(
            detU.source == .foregroundInstanceMask || detU.source == .attentionSaliency,
            "Unexpected source: \(detU.source)"
        )
        XCTAssertLessThan(detU.boundingBox.center.y, 0.50, "Upper avocado should map to top half (y < 0.5), got \(detU.boundingBox)")
        XCTAssertLessThan(detU.boundingBox.center.x, 0.50, "Left avocado should map to left half (x < 0.5), got \(detU.boundingBox)")
        XCTAssertTrue(upperCrop.isSquare)

        let lowerScene = renderSyntheticAvocadoScene(
            width: 360,
            height: 480,
            centerXFraction: 0.68,
            centerYFraction: 0.72
        )
        let (_, lowerDet) = VisionAvocadoAutoFramer.autoCrop(for: lowerScene)
        let detL = try XCTUnwrap(lowerDet, "Default Vision pipeline should frame the lower synthetic avocado")
        XCTAssertGreaterThan(detL.boundingBox.center.y, 0.50, "Lower avocado should map to bottom half (y > 0.5), got \(detL.boundingBox)")
        XCTAssertGreaterThan(detL.boundingBox.center.x, 0.50, "Right avocado should map to right half (x > 0.5), got \(detL.boundingBox)")
    }

    func testVisionAutoCropFallsBackCleanlyOnBlankFrame() {
        let blank = RGBAImage(width: 320, height: 320, data: [UInt8](repeating: 140, count: 320 * 320 * 4))
        let (crop, detection) = VisionAvocadoAutoFramer.autoCrop(for: blank, fallbackFraction: 0.8)
        XCTAssertNil(detection, "Uniform flat frame should not produce a false foreground subject")
        XCTAssertEqual(crop, try? CropGeometry.defaultCrop(source: PixelSize(width: 320, height: 320), fraction: 0.8))
    }
}
