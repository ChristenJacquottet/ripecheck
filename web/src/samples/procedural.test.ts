import { describe, expect, it } from 'vitest';
import { assessQuality } from '../capture/quality';
import { defaultCrop } from '../crop/geometry';
import { colorStats } from '../inference/colorStats';
import { isSampleId, renderSample, SAMPLE_BY_ID, SAMPLE_SIZE, SAMPLES, type SampleId } from './procedural';

const { width, height } = SAMPLE_SIZE;
const image = (id: SampleId) => ({ width, height, data: renderSample(SAMPLE_BY_ID[id], width, height) });
const crop = defaultCrop(SAMPLE_SIZE);

describe('procedural sample illustrations', () => {
  it('offers five distinct samples with honest labels', () => {
    expect(SAMPLES.map((s) => s.id)).toEqual(['firm', 'breaking', 'ripe', 'overripe', 'dim-off-centre']);
    for (const s of SAMPLES) {
      expect(s.drawnAs).toMatch(/stage \d of 4/);
      expect(isSampleId(s.id)).toBe(true);
    }
    expect(isSampleId('banana')).toBe(false);
    expect(isSampleId('toString')).toBe(false);
  });

  it('is deterministic and fully opaque', () => {
    for (const s of SAMPLES) {
      const a = renderSample(s, 120, 160);
      const b = renderSample(s, 120, 160);
      expect(a).toEqual(b);
      expect(a.length).toBe(120 * 160 * 4);
      for (let i = 3; i < a.length; i += 4) if (a[i] !== 255) throw new Error(`${s.id}: alpha ${a[i]} at ${i}`);
    }
  });

  it('the four well-taken samples pass the photo-quality check on the default crop', () => {
    for (const id of ['firm', 'breaking', 'ripe', 'overripe'] as const) {
      expect(assessQuality(image(id), crop).issue, id).toBeNull();
    }
  });

  it('the badly lit, off-centre sample trips the quality check', () => {
    const q = assessQuality(image('dim-off-centre'), crop);
    expect(q.issue).toBe('too-dark');
    expect(q.metrics.luma).toBeLessThan(45);
  });

  it('skin goes from green to near black across the four stages', () => {
    // A patch on the fruit body, below the neck, avoiding the stem and the shadow.
    const body = { x: 270, y: 430, width: 60, height: 60 };
    const greenness = (id: SampleId) => {
      const { meanRgb } = colorStats(image(id), body);
      return meanRgb[1] - (meanRgb[0] + meanRgb[2]) / 2;
    };
    const brightness = (id: SampleId) => colorStats(image(id), body).brightness;
    expect(greenness('firm')).toBeGreaterThan(greenness('breaking'));
    expect(greenness('breaking')).toBeGreaterThan(greenness('ripe'));
    expect(brightness('firm')).toBeGreaterThan(brightness('ripe'));
    expect(brightness('ripe')).toBeGreaterThan(brightness('overripe'));
  });
});
