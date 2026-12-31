import Foundation

public enum AppMode: String, Codable, CaseIterable, Sendable {
    /// Default public mode: only loads a released model that passed the evaluation gate.
    /// With no released model bundled, every scan ends in `.unavailable(.noModel)`.
    case local
    /// Synthetic fixture plumbing mode: every answer is badged *Simulated*.
    case simulation
    /// Candidate evaluation mode: every answer is badged *Unvalidated*.
    case evaluation

    public var displayName: String {
        switch self {
        case .local:
            return "Standard"
        case .evaluation:
            return "Evaluation"
        case .simulation:
            return "Simulation"
        }
    }

    public var permittedKinds: Set<ModelKind> {
        switch self {
        case .local:
            return [.released]
        case .simulation:
            return [.syntheticFixture]
        case .evaluation:
            return [.syntheticFixture, .smoke, .candidate, .released]
        }
    }
}

public enum UnavailableReason: String, Codable, Equatable, Sendable {
    case noModel = "no-model"
    case modelNotFound = "model-not-found"
    case invalidMetadata = "invalid-metadata"
    case unknownClassMap = "unknown-class-map"
    case modelNotPermitted = "model-not-permitted"
    case checksumMismatch = "checksum-mismatch"
    case incompatibleModel = "incompatible-model"
    case runtimeUnavailable = "runtime-unavailable"
}

public enum ErrorReason: String, Codable, Equatable, Sendable {
    case malformedOutput = "malformed-output"
    case nonFiniteOutput = "non-finite-output"
    case outOfRangeOutput = "out-of-range-output"
    case inferenceFailed = "inference-failed"
    case preprocessFailed = "preprocess-failed"
}

public struct ClassScore: Equatable, Hashable, Codable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let probability: Double

    public init(id: String, label: String, probability: Double) {
        self.id = id
        self.label = label
        self.probability = probability
    }
}

public enum ResultStatus: String, Codable, Equatable, Sendable {
    case simulatedResult = "simulated-result"
    case evaluationResult = "evaluation-result"
    case result = "result"
}

public struct ModelIdentity: Equatable, Hashable, Codable, Sendable {
    public let modelId: String
    public let version: String
    public let kind: ModelKind

    public init(modelId: String, version: String, kind: ModelKind) {
        self.modelId = modelId
        self.version = version
        self.kind = kind
    }
}

public struct ScoredOutcome: Equatable, Codable, Sendable {
    public let isUncertain: Bool
    /// Status the result would have had without the uncertainty threshold.
    public let resultKind: ResultStatus
    /// Mandatory provenance label rendered alongside every score.
    public let label: String
    public let top: ClassScore
    public let scores: [ClassScore]
    public let minConfidence: Double
    public let model: ModelIdentity

    public init(
        isUncertain: Bool,
        resultKind: ResultStatus,
        label: String,
        top: ClassScore,
        scores: [ClassScore],
        minConfidence: Double,
        model: ModelIdentity
    ) {
        self.isUncertain = isUncertain
        self.resultKind = resultKind
        self.label = label
        self.top = top
        self.scores = scores
        self.minConfidence = minConfidence
        self.model = model
    }

    public var statusString: String {
        isUncertain ? "uncertain" : resultKind.rawValue
    }

    public var provenanceBadge: String {
        switch resultKind {
        case .simulatedResult:
            return "Simulated"
        case .evaluationResult:
            return "Unvalidated"
        case .result:
            return "Estimate"
        }
    }
}

/// Every path that is not a verified model output resolves to `.unavailable` or `.error` —
/// never to a ripeness class.
public enum AnalysisOutcome: Equatable, Sendable {
    case unavailable(reason: UnavailableReason, detail: String)
    case error(reason: ErrorReason, detail: String)
    case scored(ScoredOutcome)

    public var statusString: String {
        switch self {
        case .unavailable:
            return "unavailable"
        case .error:
            return "error"
        case .scored(let s):
            return s.statusString
        }
    }

    public var scoredValue: ScoredOutcome? {
        if case .scored(let s) = self { return s }
        return nil
    }
}

public enum OutcomeLabels {
    public static let simulation = "Simulated output — not a ripeness assessment"
    public static let evaluation = "Evaluation mode — unvalidated model output, not a ripeness assessment"
    public static let released = "Model estimate from a photo — not food-safety advice"
}

public enum OutcomeInterpreter {
    public static let probabilitySumTolerance: Double = 1e-3

    public static func resultKind(mode: AppMode, kind: ModelKind) -> ResultStatus {
        if kind == .syntheticFixture || mode == .simulation {
            return .simulatedResult
        }
        if mode == .evaluation || kind != .released {
            return .evaluationResult
        }
        return .result
    }

    public static func label(for resultKind: ResultStatus) -> String {
        switch resultKind {
        case .simulatedResult:
            return OutcomeLabels.simulation
        case .evaluationResult:
            return OutcomeLabels.evaluation
        case .result:
            return OutcomeLabels.released
        }
    }

    public static func softmax(_ values: [Double]) -> [Double] {
        guard let maxVal = values.max() else { return [] }
        let exps = values.map { exp($0 - maxVal) }
        let sum = exps.reduce(0.0, +)
        return exps.map { $0 / sum }
    }

    /// Pure, deterministic conversion of raw model outputs into an `AnalysisOutcome`.
    public static func interpret(
        metadata: ModelMetadata,
        raw: [Double]?,
        mode: AppMode
    ) -> AnalysisOutcome {
        let n = metadata.classes.count
        guard let raw, !raw.isEmpty else {
            return .error(reason: .malformedOutput, detail: "The model returned an empty output.")
        }
        guard raw.count == n else {
            return .error(
                reason: .malformedOutput,
                detail: "Expected \(n) scores (one per class) but received \(raw.count)."
            )
        }
        guard raw.allSatisfy(\.isFinite) else {
            return .error(reason: .nonFiniteOutput, detail: "The model returned NaN or infinite scores.")
        }

        let probabilities: [Double]
        switch metadata.output.type {
        case .logits:
            let scaled = raw.map { $0 / metadata.output.temperature }
            probabilities = softmax(scaled)
        case .probabilities:
            let sum = raw.reduce(0.0, +)
            let anyOutOfRange = raw.contains { $0 < 0.0 || $0 > 1.0 }
            if anyOutOfRange || abs(sum - 1.0) > probabilitySumTolerance {
                return .error(
                    reason: .outOfRangeOutput,
                    detail: "Probabilities must each lie in [0, 1] and sum to 1."
                )
            }
            probabilities = raw
        }

        guard probabilities.allSatisfy(\.isFinite) else {
            return .error(reason: .nonFiniteOutput, detail: "Score normalisation produced non-finite values.")
        }

        let scores = zip(metadata.classes, probabilities).map { cls, prob in
            ClassScore(id: cls.id, label: cls.label, probability: prob)
        }
        guard let top = firstMaximum(in: scores) else {
            return .error(reason: .malformedOutput, detail: "The model returned no class scores.")
        }

        let kind = resultKind(mode: mode, kind: metadata.kind)
        let uncertain = top.probability < metadata.decision.minConfidence

        return .scored(
            ScoredOutcome(
                isUncertain: uncertain,
                resultKind: kind,
                label: label(for: kind),
                top: top,
                scores: scores,
                minConfidence: metadata.decision.minConfidence,
                model: ModelIdentity(
                    modelId: metadata.modelId,
                    version: metadata.version,
                    kind: metadata.kind
                )
            )
        )
    }

    /// Exponential moving average over class probabilities for live scanning.
    public static func smoothOutcome(
        previous: AnalysisOutcome?,
        next: AnalysisOutcome,
        alpha: Double = 0.5
    ) -> AnalysisOutcome {
        guard case .scored(let nextScored) = next,
              case .scored(let prevScored) = previous,
              prevScored.model.modelId == nextScored.model.modelId else {
            return next
        }
        let prevById = Dictionary(uniqueKeysWithValues: prevScored.scores.map { ($0.id, $0.probability) })
        let smoothed = nextScored.scores.map { score in
            let prevProb = prevById[score.id] ?? score.probability
            let blended = alpha * score.probability + (1.0 - alpha) * prevProb
            return ClassScore(id: score.id, label: score.label, probability: blended)
        }
        guard let top = firstMaximum(in: smoothed) else {
            return next
        }
        return .scored(
            ScoredOutcome(
                isUncertain: top.probability < nextScored.minConfidence,
                resultKind: nextScored.resultKind,
                label: nextScored.label,
                top: top,
                scores: smoothed,
                minConfidence: nextScored.minConfidence,
                model: nextScored.model
            )
        )
    }

    /// Explicitly selects the first class with maximum probability (first maximum wins on ties,
    /// matching `ml/ripecheck_ml/outcome.py` and `web/src/inference/outcome.ts`).
    private static func firstMaximum(in scores: [ClassScore]) -> ClassScore? {
        guard var best = scores.first else { return nil }
        for candidate in scores.dropFirst() {
            if candidate.probability > best.probability {
                best = candidate
            }
        }
        return best
    }
}

// MARK: - Shopper-facing plain wording (matches web/src/inference/plain.ts, except the refusal:
// the app states it as how the app behaves, because the photo check above it is the answer)

public enum PlainResultTone: String, Equatable, Sendable {
    case go
    case wait
    case past
    case unsure
    case none
}

public struct PlainResult: Equatable, Sendable {
    public let headline: String
    public let advice: String
    public let tone: PlainResultTone
    /// Provenance badge: `"Simulated"`, `"Unvalidated"`, `"Estimate"`, or `nil` when unavailable/error.
    public let provenanceBadge: String?
    public let qualityOverride: Bool

    public init(
        headline: String,
        advice: String,
        tone: PlainResultTone,
        provenanceBadge: String?,
        qualityOverride: Bool
    ) {
        self.headline = headline
        self.advice = advice
        self.tone = tone
        self.provenanceBadge = provenanceBadge
        self.qualityOverride = qualityOverride
    }

    public static func make(from outcome: AnalysisOutcome, qualityIssue: QualityIssue? = nil) -> PlainResult {
        switch outcome {
        case .unavailable:
            return PlainResult(
                headline: "RipeCheck doesn't rate ripeness",
                advice: "No model has met the accuracy bar we published, so the app says so instead of guessing. Your photo stayed on this device.",
                tone: .none,
                provenanceBadge: nil,
                qualityOverride: false
            )
        case .error:
            return PlainResult(
                headline: "Couldn't analyse this photo",
                advice: "Analyse again, or adjust the square around the fruit.",
                tone: .none,
                provenanceBadge: nil,
                qualityOverride: false
            )
        case .scored(let scored):
            let badge = scored.provenanceBadge
            if let qualityIssue, qualityIssue != .lowDetail {
                return PlainResult(
                    headline: "Hard to tell",
                    advice: qualityIssue.longGuidance,
                    tone: .unsure,
                    provenanceBadge: badge,
                    qualityOverride: true
                )
            }
            if scored.isUncertain {
                return PlainResult(
                    headline: "Hard to tell",
                    advice: qualityIssue?.longGuidance
                        ?? "Try the other side or better light. A gentle press near the stem also helps: a slight give usually means ready.",
                    tone: .unsure,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            }
            switch scored.top.id {
            case "firm":
                return PlainResult(
                    headline: "Not ready yet",
                    advice: "Give it 3 or more days at room temperature.",
                    tone: .wait,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            case "breaking":
                return PlainResult(
                    headline: "Almost there",
                    advice: "Likely ready in about 1–2 days. Check again tomorrow.",
                    tone: .wait,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            case "ready":
                return PlainResult(
                    headline: "Ready to eat",
                    advice: "Enjoy it today, or put it in the fridge to slow ripening.",
                    tone: .go,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            case "overripe":
                return PlainResult(
                    headline: "Past its best",
                    advice: "Use it soon, and check the flesh when you cut it.",
                    tone: .past,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            default:
                return PlainResult(
                    headline: scored.top.label,
                    advice: "Output of a test model — not an assessment of this fruit.",
                    tone: .none,
                    provenanceBadge: badge,
                    qualityOverride: false
                )
            }
        }
    }
}
