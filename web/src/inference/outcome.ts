/**
 * What the UI may show after "Analyze". Every path that is not a verified model output
 * resolves to `unavailable` or `error` — never to a ripeness class.
 */
import type { ModelKind, ModelMetadata } from './metadata';

export type AppMode = 'local' | 'simulation' | 'evaluation';

export type UnavailableReason =
  | 'no-model'
  | 'model-not-found'
  | 'invalid-metadata'
  | 'unknown-class-map'
  | 'model-not-permitted'
  | 'checksum-mismatch'
  | 'incompatible-model'
  | 'runtime-unavailable';

export type ErrorReason = 'malformed-output' | 'non-finite-output' | 'out-of-range-output' | 'inference-failed' | 'preprocess-failed';

export interface ClassScore {
  id: string;
  label: string;
  probability: number;
}

export type ResultStatus = 'simulated-result' | 'evaluation-result' | 'result';

export type AnalysisOutcome =
  | { status: 'unavailable'; reason: UnavailableReason; detail: string }
  | { status: 'error'; reason: ErrorReason; detail: string }
  | {
      status: ResultStatus | 'uncertain';
      /** Status the result would have had without the uncertainty threshold. */
      resultKind: ResultStatus;
      /** Mandatory provenance label, rendered next to every score. */
      label: string;
      top: ClassScore;
      scores: ClassScore[];
      minConfidence: number;
      model: { modelId: string; version: string; kind: ModelKind };
    };

export const SIMULATION_LABEL = 'Simulated output — not a ripeness assessment';
export const EVALUATION_LABEL = 'Evaluation mode — unvalidated model output, not a ripeness assessment';
export const RELEASED_LABEL = 'Model estimate from a photo — not food-safety advice';

/** Which model kinds each app mode is allowed to load. */
export const PERMITTED_KINDS: Record<AppMode, readonly ModelKind[]> = {
  local: ['released'],
  simulation: ['synthetic-fixture'],
  evaluation: ['synthetic-fixture', 'smoke', 'candidate', 'released'],
};

export function resultKindFor(mode: AppMode, kind: ModelKind): ResultStatus {
  if (kind === 'synthetic-fixture' || mode === 'simulation') return 'simulated-result';
  if (mode === 'evaluation' || kind !== 'released') return 'evaluation-result';
  return 'result';
}

export function labelFor(kind: ResultStatus): string {
  if (kind === 'simulated-result') return SIMULATION_LABEL;
  if (kind === 'evaluation-result') return EVALUATION_LABEL;
  return RELEASED_LABEL;
}

type InterpretMeta = Pick<ModelMetadata, 'modelId' | 'version' | 'kind' | 'classes' | 'output' | 'decision'>;

const PROBABILITY_SUM_TOLERANCE = 1e-3;

/**
 * Converts a raw output vector into an outcome, rejecting anything malformed.
 * Pure and synchronous so it can be exhaustively unit-tested.
 */
export function interpretOutput(meta: InterpretMeta, raw: ArrayLike<number> | null | undefined, mode: AppMode): AnalysisOutcome {
  const n = meta.classes.length;
  if (!raw || raw.length === 0) {
    return { status: 'error', reason: 'malformed-output', detail: 'The model returned an empty output.' };
  }
  if (raw.length !== n) {
    return {
      status: 'error',
      reason: 'malformed-output',
      detail: `Expected ${n} scores (one per class) but received ${raw.length}.`,
    };
  }
  const values = Array.from(raw);
  if (!values.every(Number.isFinite)) {
    return { status: 'error', reason: 'non-finite-output', detail: 'The model returned NaN or infinite scores.' };
  }

  let probabilities: number[];
  if (meta.output.type === 'logits') {
    probabilities = softmax(values.map((v) => v / meta.output.temperature));
  } else {
    const sum = values.reduce((a, b) => a + b, 0);
    if (values.some((v) => v < 0 || v > 1) || Math.abs(sum - 1) > PROBABILITY_SUM_TOLERANCE) {
      return {
        status: 'error',
        reason: 'out-of-range-output',
        detail: 'Probabilities must each lie in [0, 1] and sum to 1.',
      };
    }
    probabilities = values;
  }
  if (!probabilities.every(Number.isFinite)) {
    return { status: 'error', reason: 'non-finite-output', detail: 'Score normalisation produced non-finite values.' };
  }

  const scores: ClassScore[] = meta.classes.map((c, i) => ({ id: c.id, label: c.label, probability: probabilities[i] ?? 0 }));
  const top = scores.reduce((best, s) => (s.probability > best.probability ? s : best));
  const resultKind = resultKindFor(mode, meta.kind);
  return {
    status: top.probability < meta.decision.minConfidence ? 'uncertain' : resultKind,
    resultKind,
    label: labelFor(resultKind),
    top,
    scores,
    minConfidence: meta.decision.minConfidence,
    model: { modelId: meta.modelId, version: meta.version, kind: meta.kind },
  };
}

export function softmax(xs: number[]): number[] {
  const max = Math.max(...xs);
  const exps = xs.map((x) => Math.exp(x - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}
