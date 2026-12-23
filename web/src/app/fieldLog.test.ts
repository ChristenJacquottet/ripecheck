import { describe, expect, it } from 'vitest';
import { compactTimestamp, deviceSummary, makeRecord, normaliseFruitId, toJsonl } from './fieldLog';

const at = new Date('2026-11-04T15:30:12.345Z');
const crop = { x: 420, y: 120, width: 840, height: 840 };
const image = { width: 1920, height: 1080, source: 'camera' as const };

describe('field log', () => {
  it('normalises fruit ids', () => {
    expect(normaliseFruitId(' A 07 ')).toBe('A-07');
    expect(normaliseFruitId('')).toBeNull();
    expect(normaliseFruitId('../etc')).toBeNull();
  });

  it('builds a record for a scored result', () => {
    const r = makeRecord({
      fruitId: 'A07',
      outcome: {
        status: 'evaluation-result',
        resultKind: 'evaluation-result',
        label: 'x',
        top: { id: 'ready', label: 'Ready', probability: 0.7 },
        scores: [
          { id: 'firm', label: 'Firm', probability: 0.3 },
          { id: 'ready', label: 'Ready', probability: 0.7 },
        ],
        minConfidence: 0.6,
        model: { modelId: 'm', version: '0.1.0', kind: 'candidate' },
      },
      crop,
      image,
      mode: 'evaluation',
      at,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1',
    });
    expect(r).toEqual({
      sample_id: 'A07-20261104T153012',
      source: 'field',
      status: 'evaluation-result',
      top_class: 'ready',
      probabilities: { firm: 0.3, ready: 0.7 },
      model_id: 'm',
      model_version: '0.1.0',
      fruit_id: 'A07',
      captured_at: '2026-11-04T15:30:12.345Z',
      device: 'iOS; Safari',
      notes: '',
      image_file: 'A07-20261104T153012.jpg',
      image_width: 1920,
      image_height: 1080,
      crop: { x: 420, y: 120, size: 840 },
      app_mode: 'evaluation',
      image_source: 'camera',
      firmness_answer: null,
      quality_issue: null,
      view_index: 1,
    });
  });

  it('keeps unavailable results (photo and crop still matter)', () => {
    const r = makeRecord({ fruitId: 'B1', outcome: { status: 'unavailable', reason: 'no-model', detail: '' }, crop, image, mode: 'local', at, userAgent: 'Android Chrome/140' });
    expect(r).toMatchObject({ status: 'unavailable', top_class: null, probabilities: null, model_id: null, device: 'Android; Chrome' });
  });

  it('serialises JSONL and timestamps compactly', () => {
    expect(compactTimestamp(at)).toBe('20261104T153012');
    expect(toJsonl([])).toBe('');
    expect(deviceSummary('Mozilla/5.0 (Windows NT 10.0) Firefox/140')).toBe('Windows; Firefox');
  });
});
