/**
 * Shopper-facing wording for an analysis outcome, plus combining several views of the same
 * fruit. Presentation only: the underlying outcome (status, scores, provenance label) is
 * never changed, so tests, the field log and evaluation still see the raw model result.
 */
import type { QualityIssue } from '../capture/quality';
import { QUALITY_GUIDANCE } from '../capture/quality';
import type { AnalysisOutcome, ClassScore } from './outcome';

export type Tone = 'go' | 'wait' | 'past' | 'unsure' | 'none';

export interface PlainResult {
  headline: string;
  advice: string;
  tone: Tone;
  /** Short provenance tag shown with every answer ("Simulated", "Unvalidated", "Estimate"). */
  tag: string | null;
  /** True when a quality problem overrides the model's answer with "Hard to tell". */
  qualityOverride: boolean;
}

const STAGE_COPY: Record<string, { headline: string; advice: string; tone: Tone }> = {
  firm: { headline: 'Not ready yet', advice: 'Give it 3 or more days at room temperature.', tone: 'wait' },
  breaking: { headline: 'Almost there', advice: 'Likely ready in about 1–2 days. Check again tomorrow.', tone: 'wait' },
  ready: { headline: 'Ready to eat', advice: 'Enjoy it today, or put it in the fridge to slow ripening.', tone: 'go' },
  overripe: { headline: 'Past its best', advice: 'Use it soon, and check the flesh when you cut it.', tone: 'past' },
};

const UNSURE_TIP = 'Try the other side or better light. A gentle press near the stem also helps: a slight give usually means ready.';

type Scored = Extract<AnalysisOutcome, { top: ClassScore }>;
const isScored = (o: AnalysisOutcome): o is Scored => o.status !== 'unavailable' && o.status !== 'error';

export function tagFor(o: Scored): string {
  return o.resultKind === 'simulated-result' ? 'Simulated' : o.resultKind === 'evaluation-result' ? 'Unvalidated' : 'Estimate';
}

export function plainResult(outcome: AnalysisOutcome, quality: QualityIssue | null = null): PlainResult {
  if (outcome.status === 'unavailable') {
    return { headline: 'No ripeness model yet', advice: "RipeCheck won't guess without a validated model. Your photo stayed on this device.", tone: 'none', tag: null, qualityOverride: false };
  }
  if (outcome.status === 'error') {
    return { headline: "Couldn't analyse this photo", advice: 'Analyse again, or adjust the square around the fruit.', tone: 'none', tag: null, qualityOverride: false };
  }
  const tag = tagFor(outcome);
  // A severe capture problem makes any visual estimate unreliable: say so instead.
  if (quality && quality !== 'low-detail') {
    return { headline: 'Hard to tell', advice: QUALITY_GUIDANCE[quality].long, tone: 'unsure', tag, qualityOverride: true };
  }
  if (outcome.status === 'uncertain') {
    return { headline: 'Hard to tell', advice: quality ? QUALITY_GUIDANCE[quality].long : UNSURE_TIP, tone: 'unsure', tag, qualityOverride: false };
  }
  const copy = STAGE_COPY[outcome.top.id];
  if (!copy) {
    // Not a ripeness-stage model (e.g. the synthetic fixture): show its own label, plainly marked.
    return { headline: outcome.top.label, advice: 'Output of a test model — not an assessment of this fruit.', tone: 'none', tag, qualityOverride: false };
  }
  return { ...copy, tag, qualityOverride: false };
}

/**
 * Combines several views of the same fruit by averaging class probabilities (same model
 * only). An UNVALIDATED heuristic: multi-view accuracy must be measured on the field set
 * before it is relied on. Non-scored views are ignored; with none scored, the latest wins.
 */
export function combineViews(views: AnalysisOutcome[]): AnalysisOutcome | null {
  if (views.length === 0) return null;
  const scored = views.filter(isScored);
  const last = views[views.length - 1]!;
  if (scored.length === 0) return last;
  const ref = scored[scored.length - 1]!;
  const same = scored.filter((v) => v.model.modelId === ref.model.modelId && v.model.version === ref.model.version);
  if (same.length < 2) return ref;
  const scores = ref.scores.map((s) => ({
    ...s,
    probability: same.reduce((acc, v) => acc + (v.scores.find((x) => x.id === s.id)?.probability ?? 0), 0) / same.length,
  }));
  const top = scores.reduce((a, b) => (b.probability > a.probability ? b : a));
  return { ...ref, scores, top, status: top.probability < ref.minConfidence ? 'uncertain' : ref.resultKind };
}
