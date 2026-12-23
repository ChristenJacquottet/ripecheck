import { describe, expect, it } from 'vitest';
import { testMetadata } from '../../test/helpers';
import { EVALUATION_LABEL, interpretOutput, RELEASED_LABEL, SIMULATION_LABEL, softmax } from './outcome';

const meta = testMetadata();

describe('interpretOutput', () => {
  it('labels fixture output as simulated', () => {
    const o = interpretOutput({ ...meta, output: { name: 'p', type: 'probabilities', temperature: 1 } }, [0.2, 0.8], 'simulation');
    expect(o.status).toBe('simulated-result');
    if (o.status === 'simulated-result') {
      expect(o.label).toBe(SIMULATION_LABEL);
      expect(o.top.id).toBe('class-b');
      expect(o.top.probability).toBeCloseTo(0.8);
    }
  });

  it.each([
    ['empty', []],
    ['too short', [1]],
    ['too long', [1, 2, 3]],
  ])('rejects %s output as malformed', (_name, raw) => {
    expect(interpretOutput(meta, raw, 'simulation')).toMatchObject({ status: 'error', reason: 'malformed-output' });
  });

  it('rejects null output', () => {
    expect(interpretOutput(meta, null, 'simulation')).toMatchObject({ status: 'error', reason: 'malformed-output' });
  });

  it.each([[NaN, 1], [Infinity, 0], [0, -Infinity]])('rejects non-finite scores %s,%s', (a, b) => {
    expect(interpretOutput(meta, [a, b], 'simulation')).toMatchObject({ status: 'error', reason: 'non-finite-output' });
  });

  it.each([
    [[0.5, 0.6]],
    [[1.2, -0.2]],
    [[0.3, 0.3]],
  ])('rejects out-of-range probabilities %j', (raw) => {
    const m = { ...meta, output: { name: 'p', type: 'probabilities' as const, temperature: 1 } };
    expect(interpretOutput(m, raw, 'simulation')).toMatchObject({ status: 'error', reason: 'out-of-range-output' });
  });

  it('applies temperature to logits', () => {
    const hot = interpretOutput({ ...meta, output: { ...meta.output, temperature: 4 } }, [0, 2], 'simulation');
    const cold = interpretOutput(meta, [0, 2], 'simulation');
    if (hot.status === 'error' || hot.status === 'unavailable' || cold.status === 'error' || cold.status === 'unavailable') throw new Error('unexpected');
    expect(hot.top.probability).toBeLessThan(cold.top.probability);
  });

  it('reports uncertain below the threshold, keeping the provenance label', () => {
    const o = interpretOutput(meta, [0, 0.1], 'simulation');
    expect(o.status).toBe('uncertain');
    if (o.status === 'uncertain') {
      expect(o.resultKind).toBe('simulated-result');
      expect(o.label).toBe(SIMULATION_LABEL);
    }
  });

  it('labels evaluation-mode and released output distinctly', () => {
    const cand = interpretOutput({ ...meta, kind: 'candidate' }, [0, 5], 'evaluation');
    expect(cand).toMatchObject({ status: 'evaluation-result', label: EVALUATION_LABEL });
    const rel = interpretOutput({ ...meta, kind: 'released' }, [0, 5], 'local');
    expect(rel).toMatchObject({ status: 'result', label: RELEASED_LABEL });
    // A fixture is always "simulated", whatever mode it is loaded in.
    expect(interpretOutput(meta, [0, 5], 'evaluation')).toMatchObject({ status: 'simulated-result' });
  });

  it('softmax is numerically stable', () => {
    const p = softmax([1000, 1001]);
    expect(p.every(Number.isFinite)).toBe(true);
    expect(p[0]! + p[1]!).toBeCloseTo(1);
  });
});
