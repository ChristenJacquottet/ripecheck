import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import Vision

/// Which framing strategy produced the current square crop.
public enum AutoFramingMode: String, Codable, Equatable, Sendable {
    case auto
    case manual
}

/// Provenance of the framing rectangle shown by the reticle and passed to `PreprocessV1`.
public enum AutoFramingSource: String, Codable, Equatable, Sendable {
    case foregroundInstanceMask = "vision-foreground-mask"
    case attentionSaliency = "vision-attention-saliency"
    case manualOverride = "manual-override"
    case fallbackCenter = "fallback-center"
}

/// On-device Vision detection result in top-left normalized image coordinates (`[0, 1]`).
public struct AutoFramingDetection: Equatable, Codable, Sendable {
    public let boundingBox: NormalizedRect
    public let confidence: Double
    public let source: AutoFramingSource

    public init(boundingBox: NormalizedRect, confidence: Double, source: AutoFramingSource) {
        self.boundingBox = boundingBox
        self.confidence = confidence
        self.source = source
    }
}

/// Tunable geometric and temporal-smoothing constants for on-device avocado auto-framing.
public struct AutoFramingConfig: Equatable, Sendable {
    /// Margin multiplier applied around the detected subject's longer pixel side before clamping.
    public var paddingFactor: Double
    /// Minimum normalized box area accepted as a foreground subject (rejects tiny noise).
    public var minAreaFraction: Double
    /// Maximum normalized box area accepted as a foreground subject (rejects whole-frame background).
    public var maxAreaFraction: Double
    /// Minimum normalized shorter side accepted as a distinct subject.
    public var minShortSideFraction: Double
    /// Maximum pixel aspect ratio (`max(w/h, h/w)`) accepted for a fruit candidate.
    public var maxAspectRatio: Double
    /// Minimum auto-framed crop side as a fraction of the frame's shorter side.
    public var minCropFraction: Double
    /// Maximum auto-framed crop side as a fraction of the frame's shorter side.
    public var maxCropFraction: Double
    /// Default reticle fraction used when centred or in manual override.
    public var defaultReticleFraction: Double
    /// Exponential moving average smoothing factor (`0 < alpha <= 1`).
    public var smoothingAlpha: Double
    /// Movement threshold in normalized units below which small jitter is ignored.
    public var deadband: Double
    /// Consecutive detections before reporting an active subject lock.
    public var lockThresholdFrames: Int
    /// Consecutive missed frames before smoothly releasing back to the centred reticle.
    public var missedFrameResetLimit: Int
    /// Prefer `VNGenerateForegroundInstanceMaskRequest` on iOS 17+ / macOS 14+ before falling back to saliency.
    public var preferForegroundInstanceMask: Bool

    public init(
        paddingFactor: Double = 1.24,
        minAreaFraction: Double = 0.02,
        maxAreaFraction: Double = 0.88,
        minShortSideFraction: Double = 0.10,
        maxAspectRatio: Double = 3.5,
        minCropFraction: Double = 0.30,
        maxCropFraction: Double = 0.88,
        defaultReticleFraction: Double = 0.62,
        smoothingAlpha: Double = 0.34,
        deadband: Double = 0.012,
        lockThresholdFrames: Int = 2,
        missedFrameResetLimit: Int = 4,
        preferForegroundInstanceMask: Bool = true
    ) {
        self.paddingFactor = paddingFactor
        self.minAreaFraction = minAreaFraction
        self.maxAreaFraction = maxAreaFraction
        self.minShortSideFraction = minShortSideFraction
        self.maxAspectRatio = maxAspectRatio
        self.minCropFraction = minCropFraction
        self.maxCropFraction = maxCropFraction
        self.defaultReticleFraction = defaultReticleFraction
        self.smoothingAlpha = smoothingAlpha
        self.deadband = deadband
        self.lockThresholdFrames = lockThresholdFrames
        self.missedFrameResetLimit = missedFrameResetLimit
        self.preferForegroundInstanceMask = preferForegroundInstanceMask
    }

    public static let `default` = AutoFramingConfig()
}

/// Snapshot of the tracker's framing state used by the UI reticle and shutter auto-crop.
public struct AutoFramingState: Equatable, Sendable {
    public let mode: AutoFramingMode
    public let source: AutoFramingSource
    public let isTrackingSubject: Bool
    /// Smoothed reticle rectangle in display viewport coordinates (or `nil` before viewport/frame layout).
    public let viewportRect: ViewportRect?
    /// Active source-pixel square crop used for quality checks and `PreprocessV1`.
    public let sourceCrop: CropRect?
    /// Manual tap centre in normalized viewport coordinates when `.manual` is active.
    public let manualCenter: NormalizedPoint

    public init(
        mode: AutoFramingMode,
        source: AutoFramingSource,
        isTrackingSubject: Bool,
        viewportRect: ViewportRect?,
        sourceCrop: CropRect?,
        manualCenter: NormalizedPoint = .center
    ) {
        self.mode = mode
        self.source = source
        self.isTrackingSubject = isTrackingSubject
        self.viewportRect = viewportRect
        self.sourceCrop = sourceCrop
        self.manualCenter = manualCenter
    }
}

/// Pure geometric selection and crop derivation for avocado auto-framing.
/// Never alters `PreprocessV1` math: it only computes a valid integer square `CropRect`.
public enum AvocadoAutoFramingGeometry {
    /// Filters candidate foreground rectangles and picks the strongest fruit-like subject
    /// near the centre of the frame.
    public static func selectBestCandidate(
        _ candidates: [NormalizedRect],
        frameSize: PixelSize,
        config: AutoFramingConfig = .default
    ) -> NormalizedRect? {
        guard frameSize.width > 0, frameSize.height > 0 else { return nil }
        let fw = Double(frameSize.width)
        let fh = Double(frameSize.height)

        var bestBox: NormalizedRect?
        var bestScore = -Double.infinity

        for raw in candidates {
            guard raw.x.isFinite, raw.y.isFinite, raw.width.isFinite, raw.height.isFinite else {
                continue
            }
            let box: NormalizedRect
            if raw.x >= 0.0, raw.y >= 0.0, raw.width >= 0.0, raw.height >= 0.0,
               raw.x + raw.width <= 1.0, raw.y + raw.height <= 1.0 {
                box = raw
            } else {
                let minX = min(max(raw.x, 0.0), 1.0)
                let minY = min(max(raw.y, 0.0), 1.0)
                let maxX = min(max(raw.x + raw.width, 0.0), 1.0)
                let maxY = min(max(raw.y + raw.height, 0.0), 1.0)
                box = NormalizedRect(
                    x: minX,
                    y: minY,
                    width: maxX - minX,
                    height: maxY - minY
                )
            }

            let area = box.area
            guard area >= config.minAreaFraction, area <= config.maxAreaFraction else { continue }
            guard min(box.width, box.height) >= config.minShortSideFraction else { continue }

            let pxW = box.width * fw
            let pxH = box.height * fh
            guard pxW > 1.0, pxH > 1.0 else { continue }
            let aspect = max(pxW / pxH, pxH / pxW)
            guard aspect <= config.maxAspectRatio else { continue }

            // Favour subjects closer to frame centre with moderate fruit-sized area.
            let dx = box.center.x - 0.5
            let dy = box.center.y - 0.5
            let centerDist = sqrt(dx * dx + dy * dy)
            let centerScore = max(0.0, 1.0 - centerDist * 1.45)
            // Ideal avocado bounding box covers ~12%–45% of the frame.
            let sizeScore = 1.0 - min(abs(sqrt(area) - 0.52) / 0.52, 1.0)
            let score = centerScore * 0.65 + sizeScore * 0.35

            if score > bestScore {
                bestScore = score
                bestBox = box
            }
        }
        return bestBox
    }

    /// Converts a top-left normalized subject box into a padded, clamped integer square `CropRect`.
    public static func squareCrop(
        for detectionBox: NormalizedRect,
        frameSize: PixelSize,
        config: AutoFramingConfig = .default
    ) throws -> CropRect {
        guard frameSize.width > 0, frameSize.height > 0 else {
            throw CropGeometryError.invalidSize("frame size must be positive")
        }
        let fw = Double(frameSize.width)
        let fh = Double(frameSize.height)
        let shortSide = Double(min(frameSize.width, frameSize.height))

        let boxPxW = max(1.0, detectionBox.width * fw)
        let boxPxH = max(1.0, detectionBox.height * fh)
        let paddedSide = max(boxPxW, boxPxH) * config.paddingFactor

        let minSide = max(Double(min(CropGeometry.minCropPx, min(frameSize.width, frameSize.height))), shortSide * config.minCropFraction)
        let maxSide = shortSide * config.maxCropFraction
        let side = Int(min(max(paddedSide, minSide), maxSide).rounded())

        let centerX = detectionBox.center.x * fw
        let centerY = detectionBox.center.y * fh
        let rawX = Int((centerX - Double(side) * 0.5).rounded())
        let rawY = Int((centerY - Double(side) * 0.5).rounded())

        return try CropGeometry.clampSquareCrop(
            CropRect(x: rawX, y: rawY, width: side, height: side),
            source: frameSize
        )
    }

    /// Extracts per-instance top-left normalized bounding boxes from a `kCVPixelFormatType_OneComponent8`
    /// Vision instance mask pixel buffer (where `0` is background and `1...255` are foreground instances).
    public static func boundingBoxesFromMaskBuffer(
        data: UnsafePointer<UInt8>,
        width: Int,
        height: Int,
        bytesPerRow: Int,
        instances: IndexSet,
        flipY: Bool = false
    ) -> [NormalizedRect] {
        guard width > 0, height > 0, !instances.isEmpty else { return [] }

        var minX = [Int](repeating: width, count: 256)
        var maxX = [Int](repeating: -1, count: 256)
        var minY = [Int](repeating: height, count: 256)
        var maxY = [Int](repeating: -1, count: 256)
        var allowed = [Bool](repeating: false, count: 256)
        for idx in instances where idx > 0 && idx < 256 {
            allowed[idx] = true
        }

        for row in 0..<height {
            let rowPtr = data.advanced(by: row * bytesPerRow)
            let yCoord = flipY ? (height - 1 - row) : row
            for x in 0..<width {
                let label = Int(rowPtr[x])
                if label > 0 && allowed[label] {
                    if x < minX[label] { minX[label] = x }
                    if x > maxX[label] { maxX[label] = x }
                    if yCoord < minY[label] { minY[label] = yCoord }
                    if yCoord > maxY[label] { maxY[label] = yCoord }
                }
            }
        }

        let fw = Double(width)
        let fh = Double(height)
        var rects: [NormalizedRect] = []
        for idx in instances where idx > 0 && idx < 256 {
            guard maxX[idx] >= minX[idx], maxY[idx] >= minY[idx] else { continue }
            rects.append(
                NormalizedRect(
                    x: Double(minX[idx]) / fw,
                    y: Double(minY[idx]) / fh,
                    width: Double(maxX[idx] - minX[idx] + 1) / fw,
                    height: Double(maxY[idx] - minY[idx] + 1) / fh
                )
            )
        }
        return rects
    }

    /// Extracts a tight normalized bounding box from a Vision `OneComponent32Float` saliency heatmap
    /// (`VNSaliencyImageObservation.pixelBuffer`) around pixels at or above `relativeThreshold * peak`.
    /// Returns `nil` if the heatmap is flat or lacks a clear salient peak.
    public static func boundingBoxFromSaliencyHeatmap(
        data: UnsafePointer<Float>,
        width: Int,
        height: Int,
        bytesPerRow: Int,
        relativeThreshold: Float = 0.55,
        minPeak: Float = 0.25,
        minContrastOverMean: Float = 0.15,
        flipY: Bool = true
    ) -> NormalizedRect? {
        guard width > 0, height > 0 else { return nil }
        let floatsPerRow = bytesPerRow / MemoryLayout<Float>.stride
        guard floatsPerRow >= width else { return nil }

        var peak: Float = 0
        var sum: Double = 0
        let total = width * height
        for row in 0..<height {
            let rowPtr = data.advanced(by: row * floatsPerRow)
            for x in 0..<width {
                let v = rowPtr[x]
                if v.isFinite {
                    if v > peak { peak = v }
                    sum += Double(v)
                }
            }
        }
        let mean = Float(sum / Double(total))
        guard peak >= minPeak, (peak - mean) >= minContrastOverMean else {
            return nil
        }

        let cutoff = max(mean + (peak - mean) * 0.45, peak * relativeThreshold)
        var minX = width
        var maxX = -1
        var minY = height
        var maxY = -1

        for row in 0..<height {
            let rowPtr = data.advanced(by: row * floatsPerRow)
            let yCoord = flipY ? (height - 1 - row) : row
            for x in 0..<width {
                if rowPtr[x] >= cutoff {
                    if x < minX { minX = x }
                    if x > maxX { maxX = x }
                    if yCoord < minY { minY = yCoord }
                    if yCoord > maxY { maxY = yCoord }
                }
            }
        }

        guard maxX >= minX, maxY >= minY else { return nil }
        return NormalizedRect(
            x: Double(minX) / Double(width),
            y: Double(minY) / Double(height),
            width: Double(maxX - minX + 1) / Double(width),
            height: Double(maxY - minY + 1) / Double(height)
        )
    }
}

/// Stateful, deterministic temporal smoother for live viewfinder reticle auto-tracking
/// with seamless manual override and smooth fallback to the centred reticle.
public struct AutoFramingTracker: Sendable {
    public var config: AutoFramingConfig
    public private(set) var mode: AutoFramingMode = .auto
    public private(set) var manualCenter: NormalizedPoint = .center
    public private(set) var isTrackingSubject: Bool = false
    public private(set) var lastSource: AutoFramingSource = .fallbackCenter

    /// Smoothed normalized crop in source-frame top-left space (`[0, 1]`).
    private var smoothedCenterX: Double?
    private var smoothedCenterY: Double?
    private var smoothedSideFraction: Double?
    private var consecutiveHits: Int = 0
    private var consecutiveMisses: Int = 0

    public init(config: AutoFramingConfig = .default) {
        self.config = config
    }

    public mutating func setManualOverride(center: NormalizedPoint = .center) {
        mode = .manual
        manualCenter = NormalizedPoint(
            x: min(max(center.x, 0.05), 0.95),
            y: min(max(center.y, 0.05), 0.95)
        )
        isTrackingSubject = false
        lastSource = .manualOverride
        consecutiveHits = 0
        consecutiveMisses = 0
    }

    public mutating func resumeAutoFraming() {
        mode = .auto
        manualCenter = .center
        lastSource = isTrackingSubject ? lastSource : .fallbackCenter
    }

    public mutating func resetSmoothing() {
        smoothedCenterX = nil
        smoothedCenterY = nil
        smoothedSideFraction = nil
        consecutiveHits = 0
        consecutiveMisses = 0
        isTrackingSubject = false
        lastSource = (mode == .manual) ? .manualOverride : .fallbackCenter
    }

    /// Updates the tracker with the latest Vision detection (or `nil` if none was found)
    /// and returns the clamped source-pixel crop + display reticle state.
    public mutating func update(
        detection: AutoFramingDetection?,
        frameSize: PixelSize,
        viewportSize: ViewportSize
    ) -> (crop: CropRect, state: AutoFramingState) {
        let fallbackCrop = Self.fallbackCrop(
            frameSize: frameSize,
            viewportSize: viewportSize,
            center: mode == .manual ? manualCenter : .center,
            fraction: config.defaultReticleFraction
        )

        if mode == .manual {
            isTrackingSubject = false
            lastSource = .manualOverride
            let vpRect = try? CropGeometry.coverSourceCropToViewport(
                crop: fallbackCrop,
                frame: frameSize,
                container: viewportSize
            )
            return (
                fallbackCrop,
                AutoFramingState(
                    mode: .manual,
                    source: .manualOverride,
                    isTrackingSubject: false,
                    viewportRect: vpRect,
                    sourceCrop: fallbackCrop,
                    manualCenter: manualCenter
                )
            )
        }

        let shortSide = Double(max(1, min(frameSize.width, frameSize.height)))

        if let detection,
           let targetCrop = try? AvocadoAutoFramingGeometry.squareCrop(
               for: detection.boundingBox,
               frameSize: frameSize,
               config: config
           ) {
            let targetCX = (Double(targetCrop.x) + Double(targetCrop.width) * 0.5) / Double(frameSize.width)
            let targetCY = (Double(targetCrop.y) + Double(targetCrop.height) * 0.5) / Double(frameSize.height)
            let targetSideFrac = Double(targetCrop.width) / shortSide

            blend(targetCX: targetCX, targetCY: targetCY, targetSideFrac: targetSideFrac)
            consecutiveHits += 1
            consecutiveMisses = 0
            if consecutiveHits >= config.lockThresholdFrames {
                isTrackingSubject = true
            }
            lastSource = detection.source
        } else {
            consecutiveMisses += 1
            consecutiveHits = 0
            if consecutiveMisses >= config.missedFrameResetLimit {
                isTrackingSubject = false
                lastSource = .fallbackCenter
                let fallbackCX = (Double(fallbackCrop.x) + Double(fallbackCrop.width) * 0.5) / Double(frameSize.width)
                let fallbackCY = (Double(fallbackCrop.y) + Double(fallbackCrop.height) * 0.5) / Double(frameSize.height)
                let fallbackSideFrac = Double(fallbackCrop.width) / shortSide
                blend(targetCX: fallbackCX, targetCY: fallbackCY, targetSideFrac: fallbackSideFrac)
            }
        }

        let activeCrop = resolvedCrop(frameSize: frameSize, fallback: fallbackCrop)
        let vpRect = try? CropGeometry.coverSourceCropToViewport(
            crop: activeCrop,
            frame: frameSize,
            container: viewportSize
        )
        return (
            activeCrop,
            AutoFramingState(
                mode: .auto,
                source: isTrackingSubject ? lastSource : .fallbackCenter,
                isTrackingSubject: isTrackingSubject,
                viewportRect: vpRect,
                sourceCrop: activeCrop,
                manualCenter: manualCenter
            )
        )
    }

    /// Maps the tracker's current smoothed framing onto an arbitrary target frame size
    /// (for example, mapping live video tracking onto a higher-resolution still photo capture).
    public func currentCrop(frameSize: PixelSize, viewportSize: ViewportSize) -> CropRect {
        let fallbackCrop = Self.fallbackCrop(
            frameSize: frameSize,
            viewportSize: viewportSize,
            center: mode == .manual ? manualCenter : .center,
            fraction: config.defaultReticleFraction
        )
        guard mode == .auto, isTrackingSubject else {
            return fallbackCrop
        }
        return resolvedCrop(frameSize: frameSize, fallback: fallbackCrop)
    }

    private mutating func blend(targetCX: Double, targetCY: Double, targetSideFrac: Double) {
        if let cx = smoothedCenterX, let cy = smoothedCenterY, let sf = smoothedSideFraction {
            let maxDelta = max(abs(targetCX - cx), abs(targetCY - cy), abs(targetSideFrac - sf))
            if maxDelta < config.deadband {
                return
            }
            let a = min(max(config.smoothingAlpha, 0.05), 1.0)
            smoothedCenterX = cx + (targetCX - cx) * a
            smoothedCenterY = cy + (targetCY - cy) * a
            smoothedSideFraction = sf + (targetSideFrac - sf) * a
        } else {
            smoothedCenterX = targetCX
            smoothedCenterY = targetCY
            smoothedSideFraction = targetSideFrac
        }
    }

    private func resolvedCrop(frameSize: PixelSize, fallback: CropRect) -> CropRect {
        guard let cx = smoothedCenterX, let cy = smoothedCenterY, let sf = smoothedSideFraction else {
            return fallback
        }
        let shortSide = Double(min(frameSize.width, frameSize.height))
        let side = Int((sf * shortSide).rounded())
        let rawX = Int((cx * Double(frameSize.width) - Double(side) * 0.5).rounded())
        let rawY = Int((cy * Double(frameSize.height) - Double(side) * 0.5).rounded())
        return (try? CropGeometry.clampSquareCrop(
            CropRect(x: rawX, y: rawY, width: side, height: side),
            source: frameSize
        )) ?? fallback
    }

    private static func fallbackCrop(
        frameSize: PixelSize,
        viewportSize: ViewportSize,
        center: NormalizedPoint,
        fraction: Double
    ) -> CropRect {
        if let mapped = try? CropGeometry.coverPointReticleToSource(
            container: viewportSize,
            frame: frameSize,
            center: center,
            fraction: fraction
        ) {
            return mapped
        }
        return (try? CropGeometry.defaultCrop(source: frameSize, fraction: fraction))
            ?? CropRect(x: 0, y: 0, width: min(frameSize.width, frameSize.height), height: min(frameSize.width, frameSize.height))
    }
}

/// On-device Apple Vision avocado auto-framer.
///
/// Uses `VNGenerateForegroundInstanceMaskRequest` on iOS 17+ / macOS 14+ with automatic fallback to
/// `VNGenerateAttentionBasedSaliencyImageRequest` (iOS 16+ / macOS 13+). Runs 100% on-device with
/// zero network calls and produces only a clamped square `CropRect` for `PreprocessV1`.
public enum VisionAvocadoAutoFramer {
    private static let srgbColorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    /// Runs on-device Vision framing against a live camera `CVPixelBuffer`.
    public static func detectSubject(
        in pixelBuffer: CVPixelBuffer,
        orientation: CGImagePropertyOrientation = .up,
        config: AutoFramingConfig = .default
    ) -> AutoFramingDetection? {
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        guard width > 0, height > 0 else { return nil }
        guard hasSufficientVisualContrast(pixelBuffer: pixelBuffer) else { return nil }
        let frameSize = PixelSize(width: width, height: height)
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: orientation, options: [:])
        return detectSubject(using: handler, frameSize: frameSize, config: config)
    }

    /// Runs on-device Vision framing against an upright `CGImage` (captured photo or library image).
    public static func detectSubject(
        in cgImage: CGImage,
        orientation: CGImagePropertyOrientation = .up,
        config: AutoFramingConfig = .default
    ) -> AutoFramingDetection? {
        guard cgImage.width > 0, cgImage.height > 0 else { return nil }
        guard hasSufficientVisualContrast(cgImage: cgImage) else { return nil }
        let frameSize = PixelSize(width: cgImage.width, height: cgImage.height)
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
        return detectSubject(using: handler, frameSize: frameSize, config: config)
    }

    /// Runs on-device Vision framing against an 8-bit sRGB `RGBAImage` (used by tests and sample flows).
    public static func detectSubject(
        in image: RGBAImage,
        config: AutoFramingConfig = .default
    ) -> AutoFramingDetection? {
        guard hasSufficientVisualContrast(rgba: image) else { return nil }
        guard let cgImage = makeCGImage(from: image) else { return nil }
        let frameSize = PixelSize(width: cgImage.width, height: cgImage.height)
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
        return detectSubject(using: handler, frameSize: frameSize, config: config)
    }

    /// Computes an automatic square crop for a `CGImage`, falling back cleanly to `CropGeometry.defaultCrop`
    /// if Vision does not isolate a foreground subject.
    public static func autoCrop(
        for cgImage: CGImage,
        orientation: CGImagePropertyOrientation = .up,
        fallbackFraction: Double = 0.8,
        config: AutoFramingConfig = .default
    ) -> (crop: CropRect, detection: AutoFramingDetection?) {
        let frameSize = PixelSize(width: cgImage.width, height: cgImage.height)
        let fallback = (try? CropGeometry.defaultCrop(source: frameSize, fraction: fallbackFraction))
            ?? CropRect(x: 0, y: 0, width: min(cgImage.width, cgImage.height), height: min(cgImage.width, cgImage.height))

        guard let detection = detectSubject(in: cgImage, orientation: orientation, config: config),
              let crop = try? AvocadoAutoFramingGeometry.squareCrop(
                  for: detection.boundingBox,
                  frameSize: frameSize,
                  config: config
              ) else {
            return (fallback, nil)
        }
        return (crop, detection)
    }

    /// Computes an automatic square crop for an `RGBAImage`, falling back cleanly to `CropGeometry.defaultCrop`.
    public static func autoCrop(
        for image: RGBAImage,
        fallbackFraction: Double = 0.8,
        config: AutoFramingConfig = .default
    ) -> (crop: CropRect, detection: AutoFramingDetection?) {
        let frameSize = PixelSize(width: image.width, height: image.height)
        let fallback = (try? CropGeometry.defaultCrop(source: frameSize, fraction: fallbackFraction))
            ?? CropRect(x: 0, y: 0, width: min(image.width, image.height), height: min(image.width, image.height))

        guard let detection = detectSubject(in: image, config: config),
              let crop = try? AvocadoAutoFramingGeometry.squareCrop(
                  for: detection.boundingBox,
                  frameSize: frameSize,
                  config: config
              ) else {
            return (fallback, nil)
        }
        return (crop, detection)
    }

    private static func detectSubject(
        using handler: VNImageRequestHandler,
        frameSize: PixelSize,
        config: AutoFramingConfig
    ) -> AutoFramingDetection? {
        if config.preferForegroundInstanceMask,
           #available(iOS 17.0, macOS 14.0, *),
           let maskDetection = runForegroundInstanceMask(handler: handler, frameSize: frameSize, config: config) {
            return maskDetection
        }
        return runAttentionSaliency(handler: handler, frameSize: frameSize, config: config)
    }

    @available(iOS 17.0, macOS 14.0, *)
    private static func runForegroundInstanceMask(
        handler: VNImageRequestHandler,
        frameSize: PixelSize,
        config: AutoFramingConfig
    ) -> AutoFramingDetection? {
        let request = VNGenerateForegroundInstanceMaskRequest()
        do {
            try handler.perform([request])
        } catch {
            return nil
        }
        guard let observation = request.results?.first else { return nil }
        let instances = observation.allInstances
        guard !instances.isEmpty else { return nil }

        let maskBuffer = observation.instanceMask
        CVPixelBufferLockBaseAddress(maskBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(maskBuffer, .readOnly) }

        guard let base = CVPixelBufferGetBaseAddress(maskBuffer) else { return nil }
        let maskWidth = CVPixelBufferGetWidth(maskBuffer)
        let maskHeight = CVPixelBufferGetHeight(maskBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(maskBuffer)

        let candidates = AvocadoAutoFramingGeometry.boundingBoxesFromMaskBuffer(
            data: base.assumingMemoryBound(to: UInt8.self),
            width: maskWidth,
            height: maskHeight,
            bytesPerRow: bytesPerRow,
            instances: instances,
            flipY: false
        )
        guard let best = AvocadoAutoFramingGeometry.selectBestCandidate(
            candidates,
            frameSize: frameSize,
            config: config
        ) else {
            return nil
        }
        return AutoFramingDetection(
            boundingBox: best,
            confidence: Double(observation.confidence),
            source: .foregroundInstanceMask
        )
    }

    private static func runAttentionSaliency(
        handler: VNImageRequestHandler,
        frameSize: PixelSize,
        config: AutoFramingConfig
    ) -> AutoFramingDetection? {
        let request = VNGenerateAttentionBasedSaliencyImageRequest()
        do {
            try handler.perform([request])
        } catch {
            return nil
        }
        guard let observation = request.results?.first else { return nil }

        // First try the tight peak-thresholded core from the 68x68 float32 saliency heatmap.
        let heatBuffer = observation.pixelBuffer
        if CVPixelBufferGetPixelFormatType(heatBuffer) == kCVPixelFormatType_OneComponent32Float {
            CVPixelBufferLockBaseAddress(heatBuffer, .readOnly)
            defer { CVPixelBufferUnlockBaseAddress(heatBuffer, .readOnly) }
            if let base = CVPixelBufferGetBaseAddress(heatBuffer) {
                let hw = CVPixelBufferGetWidth(heatBuffer)
                let hh = CVPixelBufferGetHeight(heatBuffer)
                let bpr = CVPixelBufferGetBytesPerRow(heatBuffer)
                if let heatBox = AvocadoAutoFramingGeometry.boundingBoxFromSaliencyHeatmap(
                    data: base.assumingMemoryBound(to: Float.self),
                    width: hw,
                    height: hh,
                    bytesPerRow: bpr,
                    flipY: false
                ),
                   let best = AvocadoAutoFramingGeometry.selectBestCandidate([heatBox], frameSize: frameSize, config: config) {
                    return AutoFramingDetection(
                        boundingBox: best,
                        confidence: Double(observation.confidence),
                        source: .attentionSaliency
                    )
                }
            }
        }

        guard let salientObjects = observation.salientObjects,
              !salientObjects.isEmpty else {
            return nil
        }

        let candidates = salientObjects.map { obj in
            NormalizedRect.fromVisionBottomLeft(
                x: Double(obj.boundingBox.origin.x),
                y: Double(obj.boundingBox.origin.y),
                width: Double(obj.boundingBox.size.width),
                height: Double(obj.boundingBox.size.height)
            )
        }
        guard let best = AvocadoAutoFramingGeometry.selectBestCandidate(
            candidates,
            frameSize: frameSize,
            config: config
        ) else {
            return nil
        }
        return AutoFramingDetection(
            boundingBox: best,
            confidence: Double(observation.confidence),
            source: .attentionSaliency
        )
    }

    /// Fast 16x16 luma contrast check so flat / blank / covered-lens frames stay on the centred reticle.
    private static func hasSufficientVisualContrast(rgba: RGBAImage) -> Bool {
        guard rgba.width > 0, rgba.height > 0, rgba.data.count == rgba.width * rgba.height * 4 else {
            return false
        }
        let samples = 16
        var values = [Double]()
        values.reserveCapacity(samples * samples)
        for gy in 0..<samples {
            let y = min(rgba.height - 1, (gy * rgba.height) / samples)
            for gx in 0..<samples {
                let x = min(rgba.width - 1, (gx * rgba.width) / samples)
                let i = (y * rgba.width + x) * 4
                let luma = 0.299 * Double(rgba.data[i]) + 0.587 * Double(rgba.data[i + 1]) + 0.114 * Double(rgba.data[i + 2])
                values.append(luma)
            }
        }
        return lumaStdDev(values) >= QualityThresholds.minContrast
    }

    private static func hasSufficientVisualContrast(pixelBuffer: CVPixelBuffer) -> Bool {
        let format = CVPixelBufferGetPixelFormatType(pixelBuffer)
        guard format == kCVPixelFormatType_32BGRA else { return true }
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixelBuffer) else { return true }
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bpr = CVPixelBufferGetBytesPerRow(pixelBuffer)
        guard width > 0, height > 0 else { return false }

        let ptr = base.assumingMemoryBound(to: UInt8.self)
        let samples = 16
        var values = [Double]()
        values.reserveCapacity(samples * samples)
        for gy in 0..<samples {
            let y = min(height - 1, (gy * height) / samples)
            let row = ptr.advanced(by: y * bpr)
            for gx in 0..<samples {
                let x = min(width - 1, (gx * width) / samples)
                let off = x * 4
                let luma = 0.299 * Double(row[off + 2]) + 0.587 * Double(row[off + 1]) + 0.114 * Double(row[off])
                values.append(luma)
            }
        }
        return lumaStdDev(values) >= QualityThresholds.minContrast
    }

    private static func hasSufficientVisualContrast(cgImage: CGImage) -> Bool {
        let grid = 16
        var buf = [UInt8](repeating: 0, count: grid * grid * 4)
        let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        let drawn: Bool = buf.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress,
                  let ctx = CGContext(
                      data: base,
                      width: grid,
                      height: grid,
                      bitsPerComponent: 8,
                      bytesPerRow: grid * 4,
                      space: srgbColorSpace,
                      bitmapInfo: bitmapInfo
                  ) else {
                return false
            }
            ctx.interpolationQuality = .low
            ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: grid, height: grid))
            return true
        }
        guard drawn else { return true }
        var values = [Double]()
        values.reserveCapacity(grid * grid)
        for i in 0..<(grid * grid) {
            let off = i * 4
            let luma = 0.299 * Double(buf[off]) + 0.587 * Double(buf[off + 1]) + 0.114 * Double(buf[off + 2])
            values.append(luma)
        }
        return lumaStdDev(values) >= QualityThresholds.minContrast
    }

    private static func lumaStdDev(_ values: [Double]) -> Double {
        guard !values.isEmpty else { return 0 }
        let mean = values.reduce(0.0, +) / Double(values.count)
        var varSum = 0.0
        for v in values {
            let d = v - mean
            varSum += d * d
        }
        return sqrt(varSum / Double(values.count))
    }

    private static func makeCGImage(from rgba: RGBAImage) -> CGImage? {
        guard rgba.width > 0, rgba.height > 0,
              rgba.data.count == rgba.width * rgba.height * 4 else {
            return nil
        }
        let data = Data(rgba.data)
        guard let provider = CGDataProvider(data: data as CFData) else { return nil }
        let bitmapInfo = CGBitmapInfo(
            rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        )
        return CGImage(
            width: rgba.width,
            height: rgba.height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: rgba.width * 4,
            space: srgbColorSpace,
            bitmapInfo: bitmapInfo,
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        )
    }
}
