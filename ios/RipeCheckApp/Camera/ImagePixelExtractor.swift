import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import RipeCheckCore
import UIKit
import UniformTypeIdentifiers

/// Converts `UIImage` / `CVPixelBuffer` frames into canonical upright 8-bit sRGB `RGBAImage`
/// buffers matching `ripecheck-preprocess-v1` (ICC converted to 8-bit sRGB, EXIF orientation
/// applied once, opaque alpha ignored), and encodes metadata-stripped upright sRGB JPEGs.
enum ImagePixelExtractor {
    private static let srgbColorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    /// Applies EXIF orientation once and converts into an 8-bit sRGB RGBA buffer (alpha 255).
    static func extractRGBA(from image: UIImage) -> RGBAImage? {
        let upright = normalizeOrientation(image)
        guard let cgImage = upright.cgImage else { return nil }
        return extractRGBA(from: cgImage)
    }

    static func extractRGBA(from cgImage: CGImage) -> RGBAImage? {
        let width = cgImage.width
        let height = cgImage.height
        guard width > 0, height > 0 else { return nil }

        let bytesPerRow = width * 4
        var buffer = [UInt8](repeating: 255, count: bytesPerRow * height)
        let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue

        let rendered: Bool = buffer.withUnsafeMutableBytes { rawPtr in
            guard let baseAddress = rawPtr.baseAddress,
                  let ctx = CGContext(
                      data: baseAddress,
                      width: width,
                      height: height,
                      bitsPerComponent: 8,
                      bytesPerRow: bytesPerRow,
                      space: srgbColorSpace,
                      bitmapInfo: bitmapInfo
                  ) else {
                return false
            }
            ctx.interpolationQuality = .none
            ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }

        guard rendered else { return nil }
        for i in stride(from: 3, to: buffer.count, by: 4) {
            buffer[i] = 255
        }
        return RGBAImage(width: width, height: height, data: buffer)
    }

    /// Converts a `kCVPixelFormatType_32BGRA` camera video buffer into an 8-bit sRGB `RGBAImage`.
    static func extractRGBA(from pixelBuffer: CVPixelBuffer) -> RGBAImage? {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        guard width > 0, height > 0, let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) else {
            return nil
        }

        let src = baseAddress.assumingMemoryBound(to: UInt8.self)
        var rgba = [UInt8](repeating: 255, count: width * height * 4)
        rgba.withUnsafeMutableBufferPointer { dst in
            for y in 0..<height {
                let srcRow = src.advanced(by: y * bytesPerRow)
                let dstRow = y * width * 4
                for x in 0..<width {
                    let sIdx = x * 4
                    let dIdx = dstRow + x * 4
                    dst[dIdx] = srcRow[sIdx + 2]
                    dst[dIdx + 1] = srcRow[sIdx + 1]
                    dst[dIdx + 2] = srcRow[sIdx]
                    dst[dIdx + 3] = 255
                }
            }
        }
        return RGBAImage(width: width, height: height, data: rgba)
    }

    static func makeUIImage(from rgba: RGBAImage) -> UIImage? {
        guard rgba.width > 0, rgba.height > 0,
              rgba.data.count == rgba.width * rgba.height * 4 else {
            return nil
        }
        let data = Data(rgba.data)
        guard let provider = CGDataProvider(data: data as CFData) else { return nil }
        let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
        guard let cgImage = CGImage(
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
        ) else {
            return nil
        }
        return UIImage(cgImage: cgImage, scale: 1.0, orientation: .up)
    }

    /// Encodes a clean upright 8-bit sRGB JPEG (quality 0.95) with ALL EXIF/GPS/IPTC/TIFF
    /// metadata and embedded thumbnails stripped.
    static func encodeUprightGPSStrippedJPEG(
        from image: UIImage,
        quality: CGFloat = 0.95
    ) -> (data: Data, size: PixelSize)? {
        guard let rgba = extractRGBA(from: image),
              let srgbImage = makeUIImage(from: rgba),
              let cgImage = srgbImage.cgImage else {
            return nil
        }

        let mutableData = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(
            mutableData,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            return nil
        }

        // Write ONLY quality + upright orientation + explicitly no embedded thumbnail;
        // omit GPS, EXIF, TIFF, IPTC dictionaries completely.
        let options: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: quality,
            kCGImagePropertyOrientation: CGImagePropertyOrientation.up.rawValue,
            kCGImageDestinationEmbedThumbnail: false,
        ]
        CGImageDestinationAddImage(dest, cgImage, options as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }

        return (
            data: mutableData as Data,
            size: PixelSize(width: cgImage.width, height: cgImage.height)
        )
    }

    static func normalizeOrientation(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up, image.cgImage != nil {
            return image
        }
        let pixelSize = CGSize(
            width: image.size.width * image.scale,
            height: image.size.height * image.scale
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: pixelSize, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: pixelSize))
        }
    }
}
