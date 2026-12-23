/**
 * Photo-quality checks for the analysed square: too dark, too bright, blurry, or nothing
 * to look at. These are cheap HEURISTICS on a downscaled grey copy of the crop — not a
 * model — used only to give the user a concrete next step ("hold still", "more light")
 * and to stop auto-capture on a poor frame. Thresholds are initial guesses to be tuned on
 * field-log captures; the debug overlay shows the raw metrics. See docs/UX_FLOW.md.
 */
import type { CropRect } from '../crop/geometry';
import type { RgbaImage } from '../inference/preprocess';

export type QualityIssue = 'too-dark' | 'too-bright' | 'blurry' | 'low-detail';

export interface QualityMetrics {
  /** Mean luma 0–255 (Rec. 601). */
  luma: number;
  /** Share of near-white pixels (> 250). */
  clipped: number;
  /** Luma standard deviation — overall detail/contrast. */
  contrast: number;
  /** Variance of the 4-neighbour Laplacian — local sharpness. */
  sharpness: number;
}

export interface QualityResult {
  issue: QualityIssue | null;
  metrics: QualityMetrics;
}

export const QUALITY_THRESHOLDS = {
  /** Grid the crop is reduced to before measuring (keeps it fast and scale-independent). */
  grid: 96,
  minLuma: 45,
  maxLuma: 215,
  maxClipped: 0.25,
  /** Below this contrast there is nothing to analyse (wall, table, finger over the lens). */
  minContrast: 6,
  /** Below this Laplacian variance a textured scene is considered blurry. */
  minSharpness: 12,
} as const;

/** Box-averages the crop into a grid×grid luma image (float, 0–255). */
export function downscaleLuma(img: RgbaImage, crop: CropRect, grid: number = QUALITY_THRESHOLDS.grid): Float64Array {
  const out = new Float64Array(grid * grid);
  const cell = crop.width / grid;
  for (let gy = 0; gy < grid; gy++) {
    const y0 = crop.y + Math.floor(gy * cell);
    const y1 = Math.max(y0 + 1, crop.y + Math.floor((gy + 1) * cell));
    for (let gx = 0; gx < grid; gx++) {
      const x0 = crop.x + Math.floor(gx * cell);
      const x1 = Math.max(x0 + 1, crop.x + Math.floor((gx + 1) * cell));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1 && y < img.height; y++) {
        let i = (y * img.width + x0) * 4;
        for (let x = x0; x < x1 && x < img.width; x++, i += 4) {
          sum += 0.299 * img.data[i]! + 0.587 * img.data[i + 1]! + 0.114 * img.data[i + 2]!;
          n++;
        }
      }
      out[gy * grid + gx] = n ? sum / n : 0;
    }
  }
  return out;
}

export function measureQuality(img: RgbaImage, crop: CropRect): QualityMetrics {
  const g = QUALITY_THRESHOLDS.grid;
  const grid = Math.max(8, Math.min(g, crop.width, crop.height));
  const l = downscaleLuma(img, crop, grid);
  let sum = 0;
  let clipped = 0;
  for (const v of l) {
    sum += v;
    if (v > 250) clipped++;
  }
  const n = l.length;
  const luma = sum / n;
  let varSum = 0;
  for (const v of l) varSum += (v - luma) ** 2;
  let lapSum = 0;
  let lapSq = 0;
  let m = 0;
  for (let y = 1; y < grid - 1; y++) {
    for (let x = 1; x < grid - 1; x++) {
      const i = y * grid + x;
      const lap = l[i - 1]! + l[i + 1]! + l[i - grid]! + l[i + grid]! - 4 * l[i]!;
      lapSum += lap;
      lapSq += lap * lap;
      m++;
    }
  }
  const lapMean = m ? lapSum / m : 0;
  return { luma, clipped: clipped / n, contrast: Math.sqrt(varSum / n), sharpness: m ? lapSq / m - lapMean ** 2 : 0 };
}

export function classifyQuality(metrics: QualityMetrics): QualityIssue | null {
  const t = QUALITY_THRESHOLDS;
  if (metrics.luma < t.minLuma) return 'too-dark';
  if (metrics.luma > t.maxLuma || metrics.clipped > t.maxClipped) return 'too-bright';
  if (metrics.contrast < t.minContrast) return 'low-detail';
  if (metrics.sharpness < t.minSharpness) return 'blurry';
  return null;
}

export function assessQuality(img: RgbaImage, crop: CropRect): QualityResult {
  const metrics = measureQuality(img, crop);
  return { issue: classifyQuality(metrics), metrics };
}

/** User-facing guidance for each issue (shown live and on the result). */
export const QUALITY_GUIDANCE: Record<QualityIssue, { short: string; long: string }> = {
  'too-dark': { short: 'Too dark — find more light', long: 'The photo is too dark to judge colour. Move to brighter light (avoid your own shadow) and try again.' },
  'too-bright': { short: 'Too bright — avoid glare', long: 'Part of the fruit is washed out by glare. Tilt the avocado or step away from the direct light and try again.' },
  blurry: { short: 'Hold still', long: 'The photo looks blurry. Hold the phone still for a moment; more light also helps the camera focus.' },
  'low-detail': { short: 'Point the square at one avocado', long: "There isn't enough in the square to analyse. Fill it with one avocado." },
};
