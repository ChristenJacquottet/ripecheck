import Foundation

/// Descriptive colour statistics of the cropped pixels, matching `web/src/inference/colorStats.ts`.
/// A measurement: not a classifier, not a confidence and not food advice.
public struct ColorReadout: Equatable, Codable, Sendable {
    /// Mean channel values in `0...255`.
    public let meanRed: Double
    public let meanGreen: Double
    public let meanBlue: Double
    /// Hue of the mean colour in degrees, `0..<360`.
    public let hue: Double
    /// HSV saturation of the mean colour in `0...1`.
    public let saturation: Double
    /// HSV value (brightness) of the mean colour in `0...1`.
    public let brightness: Double
    public let pixelCount: Int

    /// Same sentence as the web scanner's colour step.
    public var summary: String {
        "Mean hue \(Int(hue.rounded()))°, brightness \(Int((brightness * 100).rounded()))%. A measurement, not a verdict."
    }

    /// Samples the crop on a regular grid of at most about `maxSamples` pixels.
    /// Returns `nil` when the crop is empty or reaches outside the image.
    public static func measure(_ image: RGBAImage, crop: CropRect, maxSamples: Int = 40_000) -> ColorReadout? {
        guard crop.width > 0, crop.height > 0, crop.x >= 0, crop.y >= 0, maxSamples > 0,
              crop.x + crop.width <= image.width, crop.y + crop.height <= image.height,
              image.data.count >= image.width * image.height * 4 else {
            return nil
        }
        let step = max(1, Int((Double(crop.width * crop.height) / Double(maxSamples)).squareRoot()))
        var red = 0
        var green = 0
        var blue = 0
        var count = 0
        image.data.withUnsafeBufferPointer { pixels in
            for y in stride(from: crop.y, to: crop.y + crop.height, by: step) {
                for x in stride(from: crop.x, to: crop.x + crop.width, by: step) {
                    let i = (y * image.width + x) * 4
                    red += Int(pixels[i])
                    green += Int(pixels[i + 1])
                    blue += Int(pixels[i + 2])
                    count += 1
                }
            }
        }
        let r = Double(red) / Double(count)
        let g = Double(green) / Double(count)
        let b = Double(blue) / Double(count)
        let hsv = hsvComponents(r / 255.0, g / 255.0, b / 255.0)
        return ColorReadout(
            meanRed: r,
            meanGreen: g,
            meanBlue: b,
            hue: hsv.hue,
            saturation: hsv.saturation,
            brightness: hsv.brightness,
            pixelCount: count
        )
    }

    private static func hsvComponents(
        _ r: Double,
        _ g: Double,
        _ b: Double
    ) -> (hue: Double, saturation: Double, brightness: Double) {
        let maxValue = max(r, g, b)
        let delta = maxValue - min(r, g, b)
        var hue = 0.0
        if delta > 0 {
            if maxValue == r {
                hue = ((g - b) / delta).truncatingRemainder(dividingBy: 6.0)
            } else if maxValue == g {
                hue = (b - r) / delta + 2.0
            } else {
                hue = (r - g) / delta + 4.0
            }
            hue *= 60.0
            if hue < 0 { hue += 360.0 }
        }
        return (hue, maxValue == 0 ? 0 : delta / maxValue, maxValue)
    }
}

extension QualityIssue {
    /// Two or three words for the top of the result sheet. `longGuidance` says what to do about it.
    public var headline: String {
        switch self {
        case .tooDark: return "Too dark"
        case .tooBright: return "Too bright"
        case .lowResolution: return "Too far away"
        case .lowDetail: return "Not enough detail"
        case .blurry: return "Blurry photo"
        case .offCentre: return "Off-centre"
        }
    }
}

/// The photo-quality check in plain words. It leads the result sheet because it is the answer
/// RipeCheck can stand behind. It says nothing about ripeness, or about what the subject is.
public struct PhotoCheckSummary: Equatable, Sendable {
    public let headline: String
    public let advice: String
    /// One line per check that passed. Empty when the photo needs a retake.
    public let passedChecks: [String]

    public var passed: Bool { !passedChecks.isEmpty }

    public static func make(from quality: QualityResult) -> PhotoCheckSummary {
        if let issue = quality.issue {
            return PhotoCheckSummary(headline: issue.headline, advice: issue.longGuidance, passedChecks: [])
        }
        return PhotoCheckSummary(
            headline: "Clear photo",
            advice: "Bright, sharp and detailed enough to look at.",
            passedChecks: [
                "Enough light, no strong glare",
                "Sharp enough to show surface detail",
                "Close enough, with the subject near the centre",
            ]
        )
    }
}
