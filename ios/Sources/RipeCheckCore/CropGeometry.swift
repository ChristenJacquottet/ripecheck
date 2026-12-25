import Foundation

/// Integer crop rectangle in source pixel coordinates.
/// Matches `web/src/crop/geometry.ts` so display scaling never leaks into what the model sees.
public struct CropRect: Equatable, Hashable, Codable, Sendable {
    public var x: Int
    public var y: Int
    public var width: Int
    public var height: Int

    public init(x: Int, y: Int, width: Int, height: Int) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public var isSquare: Bool { width == height }
}

/// Positive integer dimensions in source pixels.
public struct PixelSize: Equatable, Hashable, Codable, Sendable {
    public var width: Int
    public var height: Int

    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

/// Floating-point container dimensions (e.g., viewfinder viewport size in points).
public struct ViewportSize: Equatable, Hashable, Sendable {
    public var width: Double
    public var height: Double

    public init(width: Double, height: Double) {
        self.width = width
        self.height = height
    }
}

/// Floating-point rectangle in viewfinder display points (top-left origin).
public struct ViewportRect: Equatable, Hashable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

/// Normalized `[0, 1]` point with top-left origin.
public struct NormalizedPoint: Equatable, Hashable, Codable, Sendable {
    public var x: Double
    public var y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }

    public static let center = NormalizedPoint(x: 0.5, y: 0.5)
}

/// Normalized `[0, 1]` rectangle with top-left origin.
public struct NormalizedRect: Equatable, Hashable, Codable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public var center: NormalizedPoint {
        NormalizedPoint(x: x + width * 0.5, y: y + height * 0.5)
    }

    public var area: Double {
        max(0.0, width) * max(0.0, height)
    }

    /// Converts a Vision bottom-left normalized bounding box into top-left normalized space.
    public static func fromVisionBottomLeft(x: Double, y: Double, width: Double, height: Double) -> NormalizedRect {
        NormalizedRect(x: x, y: 1.0 - (y + height), width: width, height: height)
    }
}

public enum CropGeometryError: Error, Equatable, LocalizedError {
    case invalidSize(String)

    public var errorDescription: String? {
        switch self {
        case .invalidSize(let message):
            return message
        }
    }
}

public enum CropGeometry {
    public static let minCropPx: Int = 32

    /// Largest centred square scaled by `fraction` (default crop and "Reset crop").
    public static func defaultCrop(source: PixelSize, fraction: Double = 0.8) throws -> CropRect {
        try assertPositiveSize(source)
        let shortSide = min(source.width, source.height)
        let scaled = Int((Double(shortSide) * fraction).rounded())
        let side = max(min(minCropPx, shortSide), scaled)
        return CropRect(
            x: (source.width - side) / 2,
            y: (source.height - side) / 2,
            width: side,
            height: side
        )
    }

    /// Square crop clamped inside `source` with integer coordinates.
    public static func clampSquareCrop(_ crop: CropRect, source: PixelSize) throws -> CropRect {
        try assertPositiveSize(source)
        let maxSide = min(source.width, source.height)
        let minSide = min(minCropPx, maxSide)
        let rawSide = min(crop.width, crop.height)
        let side = min(max(rawSide, minSide), maxSide)
        let x = min(max(crop.x, 0), source.width - side)
        let y = min(max(crop.y, 0), source.height - side)
        return CropRect(x: x, y: y, width: side, height: side)
    }

    /// Maps a centred square reticle over an aspect-fill (`resizeAspectFill` / `object-fit: cover`)
    /// video preview back to source pixels of the camera frame.
    public static func coverReticleToSource(
        container: ViewportSize,
        frame: PixelSize,
        fraction: Double
    ) throws -> CropRect {
        guard container.width > 0, container.height > 0, container.width.isFinite, container.height.isFinite else {
            throw CropGeometryError.invalidSize("container size must be positive and finite")
        }
        try assertPositiveSize(frame)
        let scale = max(container.width / Double(frame.width), container.height / Double(frame.height))
        let sideDisplay = min(container.width, container.height) * fraction
        let sideDouble = sideDisplay / scale
        let cx = Double(frame.width) / 2.0
        let cy = Double(frame.height) / 2.0
        let maxSide = min(frame.width, frame.height)
        let minSide = min(minCropPx, maxSide)
        let side = Int(min(max(sideDouble, Double(minSide)), Double(maxSide)).rounded())
        let x = Int(min(max(cx - sideDouble / 2.0, 0.0), Double(frame.width - side)).rounded())
        let y = Int(min(max(cy - sideDouble / 2.0, 0.0), Double(frame.height - side)).rounded())
        return CropRect(x: x, y: y, width: side, height: side)
    }

    /// Maps a square reticle centred at `center` (normalized `[0, 1]` in display viewport coordinates,
    /// top-left origin) over an aspect-fill preview back to clamped source pixel coordinates.
    public static func coverPointReticleToSource(
        container: ViewportSize,
        frame: PixelSize,
        center: NormalizedPoint,
        fraction: Double
    ) throws -> CropRect {
        guard container.width > 0, container.height > 0, container.width.isFinite, container.height.isFinite else {
            throw CropGeometryError.invalidSize("container size must be positive and finite")
        }
        try assertPositiveSize(frame)
        let scale = max(container.width / Double(frame.width), container.height / Double(frame.height))
        let renderedWidth = Double(frame.width) * scale
        let renderedHeight = Double(frame.height) * scale
        let offsetX = (renderedWidth - container.width) * 0.5
        let offsetY = (renderedHeight - container.height) * 0.5

        let clampedCenterX = min(max(center.x, 0.0), 1.0)
        let clampedCenterY = min(max(center.y, 0.0), 1.0)
        let cx = (clampedCenterX * container.width + offsetX) / scale
        let cy = (clampedCenterY * container.height + offsetY) / scale

        let sideDisplay = min(container.width, container.height) * fraction
        let sideDouble = sideDisplay / scale
        let maxSide = min(frame.width, frame.height)
        let minSide = min(minCropPx, maxSide)
        let side = Int(min(max(sideDouble, Double(minSide)), Double(maxSide)).rounded())
        let x = Int(min(max(cx - sideDouble * 0.5, 0.0), Double(frame.width - side)).rounded())
        let y = Int(min(max(cy - sideDouble * 0.5, 0.0), Double(frame.height - side)).rounded())
        return CropRect(x: x, y: y, width: side, height: side)
    }

    /// Maps a source-pixel `CropRect` forward into display coordinates of an aspect-fill preview
    /// so the on-screen reticle mirrors the exact crop passed to `PreprocessV1`.
    public static func coverSourceCropToViewport(
        crop: CropRect,
        frame: PixelSize,
        container: ViewportSize
    ) throws -> ViewportRect {
        guard container.width > 0, container.height > 0, container.width.isFinite, container.height.isFinite else {
            throw CropGeometryError.invalidSize("container size must be positive and finite")
        }
        try assertPositiveSize(frame)
        let scale = max(container.width / Double(frame.width), container.height / Double(frame.height))
        let renderedWidth = Double(frame.width) * scale
        let renderedHeight = Double(frame.height) * scale
        let offsetX = (renderedWidth - container.width) * 0.5
        let offsetY = (renderedHeight - container.height) * 0.5

        return ViewportRect(
            x: Double(crop.x) * scale - offsetX,
            y: Double(crop.y) * scale - offsetY,
            width: Double(crop.width) * scale,
            height: Double(crop.height) * scale
        )
    }

    private static func assertPositiveSize(_ size: PixelSize) throws {
        guard size.width > 0, size.height > 0 else {
            throw CropGeometryError.invalidSize("size must be positive, got \(size.width)x\(size.height)")
        }
    }
}
