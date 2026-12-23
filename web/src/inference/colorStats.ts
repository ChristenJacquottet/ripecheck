/**
 * Colour experiment: descriptive statistics of the cropped pixels.
 * These are measurements, not a classifier, not a confidence and not food advice.
 * (The 2023 prototype used fixed hue intervals as a ripeness rule; that is deliberately
 * not reproduced — see docs/PROVENANCE.md.)
 */
import type { CropRect } from '../crop/geometry';
import type { RgbaImage } from './preprocess';

export const COLOR_EXPERIMENT_LABEL = 'Color experiment — not a ripeness result';

export interface ColorStats {
  meanRgb: [number, number, number];
  /** Hue of the mean colour in degrees [0, 360). */
  hue: number;
  /** HSV saturation of the mean colour, 0–1. */
  saturation: number;
  /** HSV value (brightness) of the mean colour, 0–1. */
  brightness: number;
  pixelCount: number;
}

export function colorStats(img: RgbaImage, crop: CropRect, maxSamples = 40_000): ColorStats {
  const step = Math.max(1, Math.floor(Math.sqrt((crop.width * crop.height) / maxSamples)));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = crop.y; y < crop.y + crop.height; y += step) {
    for (let x = crop.x; x < crop.x + crop.width; x += step) {
      const i = (y * img.width + x) * 4;
      r += img.data[i]!;
      g += img.data[i + 1]!;
      b += img.data[i + 2]!;
      n++;
    }
  }
  if (n === 0) throw new RangeError('empty crop');
  const meanRgb: [number, number, number] = [r / n, g / n, b / n];
  const [h, s, v] = rgbToHsv(meanRgb[0] / 255, meanRgb[1] / 255, meanRgb[2] / 255);
  return { meanRgb, hue: h, saturation: s, brightness: v, pixelCount: n };
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}
