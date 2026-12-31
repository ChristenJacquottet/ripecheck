import Foundation
import PhotosUI
import RipeCheckCore
import SwiftUI
import UIKit
#if FIELD_COLLECTOR
import RipeCheckFieldCollectorCore
#endif

enum CaptureOrigin: Equatable {
    case camera
    case photoLibrary
    case proceduralSample(ProceduralSampleSpec)

    var imageSourceTag: String {
        switch self {
        case .camera: return "camera"
        case .photoLibrary: return "upload"
        case .proceduralSample: return "sample"
        }
    }

    var isRealPhoto: Bool {
        if case .proceduralSample = self { return false }
        return true
    }
}

struct CompletedAnalysis: Identifiable {
    let id = UUID()
    let image: UIImage
    let crop: CropRect
    let imageSize: PixelSize
    let outcome: AnalysisOutcome
    let quality: QualityResult
    let color: ColorReadout?
    let exif: CaptureEXIFTelemetry
    let origin: CaptureOrigin
    let appMode: AppMode
    let analyzedAt: Date
    let latencyMs: Double
    let framingSource: AutoFramingSource
    #if FIELD_COLLECTOR
    /// Single-encoded upright sRGB GPS-stripped JPEG bytes used for both inference and Field Collector storage.
    let canonicalJPEGData: Data?
    #endif
}

@MainActor
final class AppViewModel: ObservableObject {
    @Published var appMode: AppMode = .local {
        didSet {
            #if !(DEBUG || FIELD_COLLECTOR)
            if appMode != .local {
                appMode = .local
                return
            }
            #endif
            reloadInferenceEngine()
        }
    }
    @Published private(set) var engine: any InferenceEngine = UnavailableInferenceEngine()
    @Published var activeAnalysis: CompletedAnalysis?
    @Published var alertErrorMessage: String?

    let cameraManager = CameraSessionManager()

    #if FIELD_COLLECTOR
    @Published var fieldCollectorEnabled: Bool = true
    @Published private(set) var fruitTracks: [FruitTrack] = []
    @Published var syncConfig: PrivateOwnerSyncConfig
    @Published private(set) var isSyncing: Bool = false
    @Published var syncStatusMessage: String?
    @Published var exportedBundleURL: URL?

    private let fieldStore: FieldCollectorStore?
    private let syncClient = PrivateOwnerSyncClient()

    init(fieldStore: FieldCollectorStore? = nil) {
        if let fieldStore {
            self.fieldStore = fieldStore
        } else {
            self.fieldStore = try? FieldCollectorStore.defaultDocumentsStore()
        }
        self.syncConfig = KeychainCredentialsStore.loadConfig()
        reloadInferenceEngine()
        refreshFieldTracks()
    }
    #else
    /// Public `RipeCheck` build compiles ZERO Field Collector, disk-photo, or cloud-sync code.
    init() {
        reloadInferenceEngine()
    }
    #endif

    var modelStatusLabel: String {
        switch appMode {
        case .local:
            if engine.statusOutcome == nil, let meta = engine.metadata {
                return "\(meta.modelId) v\(meta.version)"
            }
            return "No validated model"
        case .evaluation:
            if engine.statusOutcome == nil, let meta = engine.metadata {
                return "Unvalidated · \(meta.modelId)"
            }
            return "Evaluation · No candidate"
        case .simulation:
            return "Simulated · Fixture"
        }
    }

    func reloadInferenceEngine() {
        #if DEBUG || FIELD_COLLECTOR
        switch appMode {
        case .local:
            let activeDir = locateModelSlot(named: "active")
            engine = CoreMLInferenceEngine.load(from: activeDir, mode: .local)
        case .evaluation:
            let candidateDir = locateModelSlot(named: "candidate")
            engine = CoreMLInferenceEngine.load(from: candidateDir, mode: .evaluation)
        case .simulation:
            engine = FixtureSimulationEngine()
        }
        #else
        let activeDir = locateModelSlot(named: "active")
        engine = CoreMLInferenceEngine.load(from: activeDir, mode: .local)
        #endif
        cameraManager.updateInferenceEngine(engine)
    }

    /// Searches Bundle (and Documents in private Field Collector builds) for a verified model slot
    /// containing strict v1 `model.json`, `coreml.json`, and its `.mlpackage`.
    private func locateModelSlot(named slot: String) -> URL? {
        if let bundleURL = Bundle.main.resourceURL?.appendingPathComponent("models/\(slot)", isDirectory: true),
           FileManager.default.fileExists(atPath: bundleURL.appendingPathComponent("model.json").path) {
            return bundleURL
        }
        #if FIELD_COLLECTOR
        if let docsURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
            .appendingPathComponent("models/\(slot)", isDirectory: true),
           FileManager.default.fileExists(atPath: docsURL.appendingPathComponent("model.json").path) {
            return docsURL
        }
        #endif
        return nil
    }

    func captureFromCamera(viewportSize: CGSize, reticleFraction: Double) async {
        guard !cameraManager.isCapturingPhoto else { return }
        cameraManager.triggerShutterHaptic()
        do {
            let (image, exif) = try await cameraManager.capturePhoto()
            let size = PixelSize(
                width: Int(image.size.width * image.scale),
                height: Int(image.size.height * image.scale)
            )
            let crop: CropRect
            let framingSource: AutoFramingSource
            if cameraManager.autoFramingMode == .auto {
                let tracked = cameraManager.resolvedTrackedCrop(for: size, viewportSize: viewportSize)
                if let cgImage = image.cgImage,
                   let detection = VisionAvocadoAutoFramer.detectSubject(in: cgImage, orientation: .up),
                   let visionCrop = try? AvocadoAutoFramingGeometry.squareCrop(
                       for: detection.boundingBox,
                       frameSize: size
                   ) {
                    crop = visionCrop
                    framingSource = detection.source
                } else if tracked.isTracking {
                    crop = tracked.crop
                    framingSource = cameraManager.framingState.source
                } else if viewportSize.width > 0, viewportSize.height > 0,
                          let mapped = try? CropGeometry.coverReticleToSource(
                              container: ViewportSize(width: Double(viewportSize.width), height: Double(viewportSize.height)),
                              frame: size,
                              fraction: reticleFraction
                          ) {
                    crop = mapped
                    framingSource = .fallbackCenter
                } else {
                    crop = try CropGeometry.defaultCrop(source: size, fraction: reticleFraction)
                    framingSource = .fallbackCenter
                }
            } else {
                crop = cameraManager.resolvedTrackedCrop(for: size, viewportSize: viewportSize).crop
                framingSource = .manualOverride
            }
            await analyzeImage(image, crop: crop, exif: exif, origin: .camera, framingSource: framingSource)
        } catch CameraCaptureError.captureInProgress {
            // Ignore rapid shutter tap while a capture is already in flight.
        } catch {
            alertErrorMessage = error.localizedDescription
        }
    }

    func importPhotoItem(_ item: PhotosPickerItem) async {
        do {
            guard let data = try await item.loadTransferable(type: Data.self),
                  let rawImage = UIImage(data: data) else {
                alertErrorMessage = "Could not decode the selected photo."
                return
            }
            let image = ImagePixelExtractor.normalizeOrientation(rawImage)
            let size = PixelSize(
                width: Int(image.size.width * image.scale),
                height: Int(image.size.height * image.scale)
            )
            let crop: CropRect
            let framingSource: AutoFramingSource
            if cameraManager.autoFramingMode == .auto, let cgImage = image.cgImage {
                let framed = VisionAvocadoAutoFramer.autoCrop(for: cgImage, fallbackFraction: 0.8)
                crop = framed.crop
                framingSource = framed.detection?.source ?? .fallbackCenter
            } else {
                crop = try CropGeometry.defaultCrop(source: size, fraction: 0.8)
                framingSource = cameraManager.autoFramingMode == .manual ? .manualOverride : .fallbackCenter
            }
            await analyzeImage(
                image,
                crop: crop,
                exif: CaptureEXIFTelemetry(cameraPosition: "photo-library"),
                origin: .photoLibrary,
                framingSource: framingSource
            )
        } catch {
            alertErrorMessage = "Photo import failed: \(error.localizedDescription)"
        }
    }

    func runProceduralSample(_ spec: ProceduralSampleSpec) async {
        let rgba = ProceduralSamples.render(spec)
        guard let uiImage = ImagePixelExtractor.makeUIImage(from: rgba),
              let crop = try? CropGeometry.defaultCrop(
                  source: PixelSize(width: rgba.width, height: rgba.height),
                  fraction: 0.8
              ) else {
            return
        }
        let quality = PhotoQuality.assess(rgba, crop: crop)
        let color = ColorReadout.measure(rgba, crop: crop)
        let t0 = CACurrentMediaTime()
        let outcome = await engine.analyze(image: rgba, crop: crop)
        let latencyMs = (CACurrentMediaTime() - t0) * 1000.0

        #if FIELD_COLLECTOR
        activeAnalysis = CompletedAnalysis(
            image: uiImage,
            crop: crop,
            imageSize: PixelSize(width: rgba.width, height: rgba.height),
            outcome: outcome,
            quality: quality,
            color: color,
            exif: CaptureEXIFTelemetry(cameraPosition: "procedural-sample"),
            origin: .proceduralSample(spec),
            appMode: appMode,
            analyzedAt: Date(),
            latencyMs: latencyMs,
            framingSource: .fallbackCenter,
            canonicalJPEGData: nil
        )
        #else
        activeAnalysis = CompletedAnalysis(
            image: uiImage,
            crop: crop,
            imageSize: PixelSize(width: rgba.width, height: rgba.height),
            outcome: outcome,
            quality: quality,
            color: color,
            exif: CaptureEXIFTelemetry(cameraPosition: "procedural-sample"),
            origin: .proceduralSample(spec),
            appMode: appMode,
            analyzedAt: Date(),
            latencyMs: latencyMs,
            framingSource: .fallbackCenter
        )
        #endif
    }

    func analyzeImage(
        _ image: UIImage,
        crop: CropRect,
        exif: CaptureEXIFTelemetry,
        origin: CaptureOrigin,
        framingSource: AutoFramingSource = .fallbackCenter
    ) async {
        #if FIELD_COLLECTOR
        // In the private Field Collector target: strip GPS/metadata/thumbnails, encode upright sRGB JPEG ONCE,
        // then decode & run inference on those EXACT bytes and crop so saved evidence and model input match bit-for-bit.
        var encodedJPEGData: Data? = nil
        var workingImage = image
        if origin.isRealPhoto,
           let encoded = ImagePixelExtractor.encodeUprightGPSStrippedJPEG(from: image, quality: 0.95),
           let decodedFromJPEG = UIImage(data: encoded.data) {
            encodedJPEGData = encoded.data
            workingImage = decodedFromJPEG
        }
        guard let rgba = ImagePixelExtractor.extractRGBA(from: workingImage) else {
            alertErrorMessage = "Could not extract sRGB pixel data from this image."
            return
        }
        #else
        // In the public RipeCheck target: pixels stay strictly in memory with zero disk encoding.
        let workingImage = image
        guard let rgba = ImagePixelExtractor.extractRGBA(from: workingImage) else {
            alertErrorMessage = "Could not extract sRGB pixel data from this image."
            return
        }
        #endif

        let clampedCrop = (try? CropGeometry.clampSquareCrop(
            crop,
            source: PixelSize(width: rgba.width, height: rgba.height)
        )) ?? CropRect(x: 0, y: 0, width: min(rgba.width, rgba.height), height: min(rgba.width, rgba.height))

        let quality = PhotoQuality.assess(rgba, crop: clampedCrop)
        let color = ColorReadout.measure(rgba, crop: clampedCrop)
        let t0 = CACurrentMediaTime()
        let outcome = await engine.analyze(image: rgba, crop: clampedCrop)
        let latencyMs = (CACurrentMediaTime() - t0) * 1000.0

        #if FIELD_COLLECTOR
        activeAnalysis = CompletedAnalysis(
            image: workingImage,
            crop: clampedCrop,
            imageSize: PixelSize(width: rgba.width, height: rgba.height),
            outcome: outcome,
            quality: quality,
            color: color,
            exif: exif,
            origin: origin,
            appMode: appMode,
            analyzedAt: Date(),
            latencyMs: latencyMs,
            framingSource: framingSource,
            canonicalJPEGData: encodedJPEGData
        )
        #else
        activeAnalysis = CompletedAnalysis(
            image: workingImage,
            crop: clampedCrop,
            imageSize: PixelSize(width: rgba.width, height: rgba.height),
            outcome: outcome,
            quality: quality,
            color: color,
            exif: exif,
            origin: origin,
            appMode: appMode,
            analyzedAt: Date(),
            latencyMs: latencyMs,
            framingSource: framingSource
        )
        #endif
    }

    #if FIELD_COLLECTOR
    // MARK: - Private Owner Field Collector Operations (compiled ONLY in RipeCheckFieldCollector)

    func refreshFieldTracks() {
        fruitTracks = fieldStore?.allFruitTracks() ?? []
    }

    func logCaptureToFieldCollector(
        analysis: CompletedAnalysis,
        fruitId: String,
        splitRole: FieldSplitRole? = nil,
        perceivedFirmness: Int?,
        notes: String
    ) throws -> FieldCaptureRecord {
        guard analysis.origin.isRealPhoto else {
            throw FieldCollectorError.photoWriteFailed("Procedural drawings are never logged as real field photos.")
        }
        guard let store = fieldStore else {
            throw FieldCollectorError.photoWriteFailed("Local Field Collector storage is unavailable.")
        }
        let jpegData: Data
        let pixelSize: PixelSize
        if let preEncoded = analysis.canonicalJPEGData {
            jpegData = preEncoded
            pixelSize = analysis.imageSize
        } else if let encoded = ImagePixelExtractor.encodeUprightGPSStrippedJPEG(from: analysis.image, quality: 0.95) {
            jpegData = encoded.data
            pixelSize = encoded.size
        } else {
            throw FieldCollectorError.photoWriteFailed("Failed to encode upright sRGB JPEG.")
        }

        let deviceName = "iOS \(UIDevice.current.systemVersion); \(UIDevice.current.model)"
        let record = try store.logCapture(
            fruitId: fruitId,
            jpegData: jpegData,
            imageSize: pixelSize,
            crop: analysis.crop,
            outcome: analysis.outcome,
            appMode: analysis.appMode,
            splitRole: splitRole,
            imageSource: analysis.origin.imageSourceTag,
            device: deviceName,
            exif: analysis.exif,
            perceivedFirmness: perceivedFirmness,
            qualityIssue: analysis.quality.issue,
            notes: notes,
            capturedAt: analysis.analyzedAt
        )
        refreshFieldTracks()
        return record
    }

    func updateGroundTruth(
        fruitId: String,
        readyDate: String?,
        readyEndDate: String?,
        cutCheckDate: String? = nil,
        cutCheckStage: CutCheckStage?,
        fleshColour: String? = nil,
        browning: BrowningLevel? = nil,
        vascularStreaking: Bool = false,
        bruising: Bool = false,
        internalDefect: Bool = false,
        cutPhoto: UIImage? = nil,
        cutCheckNotes: String,
        cultivar: String
    ) throws {
        guard let store = fieldStore else { return }
        let cutPhotoJPEG: Data?
        if let cutPhoto {
            cutPhotoJPEG = ImagePixelExtractor.encodeUprightGPSStrippedJPEG(from: cutPhoto, quality: 0.95)?.data
        } else {
            cutPhotoJPEG = nil
        }
        _ = try store.updateGroundTruth(
            fruitId: fruitId,
            readyDate: readyDate,
            readyEndDate: readyEndDate,
            cutCheckDate: cutCheckDate,
            cutCheckStage: cutCheckStage,
            fleshColour: fleshColour,
            browning: browning,
            vascularStreaking: vascularStreaking,
            bruising: bruising,
            internalDefect: internalDefect,
            cutPhotoJPEG: cutPhotoJPEG,
            cutCheckNotes: cutCheckNotes,
            cultivar: cultivar
        )
        refreshFieldTracks()
    }

    func cutPhotoURL(for groundTruth: FruitGroundTruth) -> URL? {
        fieldStore?.cutPhotoURL(for: groundTruth)
    }

    func deleteCapture(sampleId: String) {
        try? fieldStore?.deleteCapture(sampleId: sampleId)
        refreshFieldTracks()
    }

    func photoURL(for record: FieldCaptureRecord) -> URL? {
        fieldStore?.photoURL(for: record)
    }

    func exportFieldBundle() throws -> FieldExportBundle {
        guard let store = fieldStore else {
            throw FieldCollectorError.photoWriteFailed("Local Field Collector storage is unavailable.")
        }
        let tempRoot = FileManager.default.temporaryDirectory
        let bundle = try store.exportBundle(to: tempRoot)
        exportedBundleURL = bundle.directoryURL
        return bundle
    }

    func saveSyncConfig(_ config: PrivateOwnerSyncConfig) {
        if config.isEnabled {
            do {
                _ = try config.validatedCredentials()
            } catch {
                syncStatusMessage = error.localizedDescription
                return
            }
        }
        syncConfig = config
        KeychainCredentialsStore.saveConfig(config)
        syncStatusMessage = config.isConfiguredAndEnabled
            ? "Owner sync configured (manual trigger only)."
            : "Stays on this iPhone — zero network requests."
    }

    func clearSyncCredentials() {
        KeychainCredentialsStore.clearAll()
        syncConfig = .disabled
        syncStatusMessage = "Credentials cleared. Stays on this iPhone."
    }

    func triggerPrivateOwnerSync() async {
        guard let store = fieldStore else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let report = try await syncClient.syncUnsynced(from: store, config: syncConfig)
            refreshFieldTracks()
            let totalSynced = report.uploadedSampleIds.count + report.reconciledSampleIds.count
            if totalSynced == 0 && report.patchedGroundTruthFruitIds.isEmpty {
                syncStatusMessage = "All \(report.skippedAlreadySynced) field records are already synced."
            } else {
                var parts: [String] = []
                if totalSynced > 0 { parts.append("synced \(totalSynced) capture(s)") }
                if !report.patchedGroundTruthFruitIds.isEmpty {
                    parts.append("updated \(report.patchedGroundTruthFruitIds.count) fruit ground truth(s)")
                }
                syncStatusMessage = "Owner sync complete: \(parts.joined(separator: ", "))."
            }
        } catch {
            syncStatusMessage = error.localizedDescription
        }
    }
    #endif
}
