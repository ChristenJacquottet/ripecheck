import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bilinearResize, boxDownsample, cropRgb, extractCrop, goldenPattern, preprocess, PreprocessError, type RgbaImage } from './preprocess';

const solid = (w: number, h: number, rgb: [number, number, number]): RgbaImage => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
};

const spec = { width: 224, height: 224, mean: [0.5, 0.5, 0.5], std: [0.25, 0.25, 0.25] } as const;

describe('ripecheck-preprocess-v1', () => {
  it('produces NCHW float32 normalised values', () => {
    const out = preprocess(solid(300, 300, [255, 127.5, 0] as never), { x: 0, y: 0, width: 300, height: 300 }, spec);
    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(3 * 224 * 224);
    expect(out[0]).toBeCloseTo(2); // (1 - 0.5) / 0.25
    expect(out[224 * 224]).toBeCloseTo((128 / 255 - 0.5) / 0.25, 5);
    expect(out[2 * 224 * 224]).toBeCloseTo(-2);
  });

  it('only reads pixels inside the crop', () => {
    const img = solid(400, 400, [0, 255, 0]);
    // paint a red border outside the crop (like a UI overlay would be, if it were ever drawn)
    for (let y = 0; y < 400; y++)
      for (let x = 0; x < 400; x++) if (x < 100 || y < 100 || x >= 300 || y >= 300) img.data.set([255, 0, 0, 255], (y * 400 + x) * 4);
    const out = preprocess(img, { x: 100, y: 100, width: 200, height: 200 }, spec);
    const red = out.subarray(0, 224 * 224);
    expect(Math.max(...red)).toBeCloseTo(-2);
  });

  it('rejects crops outside the image and non-integer crops', () => {
    const img = goldenPattern(50, 50);
    expect(() => preprocess(img, { x: 10, y: 10, width: 50, height: 50 }, spec)).toThrow(PreprocessError);
    expect(() => preprocess(img, { x: 0.5, y: 0, width: 20, height: 20 }, spec)).toThrow(PreprocessError);
    expect(() => preprocess(img, { x: 0, y: 0, width: 0, height: 0 }, spec)).toThrow(PreprocessError);
  });

  it('box prefilter averages k×k blocks', () => {
    const c = cropRgb(goldenPattern(8, 8), { x: 0, y: 0, width: 8, height: 8 });
    const d = boxDownsample(c, 4, 4);
    expect([d.w, d.h]).toEqual([4, 4]);
    // red(x,y) = (7x+3y) % 256; block (0,0) covers x,y∈{0,1}: (0+7+3+10)/4 = 5
    expect(d.planes[0]).toBe(5);
  });

  it('extractCrop + full-rectangle preprocess is bit-identical to preprocessing the crop in place (worker hand-off)', () => {
    const img = goldenPattern(97, 61);
    for (const crop of [
      { x: 0, y: 0, width: 61, height: 61 },
      { x: 13, y: 5, width: 48, height: 48 },
      { x: 36, y: 0, width: 61, height: 61 },
      { x: 3, y: 7, width: 33, height: 20 },
    ]) {
      const copy = extractCrop(img, crop);
      expect([copy.width, copy.height]).toEqual([crop.width, crop.height]);
      const inPlace = preprocess(img, crop, spec);
      const handedOff = preprocess(copy, { x: 0, y: 0, width: crop.width, height: crop.height }, spec);
      expect(Buffer.from(handedOff.buffer).equals(Buffer.from(inPlace.buffer)), JSON.stringify(crop)).toBe(true);
    }
  });

  it('extractCrop copies (never aliases) and rejects crops outside the image', () => {
    const img = goldenPattern(20, 20);
    const copy = extractCrop(img, { x: 2, y: 2, width: 4, height: 4 });
    copy.data.fill(0);
    expect(img.data[(2 * 20 + 2) * 4]).toBe((2 * 7 + 2 * 3) % 256);
    expect(() => extractCrop(img, { x: 10, y: 10, width: 11, height: 11 })).toThrow(PreprocessError);
    expect(() => extractCrop(img, { x: 0, y: 0, width: 1.5, height: 2 })).toThrow(PreprocessError);
  });

  it('bilinear identity resize is exact', () => {
    const c = cropRgb(goldenPattern(16, 16), { x: 0, y: 0, width: 16, height: 16 });
    expect(Array.from(bilinearResize(c, 16, 16))).toEqual(Array.from(c.planes));
  });

  const goldenPath = new URL('../../../contracts/golden/preprocess-v1.json', import.meta.url);
  it.runIf(existsSync(goldenPath))('matches the shared Python golden vectors', () => {
    const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as {
      preprocessing: string;
      tolerance: number;
      cases: {
        name: string;
        image: { pattern: string; width: number; height: number };
        crop: { x: number; y: number; width: number; height: number };
        spec: { width: number; height: number; mean: [number, number, number]; std: [number, number, number] };
        expected: { length: number; sum_per_channel: [number, number, number]; samples: { index: number; value: number }[] };
      }[];
    };
    expect(golden.preprocessing).toBe('ripecheck-preprocess-v1');
    expect(golden.cases.length).toBeGreaterThanOrEqual(4);
    for (const c of golden.cases) {
      expect(c.image.pattern).toBe('golden');
      const out = preprocess(goldenPattern(c.image.width, c.image.height), c.crop, c.spec);
      expect(out.length, c.name).toBe(c.expected.length);
      const plane = c.spec.width * c.spec.height;
      c.expected.sum_per_channel.forEach((sum, ch) => {
        let s = 0;
        for (let i = 0; i < plane; i++) s += out[ch * plane + i]!;
        expect(Math.abs(s - sum), `${c.name} channel ${ch} sum`).toBeLessThan(golden.tolerance * plane);
      });
      for (const { index, value } of c.expected.samples) {
        expect(Math.abs(out[index]! - value), `${c.name}[${index}]`).toBeLessThan(golden.tolerance);
      }
    }
  });
});
