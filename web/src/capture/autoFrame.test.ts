import { describe, expect, it } from 'vitest';
import { defaultCrop } from '../crop/geometry';
import { goldenPattern, type RgbaImage } from '../inference/preprocess';
import { renderSample, SAMPLE_BY_ID } from '../samples/procedural';
import { autoFrame, createAutoFramer, smoothCrop } from './autoFrame';
import { assessQuality } from './quality';

function makeImage(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('autoFrame', () => {
  it('falls back cleanly to the centred square on uniform frames', () => {
    const flat = makeImage(300, 300, () => [60, 140, 60]);
    const fallback = { x: 60, y: 60, width: 180, height: 180 };
    const res = autoFrame(flat, { fallback });
    expect(res.detected).toBe(false);
    expect(res.confidence).toBe(0);
    expect(res.crop).toEqual(fallback);
  });

  it('falls back to defaultCrop on split or full-frame noisy patterns', () => {
    const split = makeImage(80, 120, (_x, y) => (y < 60 ? [240, 20, 20] : [20, 20, 240]));
    expect(autoFrame(split).detected).toBe(false);
    expect(autoFrame(split).crop).toEqual(defaultCrop({ width: 80, height: 120 }));

    const gp = goldenPattern(64, 48);
    expect(autoFrame(gp).detected).toBe(false);
    expect(autoFrame(gp).crop).toEqual(defaultCrop({ width: 64, height: 48 }));
  });

  it('locates an off-centre subject on a light counter and returns a valid integer square crop', () => {
    const w = 320;
    const h = 240;
    const cx = 225;
    const cy = 150;
    const rx = 38;
    const ry = 46;
    const scene = makeImage(w, h, (x, y) => {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) return [48, 86, 36]; // dark green Hass skin
      return [235, 228, 214]; // warm cream counter
    });
    const res = autoFrame(scene);
    expect(res.detected).toBe(true);
    expect(res.confidence).toBeGreaterThan(0.3);
    expect(res.crop.width).toBe(res.crop.height);
    expect([res.crop.x, res.crop.y, res.crop.width, res.crop.height].every(Number.isInteger)).toBe(true);
    // The crop centre should move substantially towards (cx, cy) and enclose the subject centre.
    const cropCx = res.crop.x + res.crop.width / 2;
    const cropCy = res.crop.y + res.crop.height / 2;
    expect(Math.abs(cropCx - cx)).toBeLessThan(24);
    expect(Math.abs(cropCy - cy)).toBeLessThan(24);
    expect(res.crop.x).toBeLessThanOrEqual(cx - rx * 0.7);
    expect(res.crop.x + res.crop.width).toBeGreaterThanOrEqual(cx + rx * 0.7);
  });

  it('separates a green fruit from an isoluminant background using chroma contrast', () => {
    // Background neutral grey ~luma 100; fruit saturated green ~luma 100.
    const scene = makeImage(240, 240, (x, y) => {
      const dx = x - 82;
      const dy = y - 148;
      if (dx * dx + dy * dy <= 34 * 34) return [42, 148, 12]; // luma ~ 100.8, strong green chroma
      return [101, 101, 101]; // luma 101, zero chroma
    });
    const res = autoFrame(scene);
    expect(res.detected).toBe(true);
    const cropCx = res.crop.x + res.crop.width / 2;
    const cropCy = res.crop.y + res.crop.height / 2;
    expect(Math.abs(cropCx - 82)).toBeLessThan(20);
    expect(Math.abs(cropCy - 148)).toBeLessThan(20);
  });

  it('frames procedural Hass avocado samples cleanly and keeps dim-off-centre failing exposure', () => {
    const w = 180;
    const h = 240;
    const ripeImg: RgbaImage = { width: w, height: h, data: renderSample(SAMPLE_BY_ID.ripe, w, h) };
    const ripe = autoFrame(ripeImg);
    expect(ripe.detected).toBe(true);
    expect(Math.abs(ripe.crop.x + ripe.crop.width / 2 - w / 2)).toBeLessThan(20);
    expect(Math.abs(ripe.crop.y + ripe.crop.height / 2 - h / 2)).toBeLessThan(20);
    expect(assessQuality(ripeImg, ripe.crop).issue).toBeNull();

    const dimImg: RgbaImage = { width: w, height: h, data: renderSample(SAMPLE_BY_ID['dim-off-centre'], w, h) };
    const dim = autoFrame(dimImg);
    expect(assessQuality(dimImg, dim.crop).issue).toBe('too-dark');
  });

  it('smoothCrop and createAutoFramer apply EMA smoothing across live frames', () => {
    const size = { width: 400, height: 400 };
    const a = { x: 40, y: 40, width: 160, height: 160 };
    const b = { x: 200, y: 200, width: 160, height: 160 };
    const mid = smoothCrop(a, b, size, 0.5);
    expect(mid).toEqual({ x: 120, y: 120, width: 160, height: 160 });

    const framer = createAutoFramer({ alpha: 0.4 });
    const frame1 = makeImage(240, 240, (x, y) => ((x - 80) ** 2 + (y - 120) ** 2 <= 36 ** 2 ? [40, 90, 35] : [230, 225, 210]));
    const frame2 = makeImage(240, 240, (x, y) => ((x - 160) ** 2 + (y - 120) ** 2 <= 36 ** 2 ? [40, 90, 35] : [230, 225, 210]));
    const r1 = framer.update(frame1);
    const r2 = framer.update(frame2);
    const r3 = framer.update(frame2);
    expect(r1.detected).toBe(true);
    expect(r2.detected).toBe(true);
    // EMA moves monotonically toward the new position without jumping immediately on the first tick.
    expect(r2.crop.x).toBeGreaterThan(r1.crop.x);
    expect(r3.crop.x).toBeGreaterThan(r2.crop.x);
    framer.reset();
    expect(framer.current()).toBeNull();
  });
});
