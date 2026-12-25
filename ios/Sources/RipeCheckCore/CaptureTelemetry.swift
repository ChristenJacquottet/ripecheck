import Foundation

/// Allowlisted camera capture telemetry (no GPS, no EXIF maker notes, no thumbnails).
/// Used for the live viewfinder HUD in both targets and stored alongside captures in Field Collector.
public struct CaptureEXIFTelemetry: Equatable, Hashable, Codable, Sendable {
    public let exposureEV: Double?
    public let exposureSeconds: Double?
    public let iso: Double?
    public let whiteBalanceKelvin: Double?
    /// Allowlisted white-balance mode (`"auto"`, `"locked"`, `"custom"`, `"unknown"`).
    public let wbMode: String?
    public let wbRed: Double?
    public let wbGreen: Double?
    public let wbBlue: Double?
    public let torchEnabled: Bool
    public let cameraPosition: String

    public init(
        exposureEV: Double? = nil,
        exposureSeconds: Double? = nil,
        iso: Double? = nil,
        whiteBalanceKelvin: Double? = nil,
        wbMode: String? = nil,
        wbRed: Double? = nil,
        wbGreen: Double? = nil,
        wbBlue: Double? = nil,
        torchEnabled: Bool = false,
        cameraPosition: String = "rear"
    ) {
        self.exposureEV = exposureEV
        self.exposureSeconds = exposureSeconds
        self.iso = iso
        self.whiteBalanceKelvin = whiteBalanceKelvin
        self.wbMode = wbMode
        self.wbRed = wbRed
        self.wbGreen = wbGreen
        self.wbBlue = wbBlue
        self.torchEnabled = torchEnabled
        self.cameraPosition = cameraPosition
    }
}
