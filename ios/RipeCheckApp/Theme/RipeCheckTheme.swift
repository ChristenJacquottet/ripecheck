import SwiftUI
import UIKit

/// Unified "Skin & Flesh" colour tokens, typography, and radii for RipeCheck iOS.
///
/// Light mode = Flesh (`paper` `#F8F7EE`, `card` `#FEFDF8`, `hass` `#2F5D34`).
/// Dark mode = Skin (`paper` `#0B100B`, `card` `#121912`, `hass` `#B3D270`).
/// The live camera viewfinder is always rendered on the Skin side regardless of system appearance;
/// sheets follow system appearance.
enum RipeCheckTheme {
    // MARK: - Dynamic Skin & Flesh Tokens

    /// Primary background: Light `#F8F7EE` / Dark `#0B100B`
    static let paper = adaptive(light: 0xF8F7EE, dark: 0x0B100B)
    /// Elevated card surface: Light `#FEFDF8` / Dark `#121912`
    static let card = adaptive(light: 0xFEFDF8, dark: 0x121912)
    /// Recessed control / input well: Light `#EFEEE4` / Dark `#1A231A`
    static let well = adaptive(light: 0xEFEEE4, dark: 0x1A231A)
    /// Primary text ink: Light `#1C3820` / Dark `#F0F1E7`
    static let ink = adaptive(light: 0x1C3820, dark: 0xF0F1E7)
    /// Primary CTA, links, PASS: Light `#2F5D34` / Dark `#B3D270`
    static let hass = adaptive(light: 0x2F5D34, dark: 0xB3D270)
    /// High-contrast label on top of `hass` fills
    static let hassOnFill = adaptive(light: 0xFEFDF8, dark: 0x0B100B)
    /// Secondary text, captions, dashed refusal outline: Light `#566453` / Dark `#A5AB96`
    static let moss = adaptive(light: 0x566453, dark: 0xA5AB96)
    /// Hairline dividers and card borders: Light `#DFDFD0` / Dark `#283127`
    static let rule = adaptive(light: 0xDFDFD0, dark: 0x283127)
    /// Locked reticle & hold-steady progress bar: `#D7E893`
    static let flesh = hexColor(0xD7E893)
    /// "No model" / unavailable dot & overripe accent: Light `#7B4F30` / Dark `#C99A78`
    static let pit = adaptive(light: 0x7B4F30, dark: 0xC99A78)
    /// Provenance warning badge fill (`Simulated` & `Unvalidated`): Light `#FEEEC1` / Dark `#3A2E12`
    static let tagBg = adaptive(light: 0xFEEEC1, dark: 0x3A2E12)
    /// Provenance warning badge text & border: Light `#6C4302` / Dark `#F3D58A`
    static let tagFg = adaptive(light: 0x6C4302, dark: 0xF3D58A)
    /// Destructive / failure accent: Light `#AF2C1F` / Dark `#F0836F`
    static let fail = adaptive(light: 0xAF2C1F, dark: 0xF0836F)

    // MARK: - Skin-Side Fixed Viewfinder Tokens (always dark regardless of system appearance)

    static let skinPaper = hexColor(0x0B100B)
    static let skinCard = hexColor(0x121912)
    static let skinInk = hexColor(0xF0F1E7)
    static let skinPit = hexColor(0xC99A78)
    static let skinTagBg = hexColor(0x3A2E12)
    static let skinTagFg = hexColor(0xF3D58A)
    /// Dark-surface Hass accent (`#B3D270`) for Skin-side viewfinder chrome.
    static let skinHass = hexColor(0xB3D270)
    /// Light-surface Hass accent (`#2F5D34`) for high-contrast indicator dots on white pills.
    static let hassOnWhitePill = hexColor(0x2F5D34)
    /// Dark-surface failure accent (`#F0836F`) for Skin-side error badges.
    static let skinFail = hexColor(0xF0836F)

    // MARK: - Corner Radii (4pt grid, continuous)

    static let radiusSheet: CGFloat = 28
    static let radiusCard: CGFloat = 20
    static let radiusControl: CGFloat = 12
    static let minTouchTarget: CGFloat = 44

    // MARK: - Typography (Bundled OFL Fraunces display with Dynamic Type, SF Pro body, SF Mono numbers)

    static func display(_ size: CGFloat = 24, relativeTo textStyle: Font.TextStyle = .title2) -> Font {
        Font.custom("Fraunces", size: size, relativeTo: textStyle).weight(.semibold)
    }

    static let displayHero = display(34, relativeTo: .largeTitle)
    static let displayTitle = display(24, relativeTo: .title2)
    static let displaySection = display(20, relativeTo: .title3)

    static func mono(_ size: CGFloat = 12, weight: Font.Weight = .medium) -> Font {
        .system(size: size, weight: weight, design: .monospaced)
    }

    /// Shared badge typography (11pt semibold, uppercase, 0.8 tracking, Dynamic Type scaled).
    struct BadgeTypographyModifier: ViewModifier {
        @ScaledMetric(relativeTo: .caption2) private var size: CGFloat = 11

        func body(content: Content) -> some View {
            content
                .font(.system(size: size, weight: .semibold))
                .textCase(.uppercase)
                .tracking(0.8)
        }
    }

    static let badgeTypography = BadgeTypographyModifier()

    // MARK: - Helpers

    private static func hexColor(_ hex: UInt32) -> Color {
        Color(uiColor(hex))
    }

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .dark ? uiColor(dark) : uiColor(light)
        })
    }

    private static func uiColor(_ hex: UInt32) -> UIColor {
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }
}
