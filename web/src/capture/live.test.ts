import { describe, expect, it } from 'vitest';
import type { AnalysisOutcome } from '../inference/outcome';
import { smoothOutcome } from './live';

const out = (ready: number, firm = 1 - ready): AnalysisOutcome => ({
  status: ready >= 0.6 ? 'evaluation-result' : firm >= 0.6 ? 'evaluation-result' : 'uncertain',
  resultKind: 'evaluation-result',
  label: 'Evaluation mode',
  top: ready >= firm ? { id: 'ready', label: 'Ready', probability: ready } : { id: 'firm', label: 'Firm', probability: firm },
  scores: [
    { id: 'firm', label: 'Firm', probability: firm },
    { id: 'ready', label: 'Ready', probability: ready },
  ],
  minConfidence: 0.6,
  model: { modelId: 'm', version: '1', kind: 'candidate' },
});

describe('smoothOutcome', () => {
  it('passes the first result through', () => {
    expect(smoothOutcome(null, out(0.9))).toEqual(out(0.9));
  });

  it('averages probabilities and re-applies the uncertainty threshold', () => {
    const s = smoothOutcome(out(0.9), out(0.1));
    if (s.status === 'error' || s.status === 'unavailable') throw new Error('unexpected');
    expect(s.scores.find((x) => x.id === 'ready')!.probability).toBeCloseTo(0.5);
    expect(s.status).toBe('uncertain');
  });

  it('does not smooth across errors or a model change', () => {
    const err: AnalysisOutcome = { status: 'error', reason: 'inference-failed', detail: 'x' };
    expect(smoothOutcome(out(0.9), err)).toBe(err);
    const other = { ...out(0.2), model: { modelId: 'other', version: '1', kind: 'candidate' as const } };
    expect(smoothOutcome(out(0.9), other)).toBe(other);
  });
});
