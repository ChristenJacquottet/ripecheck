import AVFoundation
import Foundation
import RipeCheckCore
import UIKit

enum CameraAuthorizationState: Equatable {
    case undetermined
    case authorized
    case denied
    case unavailable
}

enum CameraCaptureError: Error, Equatable, LocalizedError {
    case sessionNotRunning
    case captureInProgress
    case decodeFailed

    var errorDescription: String? {
        switch self {
        case .sessionNotRunning:
            return "Camera session is not running."
        case .captureInProgress:
            return "A photo capture is already in progress."
        case .decodeFailed:
            return "Could not decode captured photo."
        }
    }
}

struct LiveScanSnapshot: Equatable, Sendable {
    let outcome: AnalysisOutcome
    let quality: QualityResult
    let crop: CropRect
    let frameSize: PixelSize
    let latencyMs: Double
    let streak: Int
    let isStable: Bool
    let framing: AutoFramingState
}

/// Thread-safe AVFoundation capture pipeline running off the main thread.
private final class CameraCapturePipeline: NSObject, @unchecked Sendable {
    static let stableFrameThreshold: Int = 3

    let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "com.ripecheck.camera.session", qos: .userInitiated)
    private let videoOutputQueue = DispatchQueue(label: "com.ripecheck.camera.frames", qos: .userInitiated)

    private var videoInput: AVCaptureDeviceInput?
    private let photoOutput = AVCapturePhotoOutput()
    private let videoDataOutput = AVCaptureVideoDataOutput()
    private var isConfigured = false
    private var position: AVCaptureDevice.Position = .back
    private var isTorchOn = false

    private let stateLock = NSLock()
    private var currentEngine: any InferenceEngine = UnavailableInferenceEngine()
    private var viewportSize: ViewportSize = ViewportSize(width: 390, height: 700)
    private var reticleFraction: Double = 0.62
    private var autoFramingTracker = AutoFramingTracker()
    private var lastFrameAnalyzedAt: CFTimeInterval = 0
    private var isAnalyzingFrame: Bool = false
    private var smoothedOutcome: AnalysisOutcome?
    private var lastTopClassId: String?
    private var stabilityStreak: Int = 0
    private var wasStable: Bool = false

    private let photoLock = NSLock()
    private var isPhotoCaptureInFlight: Bool = false
    private var photoCompletion: ((Result<(UIImage, CaptureEXIFTelemetry), Error>) -> Void)?

    var onStateChange: (@Sendable (_ running: Bool, _ position: AVCaptureDevice.Position, _ torchAvailable: Bool, _ torchOn: Bool, _ error: String?) -> Void)?
    var onLiveSnapshot: (@Sendable (_ snapshot: LiveScanSnapshot, _ newlyLocked: Bool) -> Void)?

    func updateInferenceEngine(_ engine: any InferenceEngine) {
        stateLock.lock()
        currentEngine = engine
        smoothedOutcome = nil
        lastTopClassId = nil
        stabilityStreak = 0
        wasStable = false
        stateLock.unlock()
    }

    func updateViewport(_ size: CGSize, reticleFraction: Double) {
        guard size.width > 0, size.height > 0 else { return }
        stateLock.lock()
        viewportSize = ViewportSize(width: Double(size.width), height: Double(size.height))
        self.reticleFraction = reticleFraction
        autoFramingTracker.config.defaultReticleFraction = reticleFraction
        stateLock.unlock()
    }

    func setAutoFramingMode(_ mode: AutoFramingMode, manualCenter: NormalizedPoint = .center) -> AutoFramingState {
        stateLock.lock()
        defer { stateLock.unlock() }
        switch mode {
        case .auto:
            autoFramingTracker.resumeAutoFraming()
        case .manual:
            autoFramingTracker.setManualOverride(center: manualCenter)
        }
        return AutoFramingState(
            mode: autoFramingTracker.mode,
            source: autoFramingTracker.lastSource,
            isTrackingSubject: autoFramingTracker.isTrackingSubject,
            viewportRect: nil,
            sourceCrop: nil,
            manualCenter: autoFramingTracker.manualCenter
        )
    }

    func currentAutoFramingCrop(for frameSize: PixelSize, viewportSize: ViewportSize) -> (crop: CropRect, mode: AutoFramingMode, isTracking: Bool) {
        stateLock.lock()
        defer { stateLock.unlock() }
        let crop = autoFramingTracker.currentCrop(frameSize: frameSize, viewportSize: viewportSize)
        return (crop, autoFramingTracker.mode, autoFramingTracker.isTrackingSubject)
    }

    func configureAndStart(completion: @escaping @Sendable (_ available: Bool) -> Void) {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            if !self.isConfigured {
                guard let device = Self.bestCamera(for: self.position) else {
                    completion(false)
                    return
                }
                self.session.beginConfiguration()
                self.session.sessionPreset = .photo
                do {
                    let input = try AVCaptureDeviceInput(device: device)
                    if self.session.canAddInput(input) {
                        self.session.addInput(input)
                        self.videoInput = input
                    }
                    if self.session.canAddOutput(self.photoOutput) {
                        self.session.addOutput(self.photoOutput)
                    }
                    self.videoDataOutput.alwaysDiscardsLateVideoFrames = true
                    self.videoDataOutput.videoSettings = [
                        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
                    ]
                    self.videoDataOutput.setSampleBufferDelegate(self, queue: self.videoOutputQueue)
                    if self.session.canAddOutput(self.videoDataOutput) {
                        self.session.addOutput(self.videoDataOutput)
                    }
                    self.configureVideoConnection(mirrored: false)
                    self.session.commitConfiguration()
                    self.isConfigured = true
                } catch {
                    self.session.commitConfiguration()
                    self.onStateChange?(false, self.position, false, false, "Camera setup failed: \(error.localizedDescription)")
                    completion(false)
                    return
                }
            }

            if !self.session.isRunning {
                self.session.startRunning()
            }
            let torchAvailable = (self.videoInput?.device.hasTorch == true) && (self.videoInput?.device.isTorchAvailable == true)
            self.onStateChange?(self.session.isRunning, self.position, torchAvailable, self.isTorchOn, nil)
            completion(true)
        }
    }

    func stop() {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            if self.session.isRunning {
                self.session.stopRunning()
            }
            self.isTorchOn = false
            let torchAvailable = (self.videoInput?.device.hasTorch == true) && (self.videoInput?.device.isTorchAvailable == true)
            self.onStateChange?(false, self.position, torchAvailable, false, nil)
        }
    }

    func switchCamera() {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            let nextPosition: AVCaptureDevice.Position = (self.position == .back) ? .front : .back
            guard let device = Self.bestCamera(for: nextPosition) else { return }
            self.session.beginConfiguration()
            if let existing = self.videoInput {
                self.session.removeInput(existing)
            }
            do {
                let input = try AVCaptureDeviceInput(device: device)
                if self.session.canAddInput(input) {
                    self.session.addInput(input)
                    self.videoInput = input
                }
                self.configureVideoConnection(mirrored: nextPosition == .front)
                self.session.commitConfiguration()
                self.position = nextPosition
                self.isTorchOn = false
                self.onStateChange?(
                    self.session.isRunning,
                    nextPosition,
                    device.hasTorch && device.isTorchAvailable,
                    false,
                    nil
                )
            } catch {
                self.session.commitConfiguration()
                self.onStateChange?(
                    self.session.isRunning,
                    self.position,
                    false,
                    self.isTorchOn,
                    "Could not switch camera: \(error.localizedDescription)"
                )
            }
        }
    }

    func toggleTorch() {
        sessionQueue.async { [weak self] in
            guard let self, let device = self.videoInput?.device,
                  device.hasTorch, device.isTorchAvailable else { return }
            do {
                try device.lockForConfiguration()
                let nextOn = device.torchMode != .on
                if nextOn {
                    try device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
                } else {
                    device.torchMode = .off
                }
                device.unlockForConfiguration()
                self.isTorchOn = nextOn
                self.onStateChange?(self.session.isRunning, self.position, true, nextOn, nil)
            } catch {
                self.onStateChange?(self.session.isRunning, self.position, true, self.isTorchOn, "Torch unavailable: \(error.localizedDescription)")
            }
        }
    }

    func focus(at devicePoint: CGPoint) {
        sessionQueue.async { [weak self] in
            guard let device = self?.videoInput?.device else { return }
            do {
                try device.lockForConfiguration()
                if device.isFocusPointOfInterestSupported, device.isFocusModeSupported(.autoFocus) {
                    device.focusPointOfInterest = devicePoint
                    device.focusMode = .autoFocus
                }
                if device.isExposurePointOfInterestSupported, device.isExposureModeSupported(.continuousAutoExposure) {
                    device.exposurePointOfInterest = devicePoint
                    device.exposureMode = .continuousAutoExposure
                }
                device.isSubjectAreaChangeMonitoringEnabled = true
                device.unlockForConfiguration()
            } catch {
                // Transient focus configuration errors are safe to ignore
            }
        }
    }

    func readEXIFTelemetry(completion: @escaping @Sendable (CaptureEXIFTelemetry) -> Void) {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            completion(self.currentEXIFLocked())
        }
    }

    func capturePhoto(completion: @escaping @Sendable (Result<(UIImage, CaptureEXIFTelemetry), Error>) -> Void) {
        let accepted: Bool = photoLock.withLock {
            guard !isPhotoCaptureInFlight, photoCompletion == nil else {
                return false
            }
            isPhotoCaptureInFlight = true
            photoCompletion = completion
            return true
        }
        guard accepted else {
            completion(.failure(CameraCaptureError.captureInProgress))
            return
        }

        sessionQueue.async { [weak self] in
            guard let self else {
                completion(.failure(CameraCaptureError.sessionNotRunning))
                return
            }
            guard self.session.isRunning else {
                let pending = self.photoLock.withLock { () -> ((Result<(UIImage, CaptureEXIFTelemetry), Error>) -> Void)? in
                    let handler = self.photoCompletion
                    self.photoCompletion = nil
                    self.isPhotoCaptureInFlight = false
                    return handler
                }
                pending?(.failure(CameraCaptureError.sessionNotRunning))
                return
            }
            let settings = AVCapturePhotoSettings()
            settings.flashMode = .off
            self.photoOutput.capturePhoto(with: settings, delegate: self)
        }
    }

    private func currentEXIFLocked() -> CaptureEXIFTelemetry {
        guard let device = videoInput?.device else {
            return CaptureEXIFTelemetry(
                torchEnabled: isTorchOn,
                cameraPosition: position == .front ? "front" : "rear"
            )
        }
        let iso = Double(device.iso)
        let durationSeconds = CMTimeGetSeconds(device.exposureDuration)
        let aperture = Double(device.lensAperture)
        var ev100: Double? = nil
        if durationSeconds > 0, aperture > 0, iso > 0 {
            ev100 = log2((aperture * aperture) / durationSeconds) - log2(iso / 100.0)
        }

        let gains = device.deviceWhiteBalanceGains
        let maxGain = device.maxWhiteBalanceGain
        let clamped = AVCaptureDevice.WhiteBalanceGains(
            redGain: min(max(gains.redGain, 1.0), maxGain),
            greenGain: min(max(gains.greenGain, 1.0), maxGain),
            blueGain: min(max(gains.blueGain, 1.0), maxGain)
        )
        let tempTint = device.temperatureAndTintValues(for: clamped)
        let kelvin = Double(tempTint.temperature)
        let wbMode: String = {
            switch device.whiteBalanceMode {
            case .locked: return "locked"
            case .autoWhiteBalance, .continuousAutoWhiteBalance: return "auto"
            @unknown default: return "unknown"
            }
        }()

        return CaptureEXIFTelemetry(
            exposureEV: ev100,
            exposureSeconds: (durationSeconds.isFinite && durationSeconds > 0) ? durationSeconds : nil,
            iso: (iso.isFinite && iso > 0) ? iso : nil,
            whiteBalanceKelvin: kelvin.isFinite ? kelvin : nil,
            wbMode: wbMode,
            wbRed: Double(clamped.redGain),
            wbGreen: Double(clamped.greenGain),
            wbBlue: Double(clamped.blueGain),
            torchEnabled: isTorchOn,
            cameraPosition: position == .front ? "front" : "rear"
        )
    }

    private func configureVideoConnection(mirrored: Bool) {
        if let connection = videoDataOutput.connection(with: .video) {
            if connection.isVideoOrientationSupported {
                connection.videoOrientation = .portrait
            }
            if connection.isVideoMirroringSupported {
                connection.isVideoMirrored = mirrored
            }
        }
        if let photoConn = photoOutput.connection(with: .video) {
            if photoConn.isVideoOrientationSupported {
                photoConn.videoOrientation = .portrait
            }
        }
    }

    private static func bestCamera(for position: AVCaptureDevice.Position) -> AVCaptureDevice? {
        AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
            ?? AVCaptureDevice.default(for: .video)
    }
}

extension CameraCapturePipeline: AVCapturePhotoCaptureDelegate {
    func photoOutput(
        _ output: AVCapturePhotoOutput,
        didFinishProcessingPhoto photo: AVCapturePhoto,
        error: Error?
    ) {
        let handler = photoLock.withLock { () -> ((Result<(UIImage, CaptureEXIFTelemetry), Error>) -> Void)? in
            let current = photoCompletion
            photoCompletion = nil
            isPhotoCaptureInFlight = false
            return current
        }

        if let error {
            handler?(.failure(error))
            return
        }
        guard let data = photo.fileDataRepresentation(),
              let rawImage = UIImage(data: data) else {
            handler?(.failure(CameraCaptureError.decodeFailed))
            return
        }
        let upright = ImagePixelExtractor.normalizeOrientation(rawImage)
        let telemetry = currentEXIFLocked()
        handler?(.success((upright, telemetry)))
    }
}

extension CameraCapturePipeline: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        let now = CACurrentMediaTime()
        stateLock.lock()
        if isAnalyzingFrame || (now - lastFrameAnalyzedAt) < 0.35 {
            stateLock.unlock()
            return
        }
        isAnalyzingFrame = true
        lastFrameAnalyzedAt = now
        let engine = currentEngine
        let viewport = viewportSize
        let framingMode = autoFramingTracker.mode
        let framingConfig = autoFramingTracker.config
        stateLock.unlock()

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer),
              let rgba = ImagePixelExtractor.extractRGBA(from: pixelBuffer) else {
            stateLock.lock()
            isAnalyzingFrame = false
            stateLock.unlock()
            return
        }

        let frameSize = PixelSize(width: rgba.width, height: rgba.height)
        let visionDetection: AutoFramingDetection? = (framingMode == .auto)
            ? VisionAvocadoAutoFramer.detectSubject(in: pixelBuffer, orientation: .up, config: framingConfig)
            : nil

        stateLock.lock()
        let (crop, framingState) = autoFramingTracker.update(
            detection: visionDetection,
            frameSize: frameSize,
            viewportSize: viewport
        )
        stateLock.unlock()

        let quality = PhotoQuality.assess(rgba, crop: crop)
        let t0 = CACurrentMediaTime()

        Task.detached(priority: .userInitiated) { [weak self] in
            let outcome = await engine.analyze(image: rgba, crop: crop)
            let latencyMs = (CACurrentMediaTime() - t0) * 1000.0
            guard let self else { return }

            let (smoothed, streak, isStable, newlyLocked): (AnalysisOutcome, Int, Bool, Bool) = self.stateLock.withLock {
                let smoothed = OutcomeInterpreter.smoothOutcome(previous: self.smoothedOutcome, next: outcome)
                self.smoothedOutcome = smoothed

                let cleanQuality = (quality.issue == nil)
                let topId: String?
                // Lock only on a confident scored output; never fire lock haptics on refusal.
                if case .scored(let scored) = smoothed, !scored.isUncertain, cleanQuality {
                    topId = scored.top.id
                } else {
                    topId = nil
                }

                if let topId {
                    self.stabilityStreak = (topId == self.lastTopClassId) ? (self.stabilityStreak + 1) : 1
                } else {
                    self.stabilityStreak = 0
                }
                self.lastTopClassId = topId
                let streak = self.stabilityStreak
                let isStable = streak >= Self.stableFrameThreshold
                let newlyLocked = isStable && !self.wasStable
                self.wasStable = isStable
                self.isAnalyzingFrame = false
                return (smoothed, streak, isStable, newlyLocked)
            }

            let snapshot = LiveScanSnapshot(
                outcome: smoothed,
                quality: quality,
                crop: crop,
                frameSize: frameSize,
                latencyMs: latencyMs,
                streak: streak,
                isStable: isStable,
                framing: framingState
            )
            self.onLiveSnapshot?(snapshot, newlyLocked)
        }
    }
}

/// Main-actor observable wrapper exposing native AVFoundation camera state, live EXIF telemetry,
/// reticle lock haptics, and capture controls to SwiftUI.
@MainActor
final class CameraSessionManager: ObservableObject {
    @Published private(set) var authorizationState: CameraAuthorizationState = .undetermined
    @Published private(set) var isSessionRunning: Bool = false
    @Published private(set) var isCapturingPhoto: Bool = false
    @Published private(set) var position: AVCaptureDevice.Position = .back
    @Published private(set) var isTorchAvailable: Bool = false
    @Published private(set) var isTorchOn: Bool = false
    @Published private(set) var liveEXIF: CaptureEXIFTelemetry = CaptureEXIFTelemetry()
    @Published private(set) var liveSnapshot: LiveScanSnapshot?
    @Published private(set) var framingState: AutoFramingState = AutoFramingState(
        mode: .auto,
        source: .fallbackCenter,
        isTrackingSubject: false,
        viewportRect: nil,
        sourceCrop: nil
    )
    @Published private(set) var autoFramingMode: AutoFramingMode = .auto
    @Published private(set) var focusPointIndicator: CGPoint?
    @Published private(set) var errorMessage: String?

    var session: AVCaptureSession { pipeline.session }

    private let pipeline = CameraCapturePipeline()
    private var telemetryTimer: Timer?
    private let lockHapticGenerator = UINotificationFeedbackGenerator()
    private let shutterHapticGenerator = UIImpactFeedbackGenerator(style: .light)

    init() {
        lockHapticGenerator.prepare()
        shutterHapticGenerator.prepare()
        pipeline.onStateChange = { [weak self] running, position, torchAvailable, torchOn, error in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.isSessionRunning = running
                self.position = position
                self.isTorchAvailable = torchAvailable
                self.isTorchOn = torchOn
                if let error {
                    self.errorMessage = error
                }
            }
        }
        pipeline.onLiveSnapshot = { [weak self] snapshot, newlyLocked in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.liveSnapshot = snapshot
                self.framingState = snapshot.framing
                self.autoFramingMode = snapshot.framing.mode
                // Haptic `.success` on reticle lock; none on refusal.
                if newlyLocked, case .scored(let scored) = snapshot.outcome, !scored.isUncertain {
                    self.lockHapticGenerator.notificationOccurred(.success)
                    self.lockHapticGenerator.prepare()
                }
            }
        }
    }

    func toggleAutoFramingMode() {
        let nextMode: AutoFramingMode = (autoFramingMode == .auto) ? .manual : .auto
        autoFramingMode = nextMode
        framingState = pipeline.setAutoFramingMode(nextMode, manualCenter: .center)
    }

    func setManualReticle(at viewPoint: CGPoint, viewportSize: CGSize) {
        guard viewportSize.width > 0, viewportSize.height > 0 else { return }
        let normalized = NormalizedPoint(
            x: Double(viewPoint.x / viewportSize.width),
            y: Double(viewPoint.y / viewportSize.height)
        )
        autoFramingMode = .manual
        framingState = pipeline.setAutoFramingMode(.manual, manualCenter: normalized)
    }

    func resolvedTrackedCrop(for frameSize: PixelSize, viewportSize: CGSize) -> (crop: CropRect, mode: AutoFramingMode, isTracking: Bool) {
        let vp = ViewportSize(
            width: max(Double(viewportSize.width), 1.0),
            height: max(Double(viewportSize.height), 1.0)
        )
        return pipeline.currentAutoFramingCrop(for: frameSize, viewportSize: vp)
    }

    func triggerShutterHaptic() {
        shutterHapticGenerator.impactOccurred()
        shutterHapticGenerator.prepare()
    }

    func updateInferenceEngine(_ engine: any InferenceEngine) {
        pipeline.updateInferenceEngine(engine)
        liveSnapshot = nil
    }

    func updateViewport(_ size: CGSize, reticleFraction: Double) {
        pipeline.updateViewport(size, reticleFraction: reticleFraction)
    }

    func startIfAuthorized() async {
        #if targetEnvironment(simulator)
        authorizationState = .unavailable
        return
        #else
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        switch status {
        case .authorized:
            authorizationState = .authorized
            startPipeline()
        case .notDetermined:
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            authorizationState = granted ? .authorized : .denied
            if granted {
                startPipeline()
            }
        case .denied, .restricted:
            authorizationState = .denied
        @unknown default:
            authorizationState = .unavailable
        }
        #endif
    }

    func stop() {
        telemetryTimer?.invalidate()
        telemetryTimer = nil
        pipeline.stop()
    }

    func switchCamera() {
        pipeline.switchCamera()
    }

    func toggleTorch() {
        pipeline.toggleTorch()
    }

    func focus(at devicePoint: CGPoint, viewPoint: CGPoint) {
        focusPointIndicator = viewPoint
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_100_000_000)
            if self.focusPointIndicator == viewPoint {
                self.focusPointIndicator = nil
            }
        }
        pipeline.focus(at: devicePoint)
    }

    func capturePhoto() async throws -> (UIImage, CaptureEXIFTelemetry) {
        guard !isCapturingPhoto else {
            throw CameraCaptureError.captureInProgress
        }
        isCapturingPhoto = true
        defer { isCapturingPhoto = false }
        return try await withCheckedThrowingContinuation { continuation in
            pipeline.capturePhoto { result in
                continuation.resume(with: result)
            }
        }
    }

    private func startPipeline() {
        pipeline.configureAndStart { [weak self] available in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if !available {
                    self.authorizationState = .unavailable
                } else {
                    self.startTelemetryPolling()
                }
            }
        }
    }

    private func startTelemetryPolling() {
        telemetryTimer?.invalidate()
        telemetryTimer = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.pipeline.readEXIFTelemetry { [weak self] telemetry in
                    Task { @MainActor [weak self] in
                        self?.liveEXIF = telemetry
                    }
                }
            }
        }
    }
}
