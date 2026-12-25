import PhotosUI
import RipeCheckCore
import RipeCheckFieldCollectorCore
import SwiftUI

struct FruitDetailView: View {
    let track: FruitTrack
    @ObservedObject var viewModel: AppViewModel

    @State private var selectedStage: CutCheckStage? = nil
    @State private var fleshColour: String = ""
    @State private var browning: BrowningLevel? = nil
    @State private var vascularStreaking: Bool = false
    @State private var bruising: Bool = false
    @State private var internalDefect: Bool = false
    @State private var includeReadyDate: Bool = false
    @State private var readyDate: Date = Date()
    @State private var includeReadyEndDate: Bool = false
    @State private var readyEndDate: Date = Date()
    @State private var cutCheckNotes: String = ""
    @State private var cultivar: String = "Hass"
    @State private var cutPhotoPickerItem: PhotosPickerItem?
    @State private var newCutPhoto: UIImage?
    @State private var showingConfirmation: Bool = false
    @State private var savedFeedback: String?

    private var liveTrack: FruitTrack {
        viewModel.fruitTracks.first { $0.fruitId == track.fruitId } ?? track
    }

    var body: some View {
        List {
            retrospectiveGroundTruthSection
            capturesTimelineSection
        }
        .scrollContentBackground(.hidden)
        .background(RipeCheckTheme.paper.ignoresSafeArea())
        .listStyle(.insetGrouped)
        .navigationTitle("Fruit \(liveTrack.fruitId)")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            loadInitialGroundTruth()
        }
        .onChange(of: cutPhotoPickerItem) { newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self),
                   let uiImage = UIImage(data: data) {
                    newCutPhoto = ImagePixelExtractor.normalizeOrientation(uiImage)
                }
                cutPhotoPickerItem = nil
            }
        }
        .confirmationDialog(
            "Save retrospective cut check for \(liveTrack.fruitId)?",
            isPresented: $showingConfirmation,
            titleVisibility: .visible
        ) {
            Button("Confirm & Save") {
                saveGroundTruth()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Ground truth updates propagate to all logged scans for \(liveTrack.fruitId).")
        }
    }

    private var retrospectiveGroundTruthSection: some View {
        Section {
            if let role = liveTrack.fruitMetadata?.splitRole {
                HStack {
                    Text("Split Role")
                    Spacer()
                    Text(role.displayName)
                        .font(RipeCheckTheme.mono(12))
                        .foregroundStyle(RipeCheckTheme.moss)
                }
            }

            Picker("True Stage at Cut", selection: $selectedStage) {
                Text("Not recorded").tag(Optional<CutCheckStage>.none)
                ForEach(CutCheckStage.allCases) { stage in
                    Text(stage.displayName).tag(Optional(stage))
                }
            }
            TextField("Flesh colour (optional)", text: $fleshColour)
            Picker("Browning", selection: $browning) {
                Text("Not recorded").tag(Optional<BrowningLevel>.none)
                ForEach(BrowningLevel.allCases) { level in
                    Text(level.displayName).tag(Optional(level))
                }
            }
            Toggle("Vascular streaking", isOn: $vascularStreaking)
                .tint(RipeCheckTheme.hass)
            Toggle("Bruising", isOn: $bruising)
                .tint(RipeCheckTheme.hass)
            Toggle("Internal defect (inedible)", isOn: $internalDefect)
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

            PhotosPicker(selection: $cutPhotoPickerItem, matching: .images, photoLibrary: .shared()) {
                Label("Attach / Replace Cut Photo (Optional)", systemImage: "photo.badge.plus")
                    .foregroundStyle(RipeCheckTheme.hass)
            }

            if let preview = newCutPhoto ?? existingCutPhoto() {
                Image(uiImage: preview)
                    .resizable()
                    .scaledToFill()
                    .frame(height: 120)
                    .clipShape(RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
            }

            TextField("Cultivar (e.g. Hass)", text: $cultivar)
            TextField("Flesh / cut-check notes", text: $cutCheckNotes)

            Button {
                showingConfirmation = true
            } label: {
                Label("Save Retrospective Ground Truth", systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle((selectedStage != nil || includeReadyDate) ? RipeCheckTheme.hass : RipeCheckTheme.moss)
            }
            .disabled(selectedStage == nil && !includeReadyDate)

            if let savedFeedback {
                Text(savedFeedback)
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.hass)
            }
        } header: {
            Text("Retrospective Cut-Check & Eating Window")
        } footer: {
            Text("Backward-labelling protocol (docs/DATA_PROTOCOL.md): enter the true ready date and internal flesh observations when you cut this fruit.")
        }
    }

    private var capturesTimelineSection: some View {
        Section("Logged Scans (\(liveTrack.captures.count))") {
            if liveTrack.captures.isEmpty {
                Text("No photos logged for \(liveTrack.fruitId) yet.")
                    .font(.footnote)
                    .foregroundStyle(RipeCheckTheme.moss)
            } else {
                ForEach(liveTrack.captures) { record in
                    captureRow(record: record)
                }
                .onDelete { offsets in
                    for idx in offsets {
                        let rec = liveTrack.captures[idx]
                        viewModel.deleteCapture(sampleId: rec.sampleId)
                    }
                }
            }
        }
    }

    private func captureRow(record: FieldCaptureRecord) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if let photoURL = viewModel.photoURL(for: record),
               let uiImage = UIImage(contentsOfFile: photoURL.path) {
                Image(uiImage: uiImage)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 64, height: 64)
                    .clipShape(RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
            } else {
                RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                    .fill(RipeCheckTheme.well)
                    .frame(width: 64, height: 64)
                    .overlay(Image(systemName: "photo").foregroundStyle(RipeCheckTheme.moss))
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(record.sampleId)
                        .font(RipeCheckTheme.mono(12, weight: .semibold))
                        .foregroundStyle(RipeCheckTheme.ink)
                    Spacer()
                    if record.syncedAt != nil {
                        Image(systemName: "checkmark.icloud.fill")
                            .font(.caption)
                            .foregroundStyle(RipeCheckTheme.hass)
                    }
                }
                Text("Status: \(record.status) · Firmness: \(record.perceivedFirmness.map { "\($0)/5" } ?? "Not checked")")
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
                Text("Crop \(record.crop.size)px @(\(record.crop.x),\(record.crop.y)) · EV \(record.exif.exposureEV.map { String(format: "%+.1f", $0) } ?? "—") · ISO \(record.exif.iso.map { String(format: "%.0f", $0) } ?? "—") · WB \(record.exif.whiteBalanceKelvin.map { String(format: "%.0fK", $0) } ?? "—")")
                    .font(RipeCheckTheme.mono(10))
                    .monospacedDigit()
                    .foregroundStyle(RipeCheckTheme.moss)
                Text("SHA-256: \(String(record.photoSHA256.prefix(16)))…")
                    .font(RipeCheckTheme.mono(10))
                    .foregroundStyle(RipeCheckTheme.moss.opacity(0.8))
                if !record.notes.isEmpty {
                    Text(record.notes)
                        .font(.caption2)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func existingCutPhoto() -> UIImage? {
        guard let gt = liveTrack.groundTruth,
              let url = viewModel.cutPhotoURL(for: gt) else { return nil }
        return UIImage(contentsOfFile: url.path)
    }

    private func loadInitialGroundTruth() {
        guard let gt = liveTrack.groundTruth else { return }
        selectedStage = gt.cutCheckStage
        fleshColour = gt.fleshColour ?? ""
        browning = gt.browning
        vascularStreaking = gt.vascularStreaking
        bruising = gt.bruising
        internalDefect = gt.internalDefect
        if let rd = gt.readyDate, let parsed = parseCalendarDate(rd) {
            readyDate = parsed
            includeReadyDate = true
        }
        if let red = gt.readyEndDate, let parsed = parseCalendarDate(red) {
            readyEndDate = parsed
            includeReadyEndDate = true
        }
        cutCheckNotes = gt.cutCheckNotes
        cultivar = gt.cultivar
    }

    private func saveGroundTruth() {
        let readyStr = includeReadyDate ? FieldCollectorStore.calendarDateString(readyDate) : nil
        let endStr = includeReadyEndDate ? FieldCollectorStore.calendarDateString(readyEndDate) : nil
        let trimmedFlesh = fleshColour.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try viewModel.updateGroundTruth(
                fruitId: liveTrack.fruitId,
                readyDate: readyStr,
                readyEndDate: endStr,
                cutCheckStage: selectedStage,
                fleshColour: trimmedFlesh.isEmpty ? nil : trimmedFlesh,
                browning: browning,
                vascularStreaking: vascularStreaking,
                bruising: bruising,
                internalDefect: internalDefect,
                cutPhoto: newCutPhoto,
                cutCheckNotes: cutCheckNotes,
                cultivar: cultivar
            )
            savedFeedback = "Ground truth saved for \(liveTrack.fruitId)."
        } catch {
            viewModel.alertErrorMessage = error.localizedDescription
        }
    }

    private func parseCalendarDate(_ raw: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: raw)
    }
}
