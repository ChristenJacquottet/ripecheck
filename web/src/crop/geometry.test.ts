import { describe, expect, it } from 'vitest';
import { clampSquareCrop, coverReticleToSource, cropToCoverOverlayPercent, cropToOverlayPercent, defaultCrop, displayDeltaToSource, moveCrop, resizeCrop } from './geometry';

describe('crop geometry', () => {
  it('default crop is a centred square, 80% of the short side', () => {
    expect(defaultCrop({ width: 1920, height: 1080 })).toEqual({ x: 528, y: 108, width: 864, height: 864 });
    expect(defaultCrop({ width: 1080, height: 1920 })).toEqual({ x: 108, y: 528, width: 864, height: 864 });
  });

  it('handles images smaller than the minimum crop', () => {
    expect(defaultCrop({ width: 20, height: 10 })).toEqual({ x: 5, y: 0, width: 10, height: 10 });
  });

  it('rejects zero-size sources', () => {
    expect(() => defaultCrop({ width: 0, height: 100 })).toThrow(RangeError);
    expect(() => displayDeltaToSource(1, 1, { width: 0, height: 0 }, { width: 10, height: 10 })).toThrow(RangeError);
  });

  it('maps display deltas to source pixels independent of preview scale', () => {
    // A 4000×3000 photo shown 400 px wide: a 10 px drag is 100 source px.
    expect(displayDeltaToSource(10, -5, { width: 400, height: 300 }, { width: 4000, height: 3000 })).toEqual({ dx: 100, dy: -50 });
  });

  it('round-trips overlay percentages back to source pixels', () => {
    const source = { width: 3024, height: 4032 }; // portrait phone photo after EXIF rotation
    const crop = { x: 300, y: 1200, width: 2000, height: 2000 };
    const o = cropToOverlayPercent(crop, source);
    const displayed = { width: 390, height: 520 };
    const back = {
      x: Math.round(((o.left / 100) * displayed.width * source.width) / displayed.width),
      y: Math.round(((o.top / 100) * displayed.height * source.height) / displayed.height),
    };
    expect(back).toEqual({ x: 300, y: 1200 });
  });

  it('clamps crops inside the image and keeps them square and integer', () => {
    const src = { width: 640, height: 480 };
    expect(clampSquareCrop({ x: -50, y: 400, width: 300, height: 200 }, src)).toEqual({ x: 0, y: 280, width: 200, height: 200 });
    expect(clampSquareCrop({ x: 10.6, y: 10.4, width: 9999, height: 9999 }, src)).toEqual({ x: 11, y: 0, width: 480, height: 480 });
    expect(clampSquareCrop({ x: 0, y: 0, width: 1, height: 1 }, src).width).toBe(32);
  });

  it('move and resize stay in bounds', () => {
    const src = { width: 640, height: 480 };
    const c = { x: 100, y: 100, width: 200, height: 200 };
    expect(moveCrop(c, 1000, 1000, src)).toEqual({ x: 440, y: 280, width: 200, height: 200 });
    expect(resizeCrop(c, 40, src)).toEqual({ x: 80, y: 80, width: 240, height: 240 });
    expect(resizeCrop(c, 10_000, src).width).toBe(480);
  });
});

describe('coverReticleToSource', () => {
  it('maps a reticle over a cover-fitted landscape frame in a portrait viewfinder', () => {
    // 1920×1080 frame shown in a 390×520 box: scale = max(390/1920, 520/1080) = 0.4815
    // reticle 60% of 390 = 234 css px → 486 source px, centred on the frame
    const c = coverReticleToSource({ width: 390, height: 520 }, { width: 1920, height: 1080 }, 0.6);
    expect(c).toEqual({ x: 717, y: 297, width: 486, height: 486 });
  });

  it('is independent of the container scale', () => {
    const a = coverReticleToSource({ width: 390, height: 520 }, { width: 1280, height: 720 }, 0.6);
    const b = coverReticleToSource({ width: 780, height: 1040 }, { width: 1280, height: 720 }, 0.6);
    expect(a).toEqual(b);
  });

  it('clamps to the frame when the reticle is larger than the visible frame', () => {
    const c = coverReticleToSource({ width: 400, height: 400 }, { width: 300, height: 200 }, 1);
    expect(c).toEqual({ x: 50, y: 0, width: 200, height: 200 });
  });

  it('round-trips back to overlay percentages via cropToCoverOverlayPercent', () => {
    const container = { width: 390, height: 520 };
    const frame = { width: 1920, height: 1080 };
    const crop = coverReticleToSource(container, frame, 0.6);
    const pct = cropToCoverOverlayPercent(crop, frame, container);
    expect(pct.width).toBeCloseTo(60, 0);
    expect(pct.left + pct.width / 2).toBeCloseTo(50, 0);
    expect(pct.top + pct.height / 2).toBeCloseTo(50, 0);
    const mirrored = cropToCoverOverlayPercent({ x: 200, y: 200, width: 400, height: 400 }, frame, container, true);
    const unmirrored = cropToCoverOverlayPercent({ x: 200, y: 200, width: 400, height: 400 }, frame, container, false);
    expect(mirrored.left + mirrored.width + unmirrored.left).toBeCloseTo(100, 5);
  });
});
