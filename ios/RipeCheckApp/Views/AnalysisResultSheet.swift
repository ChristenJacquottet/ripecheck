import RipeCheckCore
import SwiftUI

struct AnalysisResultSheet: View {
    let analysis: CompletedAnalysis
    @ObservedObject var viewModel: AppViewModel
    @Environment(\.dismiss) private var dismiss

    #if FIELD_COLLECTOR
    @State private var showingFieldCollectorLogger: Bool = false
    #endif

    private var plain: PlainResult {
        PlainResult.make(from: analysis.outcome, qualityIssue: analysis.quality.issue)
    }

    private var isRefused: Bool {
        if case .unavailable = analysis.outcome { return true }
        return false
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if case .proceduralSample(let spec) = analysis.origin {
                            sampleDisclaimerBanner(spec: spec)
                        }

                        // With no rating to give, the photo check is the result, so it goes first.
                        if isRefused {
                            photoCheckCard
                            headlineCard
                        } else {
                            headlineCard
                            photoCheckCard
                        }

                        if case .scored(let scored) = analysis.outcome {
                            confidenceBreakdownCard(scored: scored)
                        }

                        capturePreviewCard

                        actionButtons
                    }
                    .padding(16)
                }

                // Fixed footnote per Skin & Flesh spec
                VStack(spacing: 0) {
                    Divider().overlay(RipeCheckTheme.rule)
                    Text("Not food-safety advice")
                        .font(.caption)
                        .foregroundStyle(RipeCheckTheme.moss)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .padding(.horizontal, 16)
                        .background(RipeCheckTheme.paper)
                }
            }
            .background(RipeCheckTheme.paper.ignoresSafeArea())
            .navigationTitle("Scan Result")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                        .foregroundStyle(RipeCheckTheme.hass)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .modifier(SheetCornerRadiusModifier(radius: RipeCheckTheme.radiusSheet))
        #if FIELD_COLLECTOR
        .sheet(isPresented: $showingFieldCollectorLogger) {
            FieldCollectorView(viewModel: viewModel, pendingAnalysis: analysis)
        }
        #endif
    }

    // MARK: - Provenance Badges (Skin & Flesh spec)

    @ViewBuilder
    private var provenanceBadgeView: some View {
        switch analysis.outcome {
        case .unavailable:
            // Refused: dashed 1pt moss outline + shield.slash
            HStack(spacing: 6) {
                Image(systemName: "shield.slash")
                    .font(.caption.weight(.semibold))
                Text("No ripeness rating")
                    .modifier(RipeCheckTheme.badgeTypography)
            }
            .foregroundStyle(RipeCheckTheme.moss)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .overlay(
                Capsule()
                    .strokeBorder(RipeCheckTheme.moss, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
            )

        case .error:
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.octagon.fill")
                    .font(.caption.weight(.semibold))
                Text("Analysis error")
                    .modifier(RipeCheckTheme.badgeTypography)
            }
            .foregroundStyle(RipeCheckTheme.fail)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(RipeCheckTheme.fail.opacity(0.12), in: Capsule())

        case .scored(let scored):
            switch scored.resultKind {
            case .simulatedResult:
                // Simulated: tagBg / tagFg + flask
                HStack(spacing: 6) {
                    Image(systemName: "flask.fill")
                        .font(.caption.weight(.semibold))
                    Text("Simulated")
                        .modifier(RipeCheckTheme.badgeTypography)
                }
                .foregroundStyle(RipeCheckTheme.tagFg)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(RipeCheckTheme.tagBg, in: Capsule())

            case .evaluationResult:
                // Unvalidated: tagBg + tagFg 1pt border + warning triangle
                HStack(spacing: 6) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.caption.weight(.semibold))
                    Text("Unvalidated")
                        .modifier(RipeCheckTheme.badgeTypography)
                }
                .foregroundStyle(RipeCheckTheme.tagFg)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(RipeCheckTheme.tagBg, in: Capsule())
                .overlay(Capsule().strokeBorder(RipeCheckTheme.tagFg, lineWidth: 1))

            case .result:
                // Estimate: hass 12% fill + hass text
                HStack(spacing: 6) {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.caption.weight(.semibold))
                    Text("Estimate")
                        .modifier(RipeCheckTheme.badgeTypography)
                }
                .foregroundStyle(RipeCheckTheme.hass)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(RipeCheckTheme.hass.opacity(0.12), in: Capsule())
            }
        }
    }

    // MARK: - Main Headline Card

    private var headlineCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            provenanceBadgeView

            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    Circle()
                        .fill(toneIconBackground)
                        .frame(width: 44, height: 44)
                    Image(systemName: toneIconName)
                        .font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(toneIconForeground)
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text(plain.headline)
                        .font(RipeCheckTheme.displayTitle)
                        .foregroundStyle(RipeCheckTheme.ink)
                    Text(plain.advice)
                        .font(.subheadline)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
            }

            if case .unavailable = analysis.outcome {
                (
                    Text("The usual hand check: ").fontWeight(.medium)
                    + Text("press gently near the stem. A slight give usually means ready.")
                )
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
            } else if case .scored(let scored) = analysis.outcome {
                Text(scored.label)
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay {
            if isRefused {
                RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                    .strokeBorder(RipeCheckTheme.moss, style: StrokeStyle(lineWidth: 1, dash: [6, 4]))
            } else {
                RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                    .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
            }
        }
    }

    private func sampleDisclaimerBanner(spec: ProceduralSampleSpec) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "paintbrush.pointed.fill")
                .foregroundStyle(RipeCheckTheme.hass)
            VStack(alignment: .leading, spacing: 2) {
                Text("Drawn, not a photo")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(RipeCheckTheme.ink)
                #if FIELD_COLLECTOR
                Text("Procedural drawing depicted as: \(spec.drawnAs). Not a photo, and not evidence about ripeness. Samples are never logged to Field Collector.")
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
                #else
                Text("Procedural drawing depicted as: \(spec.drawnAs). Not a photo, and not evidence about ripeness.")
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
                #endif
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
    }

    private var photoCheckCard: some View {
        let check = PhotoCheckSummary.make(from: analysis.quality)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    Circle()
                        .fill(check.passed ? RipeCheckTheme.hass.opacity(0.15) : RipeCheckTheme.tagBg)
                        .frame(width: 44, height: 44)
                    Image(systemName: check.passed ? "camera.viewfinder" : "exclamationmark.triangle.fill")
                        .font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(check.passed ? RipeCheckTheme.hass : RipeCheckTheme.tagFg)
                }
                .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 4) {
                    Text(check.headline)
                        .font(RipeCheckTheme.displayTitle)
                        .foregroundStyle(RipeCheckTheme.ink)
                    Text(check.advice)
                        .font(.subheadline)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
            }

            if check.passed {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(check.passedChecks, id: \.self) { line in
                        Label {
                            Text(line)
                                .foregroundStyle(RipeCheckTheme.ink)
                        } icon: {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(RipeCheckTheme.hass)
                        }
                        .font(.subheadline)
                    }
                }
            }

            if let color = analysis.color {
                HStack(spacing: 12) {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(Color(
                            red: color.meanRed / 255.0,
                            green: color.meanGreen / 255.0,
                            blue: color.meanBlue / 255.0
                        ))
                        .frame(width: 32, height: 32)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
                        )
                        .accessibilityHidden(true)
                    Text(color.summary)
                        .font(.caption)
                        .foregroundStyle(RipeCheckTheme.moss)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RipeCheckTheme.well, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
        )
    }

    private func confidenceBreakdownCard(scored: ScoredOutcome) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Class Scores")
                    .font(RipeCheckTheme.displaySection)
                    .foregroundStyle(RipeCheckTheme.ink)
                Spacer()
                Text(String(format: "%.1f ms", analysis.latencyMs))
                    .font(RipeCheckTheme.mono(12))
                    .monospacedDigit()
                    .foregroundStyle(RipeCheckTheme.moss)
            }

            ForEach(scored.scores) { score in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(score.label)
                            .font(.subheadline.weight(score.id == scored.top.id ? .semibold : .regular))
                            .foregroundStyle(RipeCheckTheme.ink)
                        Spacer()
                        Text("\(Int((score.probability * 100).rounded()))%")
                            .font(RipeCheckTheme.mono(13, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(RipeCheckTheme.ink)
                    }
                    ProgressView(value: min(max(score.probability, 0.0), 1.0))
                        .tint(score.id == scored.top.id ? RipeCheckTheme.hass : RipeCheckTheme.moss.opacity(0.45))
                }
            }

            if scored.isUncertain {
                Text("Top probability (\(Int((scored.top.probability * 100).rounded()))%) is below the refusal threshold (\(Int((scored.minConfidence * 100).rounded()))%), so RipeCheck refuses to commit to a class.")
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
            } else {
                Text("Model \(scored.model.modelId) v\(scored.model.version) · Refusal threshold \(Int((scored.minConfidence * 100).rounded()))%")
                    .font(RipeCheckTheme.mono(11))
                    .monospacedDigit()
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

    private var capturePreviewCard: some View {
        HStack(spacing: 12) {
            Image(uiImage: analysis.image)
                .resizable()
                .scaledToFill()
                .frame(width: 76, height: 76)
                .clipShape(RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text("On-Device Capture")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(RipeCheckTheme.ink)
                    Text(framingBadgeLabel)
                        .font(RipeCheckTheme.mono(10, weight: .semibold))
                        .foregroundStyle(RipeCheckTheme.hass)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(RipeCheckTheme.hass.opacity(0.12), in: Capsule())
                }
                Text("\(analysis.imageSize.width)×\(analysis.imageSize.height) · Crop \(analysis.crop.width)px @(\(analysis.crop.x),\(analysis.crop.y))")
                    .font(RipeCheckTheme.mono(11))
                    .monospacedDigit()
                    .foregroundStyle(RipeCheckTheme.moss)
                Text("Luma \(Int(analysis.quality.metrics.luma.rounded())) · Sharp \(String(format: "%.1f", analysis.quality.metrics.sharpness)) · Centre \(Int((analysis.quality.metrics.centerFocusRatio * 100).rounded()))%")
                    .font(RipeCheckTheme.mono(11))
                    .monospacedDigit()
                    .foregroundStyle(RipeCheckTheme.moss)
                if analysis.exif.exposureEV != nil || analysis.exif.iso != nil || analysis.exif.whiteBalanceKelvin != nil {
                    Text("EV \(analysis.exif.exposureEV.map { String(format: "%+.1f", $0) } ?? "—") · ISO \(analysis.exif.iso.map { String(format: "%.0f", $0) } ?? "—") · WB \(analysis.exif.whiteBalanceKelvin.map { String(format: "%.0fK", $0) } ?? "—")")
                        .font(RipeCheckTheme.mono(11))
                        .monospacedDigit()
                        .foregroundStyle(RipeCheckTheme.hass)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(RipeCheckTheme.card, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: RipeCheckTheme.radiusCard, style: .continuous)
                .strokeBorder(RipeCheckTheme.rule, lineWidth: 1)
        )
    }

    private var actionButtons: some View {
        VStack(spacing: 12) {
            #if FIELD_COLLECTOR
            if analysis.origin.isRealPhoto && viewModel.fieldCollectorEnabled {
                Button {
                    showingFieldCollectorLogger = true
                } label: {
                    Label("Log in Field Collector", systemImage: "tray.and.arrow.down.fill")
                        .font(.headline)
                        .foregroundStyle(RipeCheckTheme.hass)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                        .background(RipeCheckTheme.hass.opacity(0.12), in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
                }
            }
            #endif

            Button {
                dismiss()
            } label: {
                Label("New Scan", systemImage: "camera.viewfinder")
                    .font(.headline)
                    .foregroundStyle(RipeCheckTheme.hassOnFill)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: RipeCheckTheme.minTouchTarget + 4)
                    .background(RipeCheckTheme.hass, in: RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous))
            }
        }
    }

    private var framingBadgeLabel: String {
        switch analysis.framingSource {
        case .foregroundInstanceMask, .attentionSaliency:
            return "Auto-framed"
        case .manualOverride:
            return "Manual crop"
        case .fallbackCenter:
            return "Centred"
        }
    }

    private var toneIconBackground: Color {
        switch plain.tone {
        case .go: return RipeCheckTheme.hass.opacity(0.15)
        case .wait: return RipeCheckTheme.hass.opacity(0.12)
        case .past: return RipeCheckTheme.pit.opacity(0.16)
        case .unsure: return RipeCheckTheme.tagBg
        case .none: return RipeCheckTheme.well
        }
    }

    private var toneIconForeground: Color {
        switch plain.tone {
        case .go, .wait: return RipeCheckTheme.hass
        case .past: return RipeCheckTheme.pit
        case .unsure: return RipeCheckTheme.tagFg
        case .none: return RipeCheckTheme.moss
        }
    }

    private var toneIconName: String {
        switch plain.tone {
        case .go: return "checkmark.circle.fill"
        case .wait: return "hourglass"
        case .past: return "clock"
        case .unsure: return "questionmark.circle.fill"
        case .none: return isRefused ? "shield.slash" : "exclamationmark.octagon"
        }
    }
}

struct SheetCornerRadiusModifier: ViewModifier {
    let radius: CGFloat

    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationCornerRadius(radius)
        } else {
            content
        }
    }
}
