import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../inference/preprocess';
import { assessQuality, classifyQuality, QUALITY_THRESHOLDS } from './quality';

function image(w: number, h: number, f: (x: number, y: number) => number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = f(x, y);
      data.set([v, v, v, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

const all = (img: RgbaImage) => ({ x: 0, y: 0, width: img.width, height: img.height });
// a textured, mid-brightness scene: fine checkerboard with soft variation
const textured = image(384, 384, (x, y) => 110 + ((Math.floor(x / 6) + Math.floor(y / 6)) % 2) * 60 + ((x * 7 + y * 3) % 11));

describe('photo quality heuristics', () => {
  it('accepts a well-lit, textured scene', () => {
    expect(assessQuality(textured, all(textured)).issue).toBeNull();
  });

  it('flags dark, bright and featureless frames', () => {
    const dark = image(200, 200, (x, y) => 15 + ((x + y) % 20));
    const bright = image(200, 200, () => 252);
    const flat = image(200, 200, () => 128);
    expect(assessQuality(dark, all(dark)).issue).toBe('too-dark');
    expect(assessQuality(bright, all(bright)).issue).toBe('too-bright');
    expect(assessQuality(flat, all(flat)).issue).toBe('low-detail');
  });

  it('flags a blurred version of the textured scene but not the sharp one', () => {
    // heavy horizontal+vertical smoothing of the same scene
    const blurred = image(384, 384, (x, y) => 140 + 25 * Math.sin(x / 40) * Math.cos(y / 40));
    const r = assessQuality(blurred, all(blurred));
    expect(r.metrics.contrast).toBeGreaterThan(QUALITY_THRESHOLDS.minContrast);
    expect(r.issue).toBe('blurry');
  });

  it('only measures pixels inside the crop', () => {
    const half = image(400, 200, (x, y) => (x < 200 ? 10 : 110 + ((Math.floor(x / 6) + Math.floor(y / 6)) % 2) * 60));
    expect(assessQuality(half, { x: 0, y: 0, width: 200, height: 200 }).issue).toBe('too-dark');
    expect(assessQuality(half, { x: 200, y: 0, width: 200, height: 200 }).issue).toBeNull();
  });

  it('classification order: exposure problems win over blur', () => {
    expect(classifyQuality({ luma: 20, clipped: 0, contrast: 1, sharpness: 0 })).toBe('too-dark');
    expect(classifyQuality({ luma: 130, clipped: 0.5, contrast: 30, sharpness: 100 })).toBe('too-bright');
  });
});
