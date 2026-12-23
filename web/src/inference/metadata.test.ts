import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { testMetadata } from '../../test/helpers';
import { parseModelMetadata } from './metadata';

describe('model metadata contract', () => {
  it('accepts a complete metadata object', () => {
    expect(parseModelMetadata(testMetadata())).toEqual({ ok: true, metadata: testMetadata() });
  });

  it.each([
    ['absent', undefined],
    ['null', null],
    ['empty object', {}],
  ])('rejects %s metadata', (_n, raw) => {
    expect(parseModelMetadata(raw).ok).toBe(false);
  });

  it('rejects a missing or unknown class order', () => {
    expect(parseModelMetadata({ ...testMetadata(), classes: null }).ok).toBe(false);
    expect(parseModelMetadata({ ...testMetadata(), classes: [{ id: 'only', label: 'x', description: '' }] }).ok).toBe(false);
  });

  it('rejects duplicate class ids', () => {
    const c = { id: 'dup', label: 'x', description: '' };
    const r = parseModelMetadata({ ...testMetadata(), classes: [c, c] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join()).toMatch(/unique/);
  });

  it.each([
    ['wrong layout', { layout: 'NHWC' }],
    ['zero std', { std: [0, 1, 1] }],
    ['NaN mean', { mean: [NaN, 0, 0] }],
    ['too small', { width: 4 }],
    ['unknown preprocessing', { preprocessing: 'pil-resize' }],
  ])('rejects incompatible input spec: %s', (_n, patch) => {
    const m = testMetadata();
    expect(parseModelMetadata({ ...m, input: { ...m.input, ...patch } }).ok).toBe(false);
  });

  it('requires a passed evaluation and report for released models', () => {
    expect(parseModelMetadata(testMetadata({ kind: 'released' })).ok).toBe(false);
    expect(
      parseModelMetadata(
        testMetadata({ kind: 'released', evaluation: { status: 'passed', report: 'reports/x.md', testSet: 't', summary: 's' } }),
      ).ok,
    ).toBe(true);
  });

  it('forbids synthetic or smoke models from claiming a passed evaluation', () => {
    const passed = { status: 'passed' as const, report: 'r', testSet: 't', summary: 's' };
    expect(parseModelMetadata(testMetadata({ kind: 'smoke', evaluation: passed })).ok).toBe(false);
    expect(parseModelMetadata(testMetadata({ kind: 'synthetic-fixture', evaluation: passed })).ok).toBe(false);
  });

  it('rejects unknown fields (strict)', () => {
    expect(parseModelMetadata({ ...testMetadata(), accuracy: 0.96 }).ok).toBe(false);
  });

  it('the shipped fixture model metadata is valid and synthetic', () => {
    const raw = JSON.parse(readFileSync(new URL('../../public/models/fixture/model.json', import.meta.url), 'utf8'));
    const r = parseModelMetadata(raw);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.metadata.kind).toBe('synthetic-fixture');
      expect(r.metadata.classes.map((c) => c.id)).toEqual(['class-a', 'class-b']);
    }
  });
});
