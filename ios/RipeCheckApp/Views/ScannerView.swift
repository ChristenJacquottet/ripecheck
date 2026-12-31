import PhotosUI
import RipeCheckCore
import SwiftUI
import UIKit

/// Full-screen Skin-side AVFoundation viewfinder (always dark regardless of system appearance).
/// Sheets opened from this screen follow system appearance.
struct ScannerView: View {
    @ObservedObject var viewModel: AppViewModel
    @ObservedObject var camera: CameraSessionManager

    #if FIELD_COLLECTOR
    let onOpenFieldCollector: () -> Void
    #endif
    let onOpenSettings: () -> Void

    @Environment(\.openURL) private var openURL
    @State private var selectedPhotoItem: PhotosPickerItem?
    @State private var showingSampleDrawer: Bool = false
    @State private var viewportSize: CGSize = .zero

    /// Exact reticle proportion from Skin & Flesh spec: `0.62 * min(width, height)`.
    private let reticleFraction: Double = 0.62

    #if FIELD_COLLECTOR
    init(
        viewModel: AppViewModel,
        onOpenFieldCollector: @escaping () -> Void,
        onOpenSettings: @escaping () -> Void
    ) {
        self.viewModel = viewModel
        self.camera = viewModel.cameraManager
        self.onOpenFieldCollector = onOpenFieldCollector
        self.onOpenSettings = onOpenSettings
    }
    #else
    init(
        viewModel: AppViewModel,
        onOpenSettings: @escaping () -> Void
    ) {
        self.viewModel = viewModel
        self.camera = viewModel.cameraManager
        self.onOpenSettings = onOpenSettings
    }
    #endif

    private var hasActiveModel: Bool {
        viewModel.engine.statusOutcome == nil
    }

    var body: some View {
        ZStack {
            RipeCheckTheme.skinPaper.ignoresSafeArea()

            // Live viewfinder or Simulator/denied fallback
            GeometryReader { geo in
                ZStack {
                    if camera.authorizationState == .authorized {
                        CameraPreviewView(session: camera.session) { devicePoint, viewPoint in
                            camera.focus(at: devicePoint, viewPoint: viewPoint)
                            if camera.autoFramingMode == .manual {
                                camera.setManualReticle(at: viewPoint, viewportSize: geo.size)
                            }
                        }
                        .ignoresSafeArea()
                    } else {
                        cameraFallbackSurface
                    }

                    ReticleOverlayView(
                        reticleFraction: CGFloat(reticleFraction),
                        isLocked: camera.liveSnapshot?.isStable ?? false,
                        focusPoint: camera.focusPointIndicator,
                        trackedRect: camera.framingState.viewportRect,
                        isTrackingSubject: camera.framingState.isTrackingSubject
                    )
                }
                .onAppear {
                    viewportSize = geo.size
                    camera.updateViewport(geo.size, reticleFraction: reticleFraction)
                }
                .onChange(of: geo.size) { newSize in
                    viewportSize = newSize
                    camera.updateViewport(newSize, reticleFraction: reticleFraction)
                }
            }

            // Viewfinder Chrome (4pt grid, 44pt+ touch targets)
            VStack(spacing: 0) {
                topBar
                    .padding(.horizontal, 16)
                    .padding(.top, 8)

                exifTelemetryBar
                    .padding(.top, 8)

                Spacer()

                // Live confidence pill + provenance badge sits 16pt above bottom bar
                liveConfidenceCluster
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)

                bottomBar
                    .padding(.horizontal, 28)
                    .padding(.top, 12)
                    .padding(.bottom, 24)
                    .background(
                        LinearGradient(
                            colors: [Color.black.opacity(0.0), RipeCheckTheme.skinPaper.opacity(0.92)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                        .ignoresSafeArea(edges: .bottom)
                    )
            }
        }
        .environment(\.colorScheme, .dark)
        .task {
            await camera.startIfAuthorized()
        }
        .onDisappear {
            camera.stop()
        }
        .onChange(of: selectedPhotoItem) { newItem in
            guard let newItem else { return }
            Task {
                await viewModel.importPhotoItem(newItem)
                selectedPhotoItem = nil
            }
        }
        .sheet(isPresented: $showingSampleDrawer) {
            ProceduralSampleSheet(viewModel: viewModel)
                .presentationDetents([.medium, .large])
        }
    }

    // MARK: - Top Bar (44pt round frosted buttons + centre status capsule)

    private var topBar: some View {
        HStack(spacing: 8) {
            #if FIELD_COLLECTOR
            if viewModel.fieldCollectorEnabled {
                frostedCircleButton(
                    systemName: "tray.full.fill",
                    size: 44,
                    accessibilityLabel: "Field Collector",
                    action: onOpenFieldCollector
                )
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
            #else
            Color.clear.frame(width: 44, height: 44)
            #endif

            Spacer()

            // Centre status capsule: `flesh` dot "Live scan" or `pit` dot "No model"
            HStack(spacing: 8) {
                Circle()
                    .fill(hasActiveModel ? RipeCheckTheme.flesh : RipeCheckTheme.skinPit)
                    .frame(width: 8, height: 8)
                Text(hasActiveModel ? "Live scan" : "No model")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(RipeCheckTheme.skinInk)
            }
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))

            Spacer()

            HStack(spacing: 8) {
                if camera.isTorchAvailable {
                    Button {
                        camera.toggleTorch()
                    } label: {
                        Image(systemName: camera.isTorchOn ? "flashlight.on.fill" : "flashlight.off.fill")
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(camera.isTorchOn ? RipeCheckTheme.skinPaper : RipeCheckTheme.skinInk)
                            .frame(width: 44, height: 44)
                            .background(
                                camera.isTorchOn
                                    ? AnyShapeStyle(RipeCheckTheme.flesh)
                                    : AnyShapeStyle(.ultraThinMaterial),
                                in: Circle()
                            )
                            .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    }
                    .accessibilityLabel(camera.isTorchOn ? "Turn torch off" : "Turn torch on")
                }

                frostedCircleButton(
                    systemName: "slider.horizontal.3",
                    size: 44,
                    accessibilityLabel: "Settings",
                    action: onOpenSettings
                )
            }
        }
    }

    // MARK: - Live EXIF Telemetry Readout (SF Mono tabular digits)

    private var exifTelemetryBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 12) {
                telemetryTag("EV", camera.liveEXIF.exposureEV.map { String(format: "%+.1f", $0) } ?? "—")
                telemetryTag("ISO", camera.liveEXIF.iso.map { String(format: "%.0f", $0) } ?? "—")
                telemetryTag("WB", camera.liveEXIF.whiteBalanceKelvin.map { String(format: "%.0fK", $0) } ?? "—")
                if let snap = camera.liveSnapshot {
                    telemetryTag("LUMA", String(format: "%.0f", snap.quality.metrics.luma))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Color.black.opacity(0.45), in: Capsule())

            Button {
                camera.toggleAutoFramingMode()
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: camera.autoFramingMode == .auto ? "viewfinder.circle.fill" : "crop")
                        .font(.system(size: 11, weight: .semibold))
                    Text(camera.autoFramingMode == .auto
                         ? (camera.framingState.isTrackingSubject ? "Auto · Locked" : "Auto-frame")
                         : "Manual")
                        .font(RipeCheckTheme.mono(10, weight: .bold))
                }
                .foregroundStyle(
                    camera.autoFramingMode == .auto && camera.framingState.isTrackingSubject
                        ? RipeCheckTheme.skinPaper
                        : RipeCheckTheme.skinInk
                )
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(
                    camera.autoFramingMode == .auto && camera.framingState.isTrackingSubject
                        ? AnyShapeStyle(RipeCheckTheme.flesh)
                        : AnyShapeStyle(Color.black.opacity(0.55)),
                    in: Capsule()
                )
                .overlay(
                    Capsule().stroke(
                        camera.autoFramingMode == .auto
                            ? RipeCheckTheme.flesh.opacity(0.55)
                            : Color.white.opacity(0.25),
                        lineWidth: 1
                    )
                )
            }
            .accessibilityLabel(camera.autoFramingMode == .auto ? "Switch to manual crop" : "Switch to Vision auto-framing")
        }
    }

    private func telemetryTag(_ label: String, _ value: String) -> some View {
        HStack(spacing: 4) {
            Text(label)
                .font(RipeCheckTheme.mono(10, weight: .bold))
                .foregroundStyle(RipeCheckTheme.flesh.opacity(0.85))
            Text(value)
                .font(RipeCheckTheme.mono(11, weight: .medium))
                .foregroundStyle(RipeCheckTheme.skinInk)
                .monospacedDigit()
        }
    }

    // MARK: - Live Confidence Pill & Provenance Badge (16pt above bottom bar)

    @ViewBuilder
    private var liveConfidenceCluster: some View {
        if let snap = camera.liveSnapshot {
            VStack(spacing: 8) {
                if let issue = snap.quality.issue {
                    Text(issue.shortGuidance)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.skinInk)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.black.opacity(0.68), in: Capsule())
                }

                // Hold-steady progress bar in `flesh` (`#D7E893`)
                if snap.streak > 0, case .scored = snap.outcome, snap.quality.issue == nil {
                    let progress = min(1.0, Double(snap.streak) / 3.0)
                    GeometryReader { barGeo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.white.opacity(0.25))
                            Capsule()
                                .fill(RipeCheckTheme.flesh)
                                .frame(width: barGeo.size.width * progress)
                                .animation(.easeInOut(duration: 0.25), value: progress)
                        }
                    }
                    .frame(width: 148, height: 4)
                }

                switch snap.outcome {
                case .unavailable:
                    Text("No validated model — capture still works")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(RipeCheckTheme.skinInk.opacity(0.92))
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(Color.black.opacity(0.58), in: Capsule())
                        .overlay(
                            Capsule()
                                .strokeBorder(RipeCheckTheme.skinPit.opacity(0.65), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                        )

                case .error:
                    Text("Couldn't analyse this frame")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.skinPaper)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(RipeCheckTheme.skinFail, in: Capsule())

                case .scored(let scored):
                    VStack(spacing: 6) {
                        HStack(spacing: 8) {
                            if scored.isUncertain {
                                Text("Uncertain — hold steady or move closer")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(RipeCheckTheme.skinPaper)
                            } else {
                                Circle()
                                    .fill(RipeCheckTheme.hassOnWhitePill)
                                    .frame(width: 10, height: 10)
                                Text(scored.top.label)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(RipeCheckTheme.skinPaper)
                                Text("\(Int((scored.top.probability * 100).rounded()))%")
                                    .font(RipeCheckTheme.mono(13, weight: .semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(RipeCheckTheme.skinPaper.opacity(0.65))
                            }
                        }
                        .padding(.horizontal, 18)
                        .padding(.vertical, 10)
                        .background(Color.white.opacity(0.94), in: Capsule())

                        // Provenance badge directly below live confidence pill
                        provenancePill(for: scored)
                    }
                }
            }
        } else {
            VStack(spacing: 8) {
                Text(hasActiveModel
                     ? "Fit one avocado inside the square, then capture"
                     : "No validated model — capture still works")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(RipeCheckTheme.skinInk.opacity(0.92))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Color.black.opacity(0.55), in: Capsule())

                // iOS asks for the camera once. After a "no", the only way back is the Settings app.
                if camera.authorizationState == .denied {
                    Button {
                        if let settingsURL = URL(string: UIApplication.openSettingsURLString) {
                            openURL(settingsURL)
                        }
                    } label: {
                        Label("Open Settings", systemImage: "gearshape.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(RipeCheckTheme.skinInk)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .background(.ultraThinMaterial, in: Capsule())
                            .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    }
                    .accessibilityHint("Opens the Settings app, where you can allow the camera for RipeCheck")
                }

                if camera.authorizationState != .authorized {
                    Button {
                        showingSampleDrawer = true
                    } label: {
                        Label("Try a Drawn Sample", systemImage: "leaf.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(RipeCheckTheme.skinPaper)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .background(RipeCheckTheme.flesh, in: Capsule())
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func provenancePill(for scored: ScoredOutcome) -> some View {
        switch scored.resultKind {
        case .simulatedResult:
            HStack(spacing: 5) {
                Image(systemName: "flask.fill")
                    .font(.system(size: 11, weight: .semibold))
                Text("Simulated · Not food-safety advice")
                    .modifier(RipeCheckTheme.badgeTypography)
            }
            .foregroundStyle(RipeCheckTheme.skinTagFg)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(RipeCheckTheme.skinTagBg, in: Capsule())

        case .evaluationResult:
            HStack(spacing: 5) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 11, weight: .semibold))
                Text("Unvalidated · Not food-safety advice")
                    .modifier(RipeCheckTheme.badgeTypography)
            }
            .foregroundStyle(RipeCheckTheme.skinTagFg)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(RipeCheckTheme.skinTagBg, in: Capsule())
            .overlay(Capsule().stroke(RipeCheckTheme.skinTagFg, lineWidth: 1))

        case .result:
            Text("Estimate · Not food-safety advice")
                .modifier(RipeCheckTheme.badgeTypography)
                .foregroundStyle(RipeCheckTheme.skinHass)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(RipeCheckTheme.skinCard.opacity(0.88), in: Capsule())
                .overlay(Capsule().stroke(RipeCheckTheme.skinHass.opacity(0.55), lineWidth: 1))
        }
    }

    // MARK: - Bottom Bar (48pt Photo Library · 76pt/58pt Shutter · 48pt Flip Camera)

    private var bottomBar: some View {
        HStack {
            PhotosPicker(selection: $selectedPhotoItem, matching: .images, photoLibrary: .shared()) {
                Image(systemName: "photo.on.rectangle")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(RipeCheckTheme.skinInk)
                    .frame(width: 48, height: 48)
                    .background(.ultraThinMaterial, in: Circle())
                    .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
            }
            .accessibilityLabel("Photo library")

            Spacer()

            // Shutter: 76pt outer ring / 58pt white disc
            Button {
                Task {
                    await viewModel.captureFromCamera(viewportSize: viewportSize, reticleFraction: reticleFraction)
                }
            } label: {
                ZStack {
                    Circle()
                        .strokeBorder(
                            camera.liveSnapshot?.isStable == true ? RipeCheckTheme.flesh : Color.white,
                            lineWidth: 4
                        )
                        .frame(width: 76, height: 76)
                    Circle()
                        .fill(camera.isSessionRunning ? Color.white : Color.white.opacity(0.35))
                        .frame(width: 58, height: 58)
                }
            }
            .disabled(!camera.isSessionRunning || camera.isCapturingPhoto)
            .accessibilityLabel("Capture photo")

            Spacer()

            if camera.authorizationState == .authorized {
                frostedCircleButton(
                    systemName: "arrow.triangle.2.circlepath.camera",
                    size: 48,
                    accessibilityLabel: "Flip camera",
                    action: { camera.switchCamera() }
                )
            } else {
                frostedCircleButton(
                    systemName: "leaf.fill",
                    size: 48,
                    accessibilityLabel: "Drawn samples",
                    action: { showingSampleDrawer = true }
                )
            }
        }
    }

    private func frostedCircleButton(
        systemName: String,
        size: CGFloat,
        accessibilityLabel: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: size >= 48 ? 20 : 17, weight: .semibold))
                .foregroundStyle(RipeCheckTheme.skinInk)
                .frame(width: size, height: size)
                .background(.ultraThinMaterial, in: Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
        }
        .accessibilityLabel(accessibilityLabel)
    }

    private var cameraFallbackSurface: some View {
        LinearGradient(
            colors: [RipeCheckTheme.skinCard, RipeCheckTheme.skinPaper],
            startPoint: .top,
            endPoint: .bottom
        )
        .ignoresSafeArea()
        .overlay {
            VStack(spacing: 12) {
                Image(systemName: camera.authorizationState == .denied ? "camera.fill.badge.ellipsis" : "camera.viewfinder")
                    .font(.system(size: 32))
                    .foregroundStyle(RipeCheckTheme.flesh)
                Text(camera.authorizationState == .denied ? "Camera access denied" : "Camera unavailable here")
                    .font(RipeCheckTheme.displaySection)
                    .foregroundStyle(RipeCheckTheme.skinInk)
                Text(camera.authorizationState == .denied
                     ? "Allow the camera in Settings to scan. You can also import a photo or try a drawn sample."
                     : "Import a photo from your library or run a procedurally drawn avocado through ripecheck-preprocess-v1.")
                    .font(.footnote)
                    .foregroundStyle(RipeCheckTheme.skinInk.opacity(0.75))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 40)
            }
            .padding(.bottom, 56)
        }
    }
}

struct ProceduralSampleSheet: View {
    @ObservedObject var viewModel: AppViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Computer-generated avocado drawings rendered on device. They test decoding, cropping, quality checks, preprocessing, and refusal banners — they are not photos or evidence about ripeness.")
                        .font(.footnote)
                        .foregroundStyle(RipeCheckTheme.moss)
                }

                Section("Drawn Samples") {
                    ForEach(ProceduralSamples.all) { spec in
                        Button {
                            dismiss()
                            Task {
                                await viewModel.runProceduralSample(spec)
                            }
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: spec.id == .dimOffCentre ? "exclamationmark.triangle.fill" : "leaf.fill")
                                    .foregroundStyle(spec.id == .dimOffCentre ? RipeCheckTheme.pit : RipeCheckTheme.hass)
                                    .frame(width: 28)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(spec.title)
                                        .font(.headline)
                                        .foregroundStyle(RipeCheckTheme.ink)
                                    Text("Drawn as: \(spec.drawnAs)")
                                        .font(.caption)
                                        .foregroundStyle(RipeCheckTheme.moss)
                                    Text(spec.hint)
                                        .font(.caption2)
                                        .foregroundStyle(RipeCheckTheme.moss.opacity(0.8))
                                }
                            }
                            .frame(minHeight: RipeCheckTheme.minTouchTarget)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(RipeCheckTheme.paper.ignoresSafeArea())
            .navigationTitle("Drawn Samples")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }
}
