import PhotosUI
import RipeCheckCore
import RipeCheckFieldCollectorCore
import SwiftUI

private enum FieldCollectorStep: Int, CaseIterable, Identifiable {
    case fruitId = 0
    case firmness = 1
    case cutCheck = 2

    var id: Int { rawValue }

    var title: String {
        switch self {
        case .fruitId: return "1. Fruit ID"
        case .firmness: return "2. Firmness"
        case .cutCheck: return "3. Cut check"
        }
    }
}

/// Private owner Field Collector sheet implementing the 3-step segmented stepper:
/// 1. Fruit ID (mono, uppercase, up to 32 chars `[A-Za-z0-9_-]`, recent ID chips)
/// 2. Firmness 1–5 (5 tiles, default "Not checked", note "Logged only. Not used in the answer.")
/// 3. Cut check (flesh colour, browning none/slight/heavy, vascular streaking, bruising, optional cut photo) behind confirmation
struct FieldCollectorView: View {
    @ObservedObject var viewModel: AppViewModel
    let pendingAnalysis: CompletedAnalysis?

    @Environment(\.dismiss) private var dismiss

    @State private var activeStep: FieldCollectorStep = .fruitId
    @State private var fruitIdInput: String = ""
    @State private var splitRole: FieldSplitRole = .train
    /// Default is `nil` ("Not checked") per Skin & Flesh spec.
    @State private var perceivedFirmness: Int? = nil
    @State private var captureNotes: String = ""
    @State private var savedSampleId: String?

    // Step 3: Cut check fields (optional with NO pre-filled defaults; gated behind confirmation dialog)
    @State private var cutStage: CutCheckStage? = nil
    @State private var fleshColour: String? = nil
    @State private var browning: BrowningLevel? = nil
    @State private var vascularStreaking: Bool = false
    @State private var bruising: Bool = false
    @State private var internalDefect: Bool = false
    @State private var includeReadyDate: Bool = false
    @State private var readyDate: Date = Date()
    @State private var includeReadyEndDate: Bool = false
    @State private var readyEndDate: Date = Date()
    @State private var cultivar: String = "Hass"
    @State private var cutNotes: String = ""
    @State private var cutPhotoPickerItem: PhotosPickerItem?
    @State private var cutPhotoImage: UIImage?
    @State private var showingCutCheckConfirmation: Bool = false

    @State private var statusBanner: String?
    @State private var errorBanner: String?

    private let fleshColourPresets = ["Pale green", "Creamy yellow", "Dark yellow", "Browned"]
    private let firmnessTiles: [(level: Int, label: String)] = [
        (1, "Rock hard"),
        (2, "Firm"),
        (3, "Slight give"),
        (4, "Soft"),
        (5, "Very soft"),
    ]

    init(viewModel: AppViewModel, pendingAnalysis: CompletedAnalysis? = nil) {
        self.viewModel = viewModel
        self.pendingAnalysis = pendingAnalysis
    }

    private var normalizedFruitId: String? {
        FieldCollectorStore.normaliseFruitId(fruitIdInput)
    }

    private var existingFruitSplitRole: FieldSplitRole? {
        guard let fruitId = normalizedFruitId else { return nil }
        return viewModel.fruitTracks.first { $0.fruitId == fruitId }?.fruitMetadata?.splitRole
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    privacyAndSyncChipRow

                    // 3-step segmented stepper
                    Picker("Field Collector Step", selection: $activeStep) {
                        ForEach(FieldCollectorStep.allCases) { step in
                            Text(step.title).tag(step)
                        }
                    }
                    .pickerStyle(.segmented)

                    switch activeStep {
                    case .fruitId:
                        stepOneFruitIdCard
                    case .firmness:
                        stepTwoFirmnessCard
                    case .cutCheck:
                        stepThreeCutCheckCard
                    }

                    if let statusBanner {
                        Text(statusBanner)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(RipeCheckTheme.hass)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RipeCheckTheme.hass.opacity(0.12), in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                    }

                    if let errorBanner {
                        Text(errorBanner)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(RipeCheckTheme.fail)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RipeCheckTheme.fail.opacity(0.12), in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                    }

                    trackedFruitsSection
                    exportSection
                }
                .padding(16)
            }
            .background(RipeCheckTheme.paper.ignoresSafeArea())
            .navigationTitle("Field Collector")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                        .foregroundStyle(RipeCheckTheme.hass)
                }
            }
            .onAppear {
                if fruitIdInput.isEmpty, let latest = viewModel.fruitTracks.last?.fruitId {
                    fruitIdInput = latest
                }
            }
            .onChange(of: cutPhotoPickerItem) { newItem in
                guard let newItem else { return }
                Task {
                    if let data = try? await newItem.loadTransferable(type: Data.self),
                       let uiImage = UIImage(data: data) {
                        cutPhotoImage = ImagePixelExtractor.normalizeOrientation(uiImage)
                    }
                    cutPhotoPickerItem = nil
                }
            }
            .confirmationDialog(
                "Confirm destructive cut check?",
                isPresented: $showingCutCheckConfirmation,
                titleVisibility: .visible
            ) {
                Button("Save Cut Check for \(normalizedFruitId ?? "Fruit")") {
                    commitCutCheck()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This links the true internal stage, ready dates, browning, and cut photo to every logged scan for \(normalizedFruitId ?? "this fruit").")
            }
        }
        .presentationDetents([.large])
        .modifier(SheetCornerRadiusModifier(radius: RipeCheckTheme.radiusSheet))
    }

    // MARK: - Privacy / Sync Indicator Chip

    private var privacyAndSyncChipRow: some View {
        HStack(spacing: 8) {
            if viewModel.syncConfig.isConfiguredAndEnabled {
                HStack(spacing: 6) {
                    Image(systemName: "icloud.and.arrow.up.fill")
                        .font(.caption.weight(.semibold))
                    Text("Owner Sync Configured")
                        .font(.caption.weight(.semibold))
                }
                .foregroundStyle(RipeCheckTheme.hass)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(RipeCheckTheme.hass.opacity(0.12), in: Capsule())

                Spacer()

                Button {
                    Task { await viewModel.triggerPrivateOwnerSync() }
                } label: {
                    HStack(spacing: 6) {
                        if viewModel.isSyncing {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "arrow.triangle.2.circlepath")
                        }
                        Text("Sync Now")
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(RipeCheckTheme.hassOnFill)
                    .padding(.horizontal, 14)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget)
                    .background(RipeCheckTheme.hass, in: Capsule())
                }
                .disabled(viewModel.isSyncing)
            } else {
                HStack(spacing: 6) {
                    Image(systemName: "iphone")
                        .font(.caption.weight(.semibold))
                    Text("Stays on this iPhone")
                        .font(.caption.weight(.semibold))
                }
                .foregroundStyle(RipeCheckTheme.moss)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(RipeCheckTheme.well, in: Capsule())

                Spacer()
            }
        }
    }

    // MARK: - Step 1: Fruit ID

    private var stepOneFruitIdCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Fruit ID")
                .font(RipeCheckTheme.displaySection)
                .foregroundStyle(RipeCheckTheme.ink)

            Text("Uppercase, up to 32 characters (A–Z, 0–9, _ or -). Never mark the fruit itself — number cups or tray slots.")
                .font(.caption)
                .foregroundStyle(RipeCheckTheme.moss)

            TextField("E.G. A01", text: $fruitIdInput)
                .font(RipeCheckTheme.mono(18, weight: .semibold))
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .onChange(of: fruitIdInput) { newVal in
                    let upper = newVal.uppercased()
                    let filtered = String(upper.filter { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }.prefix(32))
                    if filtered != newVal {
                        fruitIdInput = filtered
                    }
                }
                .padding(.horizontal, 14)
                .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                        .strokeBorder(normalizedFruitId != nil || fruitIdInput.isEmpty ? RipeCheckTheme.rule : RipeCheckTheme.fail, lineWidth: 1)
                )

            if !viewModel.fruitTracks.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Recent Fruit IDs")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.moss)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(viewModel.fruitTracks.prefix(16)) { track in
                                let selected = (fruitIdInput == track.fruitId)
                                Button {
                                    fruitIdInput = track.fruitId
                                } label: {
                                    Text(track.fruitId)
                                        .font(RipeCheckTheme.mono(13, weight: .semibold))
                                        .foregroundStyle(selected ? RipeCheckTheme.hassOnFill : RipeCheckTheme.ink)
                                        .padding(.horizontal, 14)
                                        .frame(minHeight: RipeCheckTheme.minTouchTarget)
                                        .background(
                                            selected ? RipeCheckTheme.hass : RipeCheckTheme.well,
                                            in: Capsule()
                                        )
                                }
                            }
                        }
                    }
                }
            }

            // Pre-capture split role (immutable once assigned on first capture)
            VStack(alignment: .leading, spacing: 6) {
                Text("Dataset Split Role")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(RipeCheckTheme.moss)
                if let lockedRole = existingFruitSplitRole, lockedRole != .unassigned {
                    HStack(spacing: 6) {
                        Image(systemName: "lock.fill")
                            .font(.caption2)
                        Text("Locked: \(lockedRole.displayName)")
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(RipeCheckTheme.moss)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(RipeCheckTheme.well, in: Capsule())
                } else {
                    Picker("Split Role", selection: $splitRole) {
                        ForEach(FieldSplitRole.assignableCases) { role in
                            Text(role.displayName).tag(role)
                        }
                    }
                    .pickerStyle(.segmented)
                }
            }

            Button {
                activeStep = .firmness
            } label: {
                Text("Continue to Firmness")
                    .font(.headline)
                    .foregroundStyle(RipeCheckTheme.hassOnFill)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                    .background(
                        normalizedFruitId != nil ? RipeCheckTheme.hass : RipeCheckTheme.moss.opacity(0.35),
                        in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                    )
            }
            .disabled(normalizedFruitId == nil)
        }
        .padding(16)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
        )
    }

    // MARK: - Step 2: Firmness 1–5

    private var stepTwoFirmnessCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Firmness (1–5)")
                    .font(RipeCheckTheme.displaySection)
                    .foregroundStyle(RipeCheckTheme.ink)
                Spacer()
                Text(perceivedFirmness.map { "\($0) / 5" } ?? "Not checked")
                    .font(RipeCheckTheme.mono(13, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(perceivedFirmness != nil ? RipeCheckTheme.hass : RipeCheckTheme.moss)
            }

            Text("Logged only. Not used in the answer.")
                .font(.caption.weight(.medium))
                .foregroundStyle(RipeCheckTheme.moss)

            VStack(spacing: 8) {
                ForEach(firmnessTiles, id: \.level) { tile in
                    let isSelected = (perceivedFirmness == tile.level)
                    Button {
                        perceivedFirmness = isSelected ? nil : tile.level
                    } label: {
                        HStack(spacing: 12) {
                            Text("\(tile.level)")
                                .font(RipeCheckTheme.mono(15, weight: .bold))
                                .monospacedDigit()
                                .frame(width: 28, height: 28)
                                .background(
                                    isSelected ? RipeCheckTheme.hassOnFill.opacity(0.2) : RipeCheckTheme.card,
                                    in: Circle()
                                )
                            Text(tile.label)
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            if isSelected {
                                Image(systemName: "checkmark.circle.fill")
                            }
                        }
                        .foregroundStyle(isSelected ? RipeCheckTheme.hassOnFill : RipeCheckTheme.ink)
                        .padding(.horizontal, 14)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: RipeCheckTheme.minTouchTarget + 2)
                        .background(
                            isSelected ? RipeCheckTheme.hass : RipeCheckTheme.well,
                            in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                        )
                    }
                }
            }

            if perceivedFirmness != nil {
                Button("Reset to Not checked") {
                    perceivedFirmness = nil
                }
                .font(.footnote.weight(.medium))
                .foregroundStyle(RipeCheckTheme.moss)
                .frame(minHeight: RipeCheckTheme.minTouchTarget)
            }

            TextField("Lighting / storage notes (optional)", text: $captureNotes)
                .padding(.horizontal, 12)
                .frame(minHeight: RipeCheckTheme.minTouchTarget)
                .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))

            if let pendingAnalysis, pendingAnalysis.origin.isRealPhoto {
                Button {
                    savePendingPhotoCapture(pendingAnalysis)
                } label: {
                    Label(
                        savedSampleId == nil ? "Save Photo & Log Locally" : "Saved (\(savedSampleId!))",
                        systemImage: savedSampleId == nil ? "square.and.arrow.down.fill" : "checkmark.circle.fill"
                    )
                    .font(.headline)
                    .foregroundStyle(RipeCheckTheme.hassOnFill)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                    .background(
                        normalizedFruitId != nil ? RipeCheckTheme.hass : RipeCheckTheme.moss.opacity(0.35),
                        in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                    )
                }
                .disabled(normalizedFruitId == nil || savedSampleId != nil)
            } else {
                Text("Capture a photo in the viewfinder to attach this firmness reading to an image, or move to Cut check to update retrospective ground truth.")
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
            }
        }
        .padding(16)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
        )
    }

    // MARK: - Step 3: Cut Check (behind confirmation)

    private var stepThreeCutCheckCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Cut Check (Ground Truth)")
                .font(RipeCheckTheme.displaySection)
                .foregroundStyle(RipeCheckTheme.ink)

            Text("Record after cutting fruit \(normalizedFruitId ?? "—"). Updates all historical photos for this Fruit ID.")
                .font(.caption)
                .foregroundStyle(RipeCheckTheme.moss)

            // True Stage (exact 4-class contract; explicit selection required, no pre-filled default)
            VStack(alignment: .leading, spacing: 6) {
                Text("True Stage (Required)")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(RipeCheckTheme.moss)
                Picker("True Stage", selection: $cutStage) {
                    Text("Select observed stage…").tag(Optional<CutCheckStage>.none)
                    ForEach(CutCheckStage.allCases) { stage in
                        Text(stage.displayName).tag(Optional(stage))
                    }
                }
                .pickerStyle(.menu)
                .frame(minHeight: RipeCheckTheme.minTouchTarget, alignment: .leading)
                .tint(RipeCheckTheme.hass)
            }

            // Flesh Colour (optional, no pre-filled default)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Flesh Colour (Optional)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.moss)
                    Spacer()
                    Text(fleshColour ?? "Not recorded")
                        .font(.caption)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(fleshColourPresets, id: \.self) { preset in
                            let selected = (fleshColour == preset)
                            Button {
                                fleshColour = selected ? nil : preset
                            } label: {
                                Text(preset)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(selected ? RipeCheckTheme.hassOnFill : RipeCheckTheme.ink)
                                    .padding(.horizontal, 12)
                                    .frame(minHeight: RipeCheckTheme.minTouchTarget)
                                    .background(selected ? RipeCheckTheme.hass : RipeCheckTheme.well, in: Capsule())
                            }
                        }
                    }
                }
            }

            // Browning (optional: none / slight / heavy)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Browning (Optional)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.moss)
                    Spacer()
                    Text(browning?.displayName ?? "Not recorded")
                        .font(.caption)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
                HStack(spacing: 8) {
                    ForEach(BrowningLevel.allCases) { level in
                        let selected = (browning == level)
                        Button {
                            browning = selected ? nil : level
                        } label: {
                            Text(level.displayName)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(selected ? RipeCheckTheme.hassOnFill : RipeCheckTheme.ink)
                                .frame(maxWidth: .infinity)
                                .frame(minHeight: RipeCheckTheme.minTouchTarget)
                                .background(selected ? RipeCheckTheme.hass : RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                        }
                    }
                }
            }

            Toggle("Vascular streaking", isOn: $vascularStreaking)
                .tint(RipeCheckTheme.hass)
            Toggle("Bruising", isOn: $bruising)
                .tint(RipeCheckTheme.hass)
            Toggle("Internal defect (inedible — separate from stage)", isOn: $internalDefect)
                .tint(RipeCheckTheme.hass)

            Toggle("Record Ready Date (first day ready)", isOn: $includeReadyDate)
                .tint(RipeCheckTheme.hass)
            if includeReadyDate {
                DatePicker("Ready Date", selection: $readyDate, displayedComponents: .date)
                    .tint(RipeCheckTheme.hass)
            }

            Toggle("Record Ready End Date (last good day)", isOn: $includeReadyEndDate)
                .tint(RipeCheckTheme.hass)
            if includeReadyEndDate {
                DatePicker("Ready End Date", selection: $readyEndDate, displayedComponents: .date)
                    .tint(RipeCheckTheme.hass)
            }

            // Optional Cut Photo
            HStack(spacing: 12) {
                PhotosPicker(selection: $cutPhotoPickerItem, matching: .images, photoLibrary: .shared()) {
                    Label(cutPhotoImage == nil ? "Attach Cut Photo (Optional)" : "Replace Cut Photo", systemImage: "photo.badge.plus")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.hass)
                        .padding(.horizontal, 12)
                        .frame(minHeight: RipeCheckTheme.minTouchTarget)
                        .background(RipeCheckTheme.hass.opacity(0.12), in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                }
                if let cutPhotoImage {
                    Image(uiImage: cutPhotoImage)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            }

            TextField("Cultivar (default Hass)", text: $cultivar)
                .padding(.horizontal, 12)
                .frame(minHeight: RipeCheckTheme.minTouchTarget)
                .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))

            TextField("Additional internal notes (optional)", text: $cutNotes)
                .padding(.horizontal, 12)
                .frame(minHeight: RipeCheckTheme.minTouchTarget)
                .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))

            Button {
                showingCutCheckConfirmation = true
            } label: {
                Label("Confirm & Save Cut Check", systemImage: "checkmark.seal.fill")
                    .font(.headline)
                    .foregroundStyle(RipeCheckTheme.hassOnFill)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                    .background(
                        (normalizedFruitId != nil && cutStage != nil) ? RipeCheckTheme.hass : RipeCheckTheme.moss.opacity(0.35),
                        in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                    )
            }
            .disabled(normalizedFruitId == nil || cutStage == nil)
        }
        .padding(16)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
        )
    }

    // MARK: - Tracked Avocados & Export

    private var trackedFruitsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Tracked Fruits (\(viewModel.fruitTracks.count))")
                .font(RipeCheckTheme.displaySection)
                .foregroundStyle(RipeCheckTheme.ink)

            if viewModel.fruitTracks.isEmpty {
                Text("No fruits logged on this iPhone yet.")
                    .font(.footnote)
                    .foregroundStyle(RipeCheckTheme.moss)
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
            } else {
                VStack(spacing: 8) {
                    ForEach(viewModel.fruitTracks) { track in
                        NavigationLink {
                            FruitDetailView(track: track, viewModel: viewModel)
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack(spacing: 8) {
                                        Text(track.fruitId)
                                            .font(RipeCheckTheme.mono(15, weight: .bold))
                                            .foregroundStyle(RipeCheckTheme.ink)
                                        if let stage = track.groundTruth?.cutCheckStage {
                                            Text(stage.rawValue.uppercased())
                                                .font(.caption2.weight(.bold))
                                                .foregroundStyle(RipeCheckTheme.hass)
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 3)
                                                .background(RipeCheckTheme.hass.opacity(0.12), in: Capsule())
                                        } else {
                                            Text("AWAITING CUT")
                                                .font(.caption2.weight(.bold))
                                                .foregroundStyle(RipeCheckTheme.tagFg)
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 3)
                                                .background(RipeCheckTheme.tagBg, in: Capsule())
                                        }
                                    }
                                    Text("\(track.captures.count) scan(s)" + (track.groundTruth?.readyDate.map { " · Ready \($0)" } ?? ""))
                                        .font(.caption)
                                        .foregroundStyle(RipeCheckTheme.moss)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(RipeCheckTheme.moss)
                            }
                            .padding(14)
                            .frame(minHeight: RipeCheckTheme.minTouchTarget)
                            .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                                    .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
                            )
                        }
                    }
                }
            }
        }
    }

    private var exportSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                do {
                    let bundle = try viewModel.exportFieldBundle()
                    errorBanner = nil
                    statusBanner = "Exported \(bundle.recordCount) record(s) and \(bundle.photoCount) JPEG(s)."
                } catch {
                    errorBanner = error.localizedDescription
                }
            } label: {
                Label("Export JSONL + ground-truth.csv + Photos", systemImage: "square.and.arrow.up")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(RipeCheckTheme.hass)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget)
                    .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                            .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
                    )
            }

            if let bundleURL = viewModel.exportedBundleURL {
                ShareLink(item: bundleURL) {
                    Label("Share Exported Bundle", systemImage: "folder")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.hassOnFill)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: RipeCheckTheme.minTouchTarget)
                        .background(RipeCheckTheme.hass, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                }
            }

            if let syncStatus = viewModel.syncStatusMessage {
                Text(syncStatus)
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
            }
        }
    }

    // MARK: - Actions

    private func savePendingPhotoCapture(_ analysis: CompletedAnalysis) {
        errorBanner = nil
        guard let fruitId = normalizedFruitId else {
            errorBanner = FieldCollectorError.invalidFruitId(fruitIdInput).localizedDescription
            return
        }
        do {
            let record = try viewModel.logCaptureToFieldCollector(
                analysis: analysis,
                fruitId: fruitId,
                splitRole: existingFruitSplitRole ?? splitRole,
                perceivedFirmness: perceivedFirmness,
                notes: captureNotes
            )
            savedSampleId = record.sampleId
            statusBanner = "Saved \(record.sampleId).jpg locally with SHA-256 & EXIF telemetry."
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    private func commitCutCheck() {
        errorBanner = nil
        guard let fruitId = normalizedFruitId else {
            errorBanner = FieldCollectorError.invalidFruitId(fruitIdInput).localizedDescription
            return
        }
        guard let chosenStage = cutStage else {
            errorBanner = "Choose the observed true stage before saving a cut check."
            return
        }
        let readyStr = includeReadyDate ? FieldCollectorStore.calendarDateString(readyDate) : nil
        let endStr = includeReadyEndDate ? FieldCollectorStore.calendarDateString(readyEndDate) : nil
        do {
            try viewModel.updateGroundTruth(
                fruitId: fruitId,
                readyDate: readyStr,
                readyEndDate: endStr,
                cutCheckStage: chosenStage,
                fleshColour: fleshColour,
                browning: browning,
                vascularStreaking: vascularStreaking,
                bruising: bruising,
                internalDefect: internalDefect,
                cutPhoto: cutPhotoImage,
                cutCheckNotes: cutNotes,
                cultivar: cultivar
            )
            statusBanner = "Saved cut check for \(fruitId) (\(chosenStage.displayName))."
        } catch {
            errorBanner = error.localizedDescription
        }
    }
}
