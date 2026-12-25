import Foundation

public enum ProceduralSampleId: String, Codable, CaseIterable, Identifiable, Sendable {
    case firm
    case breaking
    case ripe
    case overripe
    case dimOffCentre = "dim-off-centre"

    public var id: String { rawValue }
}

public struct ProceduralSampleSpec: Equatable, Identifiable, Sendable {
    public let id: ProceduralSampleId
    public let title: String
    /// What the drawing was generated to depict — never a model prediction.
    public let drawnAs: String
    public let hint: String
    public let skinGreen: (Double, Double, Double)
    public let skinDark: (Double, Double, Double)
    public let mottle: Double
    public let gloss: Double
    public let bump: Double
    public let wrinkle: Double
    public let cx: Double
    public let cy: Double
    public let scale: Double
    public let tilt: (Double, Double)
    public let exposure: Double
    public let cast: (Double, Double, Double)
    public let noise: Double
    public let seed: Int32

    public static func == (lhs: ProceduralSampleSpec, rhs: ProceduralSampleSpec) -> Bool {
        lhs.id == rhs.id
    }
}

/// Deterministic procedural avocado illustrations ported from `web/src/samples/procedural.ts`.
/// These are computer-generated drawings, not photos, and never training or evaluation evidence.
public enum ProceduralSamples {
    public static let defaultSize = PixelSize(width: 600, height: 800)

    public static let all: [ProceduralSampleSpec] = [
        ProceduralSampleSpec(
            id: .firm,
            title: "Firm",
            drawnAs: "Firm, stage 1 of 4 (unripe)",
            hint: "Bright green and glossy",
            skinGreen: (86, 136, 50),
            skinDark: (56, 92, 36),
            mottle: 0.04,
            gloss: 0.55,
            bump: 1.0,
            wrinkle: 0.0,
            cx: 0.5,
            cy: 0.5,
            scale: 0.6,
            tilt: (1.0, -0.12),
            exposure: 1.0,
            cast: (1.0, 1.0, 1.0),
            noise: 0.012,
            seed: 11
        ),
        ProceduralSampleSpec(
            id: .breaking,
            title: "Breaking",
            drawnAs: "Breaking, stage 2 of 4 (almost ready)",
            hint: "Green with dark patches",
            skinGreen: (80, 122, 46),
            skinDark: (66, 44, 50),
            mottle: 0.45,
            gloss: 0.4,
            bump: 1.0,
            wrinkle: 0.0,
            cx: 0.5,
            cy: 0.5,
            scale: 0.6,
            tilt: (1.0, 0.1),
            exposure: 1.0,
            cast: (1.0, 1.0, 1.0),
            noise: 0.012,
            seed: 23
        ),
        ProceduralSampleSpec(
            id: .ripe,
            title: "Ripe",
            drawnAs: "Ripe, stage 3 of 4 (ready to eat)",
            hint: "Dark purple, a little gloss",
            skinGreen: (70, 88, 42),
            skinDark: (50, 33, 38),
            mottle: 0.86,
            gloss: 0.24,
            bump: 1.0,
            wrinkle: 0.0,
            cx: 0.5,
            cy: 0.5,
            scale: 0.6,
            tilt: (1.0, -0.05),
            exposure: 1.0,
            cast: (1.0, 1.0, 1.0),
            noise: 0.012,
            seed: 37
        ),
        ProceduralSampleSpec(
            id: .overripe,
            title: "Overripe",
            drawnAs: "Overripe, stage 4 of 4 (past its best)",
            hint: "Near black, dull and wrinkled",
            skinGreen: (46, 38, 32),
            skinDark: (30, 23, 25),
            mottle: 1.0,
            gloss: 0.05,
            bump: 0.8,
            wrinkle: 1.0,
            cx: 0.5,
            cy: 0.5,
            scale: 0.6,
            tilt: (1.0, 0.14),
            exposure: 1.0,
            cast: (1.0, 1.0, 1.0),
            noise: 0.012,
            seed: 41
        ),
        ProceduralSampleSpec(
            id: .dimOffCentre,
            title: "Dim & off-centre",
            drawnAs: "Ripe, stage 3 of 4, in a badly lit, badly framed drawing",
            hint: "Too dark, fruit outside the square",
            skinGreen: (70, 88, 42),
            skinDark: (50, 33, 38),
            mottle: 0.8,
            gloss: 0.24,
            bump: 1.0,
            wrinkle: 0.0,
            cx: 0.76,
            cy: 0.7,
            scale: 0.46,
            tilt: (1.0, 0.3),
            exposure: 0.24,
            cast: (1.18, 0.96, 0.66),
            noise: 0.03,
            seed: 53
        ),
    ]

    public static func spec(for id: ProceduralSampleId) -> ProceduralSampleSpec {
        all.first { $0.id == id }!
    }

    private static let light: (Double, Double, Double) = normalize3(-0.45, -0.6, 0.66)
    private static let halfVec: (Double, Double, Double) = normalize3(light.0, light.1, light.2 + 1.0)

    public static func render(
        _ spec: ProceduralSampleSpec,
        width: Int = defaultSize.width,
        height: Int = defaultSize.height
    ) -> RGBAImage {
        var out = [UInt8](repeating: 0, count: width * height * 4)
        let rScale = Double(min(width, height)) * spec.scale
        let cx = Double(width) * spec.cx
        let cy = Double(height) * spec.cy
        let tl = sqrt(spec.tilt.0 * spec.tilt.0 + spec.tilt.1 * spec.tilt.1)
        let cosT = spec.tilt.0 / tl
        let sinT = spec.tilt.1 / tl
        let detail = clamp01((rScale - 30.0) / 170.0)
        let eps = 0.002

        for py in 0..<height {
            let v = (Double(py) + 0.5) / Double(height)
            for px in 0..<width {
                let u = (Double(px) + 0.5) / Double(width)
                let linen = (valueNoise(Double(px) * 0.35, Double(py) * 0.05, spec.seed &+ 90) - 0.5) * 6.0
                let vignette = 1.0 - 0.18 * ((u - 0.5) * (u - 0.5) + (v - 0.45) * (v - 0.45)) * 4.0
                var r = (238.0 - 26.0 * v + linen) * vignette
                var g = (231.0 - 30.0 * v + linen) * vignette
                var b = (216.0 - 36.0 * v + linen * 0.8) * vignette

                let dx = (Double(px) + 0.5 - cx) / rScale
                let dy = (Double(py) + 0.5 - cy) / rScale
                let x = dx * cosT + dy * sinT
                let y = -dx * sinT + dy * cosT

                let sx = (x - 0.05) / 0.48
                let sy = (y - 0.6) / 0.11
                let shadow = 1.0 - 0.38 * (1.0 - smooth(0.2, 1.0, sx * sx + sy * sy))
                r *= shadow
                g *= shadow
                b *= shadow

                let d = fruitDistance(x, y)
                let coverage = clamp01(0.5 - d * rScale)
                if coverage > 0.0 {
                    var gx = fruitDistance(x + eps, y) - fruitDistance(x - eps, y)
                    var gy = fruitDistance(x, y + eps) - fruitDistance(x, y - eps)
                    let gl = sqrt(gx * gx + gy * gy)
                    if gl > 0 {
                        gx /= gl
                        gy /= gl
                    }
                    let s = clamp01(1.0 + d / 0.38)
                    var nx = gx * s
                    var ny = gy * s
                    var nz = sqrt(max(0.0, 1.0 - s * s))

                    let f = 31.0
                    let (pebbleHeight, pgx, pgy) = pebble((0.8 * x - 0.6 * y) * f, (0.6 * x + 0.8 * y) * f, spec.seed)
                    let bumpK = 0.24 * spec.bump * detail
                    nx -= (0.8 * pgx + 0.6 * pgy) * bumpK
                    ny -= (-0.6 * pgx + 0.8 * pgy) * bumpK

                    var crease = 0.0
                    if spec.wrinkle > 0.0 {
                        let ridge = 1.0 - abs(2.0 * valueNoise(x * 5.0 + y * 2.0, y * 9.0, spec.seed &+ 5) - 1.0)
                        crease = spec.wrinkle * detail * ridge * ridge * ridge * 0.35
                        let ddx = (x - 0.12) / 0.2
                        let ddy = (y - 0.12) / 0.17
                        crease += spec.wrinkle * 0.3 * (1.0 - smooth(0.2, 1.0, ddx * ddx + ddy * ddy))
                    }
                    let nl = sqrt(nx * nx + ny * ny + nz * nz)
                    nx /= nl
                    ny /= nl
                    nz /= nl

                    let m = fbm(x * 4.6 + 7.0, y * 4.6 + 3.0, spec.seed &+ 11) * 0.75
                        + fbm(x * 11.0 + 2.0, y * 11.0 + 5.0, spec.seed &+ 13) * 0.25
                    let darkShare: Double
                    if spec.mottle >= 1.0 {
                        darkShare = 1.0
                    } else {
                        let edge = 1.02 - spec.mottle * 1.1
                        darkShare = smooth(edge - 0.05, edge + 0.05, m)
                    }
                    let speck = (pebbleHeight - 0.35) * 0.2 * detail
                    var fr = spec.skinGreen.0 + (spec.skinDark.0 - spec.skinGreen.0) * darkShare
                    var fg = spec.skinGreen.1 + (spec.skinDark.1 - spec.skinGreen.1) * darkShare
                    var fb = spec.skinGreen.2 + (spec.skinDark.2 - spec.skinGreen.2) * darkShare

                    let sdx = x
                    let sdy = y + 0.53
                    if sdx * sdx + sdy * sdy < 0.045 * 0.045 {
                        fr = 104.0
                        fg = 78.0
                        fb = 50.0
                    }

                    let lambert = max(0.0, nx * light.0 + ny * light.1 + nz * light.2)
                    let lightFactor = (0.34 + 0.8 * lambert) * (1.0 + speck) * (1.0 - crease)
                    let h1 = max(0.0, nx * halfVec.0 + ny * halfVec.1 + nz * halfVec.2)
                    let h2 = h1 * h1
                    let h4 = h2 * h2
                    let h8 = h4 * h4
                    let h16 = h8 * h8
                    let specular = spec.gloss * h16 * h16 * 230.0 * (1.0 - crease)
                    fr = fr * lightFactor + specular
                    fg = fg * lightFactor + specular
                    fb = fb * lightFactor + specular

                    r += (fr - r) * coverage
                    g += (fg - g) * coverage
                    b += (fb - b) * coverage
                }

                let grain = (hash(Int32(px), Int32(py), spec.seed &+ 7) - 0.5) * 2.0 * spec.noise * 255.0
                let i = (py * width + px) * 4
                out[i] = clampByte(r * spec.exposure * spec.cast.0 + grain)
                out[i + 1] = clampByte(g * spec.exposure * spec.cast.1 + grain)
                out[i + 2] = clampByte(b * spec.exposure * spec.cast.2 + grain)
                out[i + 3] = 255
            }
        }
        return RGBAImage(width: width, height: height, data: out)
    }

    private static func hash(_ ix: Int32, _ iy: Int32, _ seed: Int32) -> Double {
        var h = (ix &* 0x27d4eb2d) ^ (iy &* 0x165667b1) ^ (seed &* Int32(bitPattern: 0x9e3779b1))
        h = (h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 15)) &* Int32(bitPattern: 0x85ebca6b)
        h = (h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 13)) &* Int32(bitPattern: 0xc2b2ae35)
        let u = UInt32(bitPattern: h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 16))
        return Double(u) / 4294967296.0
    }

    private static func valueNoise(_ x: Double, _ y: Double, _ seed: Int32) -> Double {
        let ix = Int32(floor(x))
        let iy = Int32(floor(y))
        let fx = x - Double(ix)
        let fy = y - Double(iy)
        let sx = fx * fx * (3.0 - 2.0 * fx)
        let sy = fy * fy * (3.0 - 2.0 * fy)
        let a = hash(ix, iy, seed)
        let b = hash(ix &+ 1, iy, seed)
        let c = hash(ix, iy &+ 1, seed)
        let d = hash(ix &+ 1, iy &+ 1, seed)
        let top = a + (b - a) * sx
        return top + (c + (d - c) * sx - top) * sy
    }

    private static func fbm(_ x: Double, _ y: Double, _ seed: Int32) -> Double {
        let x2 = 0.8 * x - 0.6 * y
        let y2 = 0.6 * x + 0.8 * y
        let x3 = 0.8 * x2 - 0.6 * y2
        let y3 = 0.6 * x2 + 0.8 * y2
        return (valueNoise(x, y, seed) * 4.0
            + valueNoise(x2 * 2.03, y2 * 2.03, seed &+ 1) * 2.0
            + valueNoise(x3 * 4.11, y3 * 4.11, seed &+ 2)) / 7.0
    }

    private static func pebble(_ x: Double, _ y: Double, _ seed: Int32) -> (Double, Double, Double) {
        let ix = Int32(floor(x))
        let iy = Int32(floor(y))
        var best = 9.0
        var bx = 0.0
        var by = 0.0
        for oy in Int32(-1)...Int32(1) {
            for ox in Int32(-1)...Int32(1) {
                let cx = ix &+ ox
                let cy = iy &+ oy
                let dx = x - (Double(cx) + 0.15 + 0.7 * hash(cx, cy, seed))
                let dy = y - (Double(cy) + 0.15 + 0.7 * hash(cx, cy, seed &+ 101))
                let d2 = dx * dx + dy * dy
                if d2 < best {
                    best = d2
                    bx = dx
                    by = dy
                }
            }
        }
        let r2 = 0.42
        if best >= r2 { return (0.0, 0.0, 0.0) }
        return (1.0 - best / r2, (-2.0 * bx) / r2, (-2.0 * by) / r2)
    }

    private static func fruitDistance(_ x: Double, _ y: Double) -> Double {
        let d1 = sqrt(x * x + (y - 0.17) * (y - 0.17)) - 0.42
        let d2 = sqrt(x * x + (y + 0.28) * (y + 0.28)) - 0.27
        let k = 0.18
        let h = clamp01(0.5 + (0.5 * (d2 - d1)) / k)
        return d2 + (d1 - d2) * h - k * h * (1.0 - h)
    }

    private static func clamp01(_ v: Double) -> Double {
        min(max(v, 0.0), 1.0)
    }

    private static func smooth(_ e0: Double, _ e1: Double, _ v: Double) -> Double {
        let t = clamp01((v - e0) / (e1 - e0))
        return t * t * (3.0 - 2.0 * t)
    }

    private static func normalize3(_ x: Double, _ y: Double, _ z: Double) -> (Double, Double, Double) {
        let n = sqrt(x * x + y * y + z * z)
        return (x / n, y / n, z / n)
    }

    private static func clampByte(_ value: Double) -> UInt8 {
        let rounded = value.rounded()
        if rounded <= 0 { return 0 }
        if rounded >= 255 { return 255 }
        return UInt8(rounded)
    }
}
