import { describe, expect, it } from 'vitest';
import type { AnalysisOutcome } from './outcome';
import { combineViews, plainResult } from './plain';

const stage = (probs: Record<string, number>, kind: 'evaluation-result' | 'result' | 'simulated-result' = 'evaluation-result'): AnalysisOutcome => {
  const scores = Object.entries(probs).map(([id, probability]) => ({ id, label: id, probability }));
  const top = scores.reduce((a, b) => (b.probability > a.probability ? b : a));
  return {
    status: top.probability < 0.6 ? 'uncertain' : kind,
    resultKind: kind,
    label: 'x',
    top,
    scores,
    minConfidence: 0.6,
    model: { modelId: 'm', version: '1', kind: kind === 'result' ? 'released' : 'candidate' },
  };
};

describe('plainResult', () => {
  it('maps stages to plain language with a provenance tag', () => {
    expect(plainResult(stage({ firm: 0.1, breaking: 0.1, ready: 0.75, overripe: 0.05 }))).toMatchObject({ headline: 'Ready to eat', tone: 'go', tag: 'Unvalidated' });
    expect(plainResult(stage({ firm: 0.8, breaking: 0.1, ready: 0.05, overripe: 0.05 }, 'result'))).toMatchObject({ headline: 'Not ready yet', tag: 'Estimate' });
  });

  it('turns uncertainty into a concrete next step', () => {
    const p = plainResult(stage({ firm: 0.3, breaking: 0.3, ready: 0.3, overripe: 0.1 }));
    expect(p).toMatchObject({ headline: 'Hard to tell', tone: 'unsure' });
    expect(p.advice).toMatch(/other side|light/);
  });

  it('a capture problem overrides a confident answer, without changing the outcome', () => {
    const o = stage({ firm: 0.05, breaking: 0.05, ready: 0.85, overripe: 0.05 });
    const p = plainResult(o, 'too-dark');
    expect(p).toMatchObject({ headline: 'Hard to tell', qualityOverride: true });
    expect(o.status).toBe('evaluation-result');
  });

  it('never invents a ripeness answer for unavailable, error or non-stage models', () => {
    expect(plainResult({ status: 'unavailable', reason: 'no-model', detail: '' }).headline).toBe('No ripeness model yet');
    expect(plainResult({ status: 'error', reason: 'inference-failed', detail: '' }).tone).toBe('none');
    const fixture = stage({ 'class-a': 0.2, 'class-b': 0.8 }, 'simulated-result');
    expect(plainResult(fixture)).toMatchObject({ headline: 'class-b', tag: 'Simulated', tone: 'none' });
    expect(JSON.stringify(plainResult(fixture))).not.toMatch(/ready|ripe/i);
  });
});

describe('combineViews', () => {
  it('averages two views and re-applies the threshold', () => {
    const a = stage({ firm: 0.1, breaking: 0.1, ready: 0.7, overripe: 0.1 });
    const b = stage({ firm: 0.1, breaking: 0.5, ready: 0.3, overripe: 0.1 });
    const c = combineViews([a, b])!;
    if (c.status === 'unavailable' || c.status === 'error') throw new Error('unexpected');
    expect(c.scores.find((s) => s.id === 'ready')!.probability).toBeCloseTo(0.5);
    expect(c.status).toBe('uncertain');
  });

  it('ignores failed views and never mixes models', () => {
    const a = stage({ firm: 0.9, breaking: 0.05, ready: 0.03, overripe: 0.02 });
    const err: AnalysisOutcome = { status: 'error', reason: 'inference-failed', detail: '' };
    expect(combineViews([a, err])).toBe(a);
    const other = { ...stage({ firm: 0.1, breaking: 0.1, ready: 0.7, overripe: 0.1 }), model: { modelId: 'n', version: '1', kind: 'candidate' as const } };
    expect(combineViews([a, other])).toBe(other);
    expect(combineViews([])).toBeNull();
  });
});
