import Foundation

/// Unpremultiplied 8-bit sRGB RGBA pixel buffer, row-major, 4 bytes per pixel.
public struct RGBAImage: Equatable, Sendable {
    public let width: Int
    public let height: Int
    public let data: [UInt8]

    public init(width: Int, height: Int, data: [UInt8]) {
        self.width = width
        self.height = height
        self.data = data
    }
}

/// Canonical `ripecheck-preprocess-v1` input specification.
public struct PreprocessSpec: Equatable, Hashable, Codable, Sendable {
    public let width: Int
    public let height: Int
    public let mean: [Double]
    public let std: [Double]

    public init(width: Int, height: Int, mean: [Double], std: [Double]) {
        self.width = width
        self.height = height
        self.mean = mean
        self.std = std
    }

    public static let standard224 = PreprocessSpec(
        width: 224,
        height: 224,
        mean: [0.485, 0.456, 0.406],
        std: [0.229, 0.224, 0.225]
    )
}

/// Plane-major float64 RGB buffer `[3][height][width]` with values in `0...255`.
public struct RGBPlanes: Equatable, Sendable {
    public let width: Int
    public let height: Int
    public let planes: [Double]

    public init(width: Int, height: Int, planes: [Double]) {
        self.width = width
        self.height = height
        self.planes = planes
    }
}

public enum PreprocessError: Error, Equatable, LocalizedError {
    case invalidCrop(String)
    case invalidBufferSize(String)
    case invalidSpec(String)
    case nonFiniteOutput

    public var errorDescription: String? {
        switch self {
        case .invalidCrop(let message):
            return message
        case .invalidBufferSize(let message):
            return message
        case .invalidSpec(let message):
            return message
        case .nonFiniteOutput:
            return "preprocessing produced non-finite values"
        }
    }
}

/// Canonical implementation of `ripecheck-preprocess-v1`.
///
/// Matches `web/src/inference/preprocess.ts` and `ml/ripecheck_ml/preprocess.py` step-for-step,
/// keeping all intermediate arithmetic in IEEE-754 float64 until the final float32 cast.
public enum PreprocessV1 {
    public static let identifier = "ripecheck-preprocess-v1"

    public static func validateCrop(_ image: RGBAImage, crop: CropRect) throws {
        guard crop.width > 0, crop.height > 0 else {
            throw PreprocessError.invalidCrop("crop must be a positive integer rectangle")
        }
        guard image.width > 0, image.height > 0 else {
            throw PreprocessError.invalidBufferSize("image dimensions must be positive")
        }
        guard crop.x >= 0, crop.y >= 0,
              crop.x + crop.width <= image.width,
              crop.y + crop.height <= image.height else {
            throw PreprocessError.invalidCrop("crop lies outside the image")
        }
        guard image.data.count == image.width * image.height * 4 else {
            throw PreprocessError.invalidBufferSize("pixel buffer size does not match dimensions")
        }
    }

    public static func validateSpec(_ spec: PreprocessSpec) throws {
        guard spec.width > 0, spec.height > 0 else {
            throw PreprocessError.invalidSpec("output width and height must be positive")
        }
        guard spec.mean.count == 3, spec.std.count == 3 else {
            throw PreprocessError.invalidSpec("mean and std must each have 3 channels")
        }
        guard spec.mean.allSatisfy(\.isFinite), spec.std.allSatisfy({ $0.isFinite && $0 > 0 }) else {
            throw PreprocessError.invalidSpec("mean must be finite and std must be finite and > 0")
        }
    }

    /// Copies the crop's RGBA bytes into a tightly packed image.
    /// Preprocessing this copy with `{0, 0, w, h}` is bit-identical to preprocessing in place.
    public static func extractCrop(_ image: RGBAImage, crop: CropRect) throws -> RGBAImage {
        try validateCrop(image, crop: crop)
        let w = crop.width
        let h = crop.height
        var out = [UInt8](repeating: 0, count: w * h * 4)
        let rowBytes = w * 4
        image.data.withUnsafeBufferPointer { srcPtr in
            out.withUnsafeMutableBufferPointer { dstPtr in
                for row in 0..<h {
                    let srcOffset = ((crop.y + row) * image.width + crop.x) * 4
                    let dstOffset = row * rowBytes
                    dstPtr.baseAddress!.advanced(by: dstOffset)
                        .update(from: srcPtr.baseAddress!.advanced(by: srcOffset), count: rowBytes)
                }
            }
        }
        return RGBAImage(width: w, height: h, data: out)
    }

    /// Step 1: crop to float64 plane-major RGB buffer `[3][h][w]` with values `0...255`.
    public static func cropRGB(_ image: RGBAImage, crop: CropRect) throws -> RGBPlanes {
        try validateCrop(image, crop: crop)
        let w = crop.width
        let h = crop.height
        let plane = w * h
        var planes = [Double](repeating: 0.0, count: 3 * plane)
        let imgW = image.width

        image.data.withUnsafeBufferPointer { src in
            planes.withUnsafeMutableBufferPointer { dst in
                for row in 0..<h {
                    var srcIdx = ((crop.y + row) * imgW + crop.x) * 4
                    var dstIdx = row * w
                    for _ in 0..<w {
                        dst[dstIdx] = Double(src[srcIdx])
                        dst[plane + dstIdx] = Double(src[srcIdx + 1])
                        dst[2 * plane + dstIdx] = Double(src[srcIdx + 2])
                        srcIdx += 4
                        dstIdx += 1
                    }
                }
            }
        }
        return RGBPlanes(width: w, height: h, planes: planes)
    }

    /// Step 2: integer box pre-filter (`k = max(1, floor(min(srcW / outW, srcH / outH)))`).
    public static func boxDownsample(_ src: RGBPlanes, outWidth: Int, outHeight: Int) -> RGBPlanes {
        let ratioX = Double(src.width) / Double(outWidth)
        let ratioY = Double(src.height) / Double(outHeight)
        let k = max(1, Int(floor(min(ratioX, ratioY))))
        if k == 1 {
            return src
        }
        let w = src.width / k
        let h = src.height / k
        let srcPlane = src.width * src.height
        let dstPlane = w * h
        var planes = [Double](repeating: 0.0, count: 3 * dstPlane)
        let inv = 1.0 / Double(k * k)

        src.planes.withUnsafeBufferPointer { sPtr in
            planes.withUnsafeMutableBufferPointer { dPtr in
                for c in 0..<3 {
                    let sOff = c * srcPlane
                    let dOff = c * dstPlane
                    for oy in 0..<h {
                        let baseY = oy * k
                        for ox in 0..<w {
                            var sum = 0.0
                            let baseX = ox * k
                            for dy in 0..<k {
                                var idx = sOff + (baseY + dy) * src.width + baseX
                                for _ in 0..<k {
                                    sum += sPtr[idx]
                                    idx += 1
                                }
                            }
                            dPtr[dOff + oy * w + ox] = sum * inv
                        }
                    }
                }
            }
        }
        return RGBPlanes(width: w, height: h, planes: planes)
    }

    /// Step 3: bilinear resize with half-pixel centres and edge clamping.
    public static func bilinearResize(_ src: RGBPlanes, outWidth: Int, outHeight: Int) -> [Double] {
        let srcPlane = src.width * src.height
        let dstPlane = outWidth * outHeight
        var out = [Double](repeating: 0.0, count: 3 * dstPlane)

        let sx = Double(src.width) / Double(outWidth)
        let sy = Double(src.height) / Double(outHeight)

        var xs0 = [Int](repeating: 0, count: outWidth)
        var xs1 = [Int](repeating: 0, count: outWidth)
        var wx = [Double](repeating: 0.0, count: outWidth)

        let maxSrcX = Double(src.width - 1)
        let maxSrcY = Double(src.height - 1)

        for ox in 0..<outWidth {
            let fx = min(max((Double(ox) + 0.5) * sx - 0.5, 0.0), maxSrcX)
            let x0 = Int(floor(fx))
            xs0[ox] = x0
            xs1[ox] = min(x0 + 1, src.width - 1)
            wx[ox] = fx - Double(x0)
        }

        src.planes.withUnsafeBufferPointer { sPtr in
            out.withUnsafeMutableBufferPointer { dPtr in
                for c in 0..<3 {
                    let sOff = c * srcPlane
                    let dOff = c * dstPlane
                    for oy in 0..<outHeight {
                        let fy = min(max((Double(oy) + 0.5) * sy - 0.5, 0.0), maxSrcY)
                        let y0 = Int(floor(fy))
                        let y1 = min(y0 + 1, src.height - 1)
                        let wy = fy - Double(y0)
                        let r0 = sOff + y0 * src.width
                        let r1 = sOff + y1 * src.width
                        let outRow = dOff + oy * outWidth
                        for ox in 0..<outWidth {
                            let x0 = xs0[ox]
                            let x1 = xs1[ox]
                            let a = sPtr[r0 + x0]
                            let b = sPtr[r0 + x1]
                            let cc = sPtr[r1 + x0]
                            let d = sPtr[r1 + x1]
                            let w = wx[ox]
                            let top = a + (b - a) * w
                            let bottom = cc + (d - cc) * w
                            dPtr[outRow + ox] = top + (bottom - top) * wy
                        }
                    }
                }
            }
        }
        return out
    }

    /// Full pipeline: crop -> box prefilter -> bilinear resize -> `[0, 1]` scale -> normalise.
    /// Returns a contiguous float32 tensor in NCHW layout `[1, 3, spec.height, spec.width]`.
    public static func preprocess(
        _ image: RGBAImage,
        crop: CropRect,
        spec: PreprocessSpec
    ) throws -> [Float] {
        try validateSpec(spec)
        let cropped = try cropRGB(image, crop: crop)
        let filtered = boxDownsample(cropped, outWidth: spec.width, outHeight: spec.height)
        let resized = bilinearResize(filtered, outWidth: spec.width, outHeight: spec.height)
        let plane = spec.width * spec.height
        var out = [Float](repeating: 0.0, count: 3 * plane)

        resized.withUnsafeBufferPointer { rPtr in
            out.withUnsafeMutableBufferPointer { oPtr in
                for c in 0..<3 {
                    let mean = spec.mean[c]
                    let std = spec.std[c]
                    let offset = c * plane
                    for i in 0..<plane {
                        let normalized = (rPtr[offset + i] / 255.0 - mean) / std
                        let value = Float(normalized)
                        oPtr[offset + i] = value
                    }
                }
            }
        }

        guard out.allSatisfy(\.isFinite) else {
            throw PreprocessError.nonFiniteOutput
        }
        return out
    }

    /// Deterministic synthetic test pattern matching `web/src/inference/preprocess.ts::goldenPattern`
    /// and `ml/ripecheck_ml/preprocess.py::golden_pattern`. Not a photo of anything.
    public static func goldenPattern(width: Int, height: Int) -> RGBAImage {
        var data = [UInt8](repeating: 0, count: width * height * 4)
        for y in 0..<height {
            for x in 0..<width {
                let i = (y * width + x) * 4
                data[i] = UInt8((x * 7 + y * 3) % 256)
                data[i + 1] = UInt8((x * y) % 256)
                data[i + 2] = UInt8((x + 2 * y) % 256)
                data[i + 3] = 255
            }
        }
        return RGBAImage(width: width, height: height, data: data)
    }
}

// MARK: - Photo-quality heuristics (matching web/src/capture/quality.ts + framing/resolution checks)

public enum QualityIssue: String, Codable, CaseIterable, Sendable {
    case tooDark = "too-dark"
    case tooBright = "too-bright"
    case lowResolution = "low-resolution"
    case lowDetail = "low-detail"
    case blurry = "blurry"
    case offCentre = "off-centre"

    public var shortGuidance: String {
        switch self {
        case .tooDark:
            return "Too dark — find more light"
        case .tooBright:
            return "Too bright — avoid glare"
        case .lowResolution:
            return "Move closer — crop is low resolution"
        case .lowDetail:
            return "Point the square at one avocado"
        case .blurry:
            return "Hold still"
        case .offCentre:
            return "Centre the avocado inside the square"
        }
    }

    public var longGuidance: String {
        switch self {
        case .tooDark:
            return "The photo is too dark to judge colour. Move to brighter light (avoid your own shadow) and try again."
        case .tooBright:
            return "Part of the fruit is washed out by glare. Tilt the avocado or step away from the direct light and try again."
        case .lowResolution:
            return "The cropped area is too small to preserve skin detail. Move closer so one avocado fills most of the square."
        case .lowDetail:
            return "There isn't enough in the square to analyse. Fill it with one avocado."
        case .blurry:
            return "The photo looks blurry. Hold the phone still for a moment; more light also helps the camera focus."
        case .offCentre:
            return "The subject sits near the edge of the square. Centre one avocado inside the guide and try again."
        }
    }
}

public struct QualityMetrics: Equatable, Codable, Sendable {
    /// Mean Rec. 601 luma in `0...255`.
    public let luma: Double
    /// Share of near-white pixels (`> 250`) in `0...1`.
    public let clipped: Double
    /// Luma standard deviation — overall detail/contrast.
    public let contrast: Double
    /// Variance of the 4-neighbour Laplacian — local sharpness.
    public let sharpness: Double
    /// Short side of the analysed crop in source pixels.
    public let resolutionPx: Int
    /// Share of local detail/contrast energy concentrated in the central 60% of the square (`0...1`).
    public let centerFocusRatio: Double

    public init(
        luma: Double,
        clipped: Double,
        contrast: Double,
        sharpness: Double,
        resolutionPx: Int,
        centerFocusRatio: Double
    ) {
        self.luma = luma
        self.clipped = clipped
        self.contrast = contrast
        self.sharpness = sharpness
        self.resolutionPx = resolutionPx
        self.centerFocusRatio = centerFocusRatio
    }
}

public struct QualityResult: Equatable, Codable, Sendable {
    public let issue: QualityIssue?
    public let metrics: QualityMetrics

    public init(issue: QualityIssue?, metrics: QualityMetrics) {
        self.issue = issue
        self.metrics = metrics
    }
}

public enum QualityThresholds {
    /// Grid size matching `web/src/capture/quality.ts`.
    public static let grid: Int = 96
    public static let minLuma: Double = 45.0
    public static let maxLuma: Double = 215.0
    public static let maxClipped: Double = 0.25
    public static let minContrast: Double = 6.0
    public static let minSharpness: Double = 12.0
    /// Minimum crop short side (half of 224 px model input) before warning about resolution.
    public static let minResolutionPx: Int = 112
    /// Minimum share of Laplacian + deviation energy inside the inner 60% region.
    public static let minCenterFocusRatio: Double = 0.18
}

public enum PhotoQuality {
    /// Box-averages the crop into a `grid x grid` Rec. 601 luma grid (`0...255`), matching `web/src/capture/quality.ts`.
    public static func downscaleLuma(
        _ image: RGBAImage,
        crop: CropRect,
        grid: Int = QualityThresholds.grid
    ) -> [Double] {
        var out = [Double](repeating: 0.0, count: grid * grid)
        let cell = Double(crop.width) / Double(grid)
        let imgW = image.width
        let imgH = image.height

        image.data.withUnsafeBufferPointer { ptr in
            for gy in 0..<grid {
                let y0 = crop.y + Int(floor(Double(gy) * cell))
                let y1 = max(y0 + 1, crop.y + Int(floor(Double(gy + 1) * cell)))
                for gx in 0..<grid {
                    let x0 = crop.x + Int(floor(Double(gx) * cell))
                    let x1 = max(x0 + 1, crop.x + Int(floor(Double(gx + 1) * cell)))
                    var sum = 0.0
                    var count = 0
                    let endY = min(y1, imgH)
                    let endX = min(x1, imgW)
                    if y0 < endY && x0 < endX {
                        for y in y0..<endY {
                            var idx = (y * imgW + x0) * 4
                            for _ in x0..<endX {
                                let r = Double(ptr[idx])
                                let g = Double(ptr[idx + 1])
                                let b = Double(ptr[idx + 2])
                                sum += 0.299 * r + 0.587 * g + 0.114 * b
                                count += 1
                                idx += 4
                            }
                        }
                    }
                    out[gy * grid + gx] = count > 0 ? sum / Double(count) : 0.0
                }
            }
        }
        return out
    }

    public static func measure(_ image: RGBAImage, crop: CropRect) -> QualityMetrics {
        let grid = max(8, min(QualityThresholds.grid, crop.width, crop.height))
        let lumaGrid = downscaleLuma(image, crop: crop, grid: grid)
        let n = lumaGrid.count

        var sum = 0.0
        var clipped = 0
        for v in lumaGrid {
            sum += v
            if v > 250.0 {
                clipped += 1
            }
        }
        let luma = sum / Double(n)

        var varSum = 0.0
        for v in lumaGrid {
            let diff = v - luma
            varSum += diff * diff
        }
        let contrast = sqrt(varSum / Double(n))

        var lapSum = 0.0
        var lapSq = 0.0
        var lapCount = 0

        // Inner 60% framing window (`[0.2, 0.8]` along both axes) to detect off-centre subjects.
        let innerMin = Int(Double(grid) * 0.2)
        let innerMax = Int(Double(grid) * 0.8)
        var innerEnergy = 0.0
        var totalEnergy = 0.0

        for y in 1..<(grid - 1) {
            for x in 1..<(grid - 1) {
                let i = y * grid + x
                let lap = lumaGrid[i - 1] + lumaGrid[i + 1] + lumaGrid[i - grid] + lumaGrid[i + grid] - 4.0 * lumaGrid[i]
                lapSum += lap
                lapSq += lap * lap
                lapCount += 1

                let deviation = abs(lumaGrid[i] - luma)
                let energy = abs(lap) + deviation * 0.5
                totalEnergy += energy
                if x >= innerMin && x < innerMax && y >= innerMin && y < innerMax {
                    innerEnergy += energy
                }
            }
        }

        let lapMean = lapCount > 0 ? lapSum / Double(lapCount) : 0.0
        let sharpness = lapCount > 0 ? (lapSq / Double(lapCount) - lapMean * lapMean) : 0.0
        let centerFocusRatio = totalEnergy > 1e-6 ? (innerEnergy / totalEnergy) : 1.0

        return QualityMetrics(
            luma: luma,
            clipped: Double(clipped) / Double(n),
            contrast: contrast,
            sharpness: sharpness,
            resolutionPx: min(crop.width, crop.height),
            centerFocusRatio: centerFocusRatio
        )
    }

    public static func classify(
        _ metrics: QualityMetrics,
        checkResolutionAndFraming: Bool = true
    ) -> QualityIssue? {
        if metrics.luma < QualityThresholds.minLuma {
            return .tooDark
        }
        if metrics.luma > QualityThresholds.maxLuma || metrics.clipped > QualityThresholds.maxClipped {
            return .tooBright
        }
        if checkResolutionAndFraming && metrics.resolutionPx < QualityThresholds.minResolutionPx {
            return .lowResolution
        }
        if metrics.contrast < QualityThresholds.minContrast {
            return .lowDetail
        }
        if metrics.sharpness < QualityThresholds.minSharpness {
            return .blurry
        }
        if checkResolutionAndFraming && metrics.centerFocusRatio < QualityThresholds.minCenterFocusRatio {
            return .offCentre
        }
        return nil
    }

    public static func assess(
        _ image: RGBAImage,
        crop: CropRect,
        checkResolutionAndFraming: Bool = true
    ) -> QualityResult {
        let metrics = measure(image, crop: crop)
        return QualityResult(
            issue: classify(metrics, checkResolutionAndFraming: checkResolutionAndFraming),
            metrics: metrics
        )
    }
}
