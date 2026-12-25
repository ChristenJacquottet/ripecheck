/**
 * Fast, zero-dependency foreground auto-framing for live camera frames and uploaded
 * photos. Estimates the scene border background in luminance + chroma (YCbCr-like),
 * isolates the strongest compact foreground component, and computes a padded, clamped,
 * integer square crop around it with optional EMA smoothing across live frames.
 *
 * When the scene is uniform, too noisy, or lacks an isolated foreground subject, it
 * falls back cleanly to the provided reticle/default centred square. Never alters pixels
 * or preprocessing; produces only a source-pixel `CropRect`.
 */
import { clampSquareCrop, defaultCrop, MIN_CROP_PX, type CropRect, type Size } from '../crop/geometry';
import type { RgbaImage } from '../inference/preprocess';
import { measureQuality, QUALITY_THRESHOLDS, type QualityMetrics } from './quality';

export interface AutoFrameOptions {
  /** Fallback square crop when the scene is uniform or no clear subject stands out. */
  fallback?: CropRect;
  /** Previous crop for temporal EMA smoothing during live scanning. */
  previous?: CropRect | null;
  /** EMA smoothing factor in (0, 1]; higher responds faster, lower is steadier. */
  alpha?: number;
  /** Longest-axis grid size for coarse foreground segmentation. */
  grid?: number;
  /** Padding around the detected subject bounding box, as a share of its size. */
  padding?: number;
  /** Minimum auto-framed square side as a share of the image's short side. */
  minFraction?: number;
  /** Maximum auto-framed square side as a share of the image's short side. */
  maxFraction?: number;
}

export interface AutoFrameResult {
  /** Clamped, integer square crop in source pixel coordinates. */
  crop: CropRect;
  /** True when a distinct foreground subject was located; false on uniform/fallback scenes. */
  detected: boolean;
  /** Heuristic foreground-separation strength in [0, 1] (0 when falling back). */
  confidence: number;
  /** Quality metrics measured on the image (reusing `quality.ts`). */
  quality: QualityMetrics;
}

export const AUTO_FRAME_DEFAULTS = {
  alpha: 0.35,
  grid: 48,
  padding: 0.18,
  minFraction: 0.36,
  maxFraction: 0.88,
  minDistance: 24,
  spreadMultiplier: 2.4,
  minAreaRatio: 0.025,
  maxAreaRatio: 0.78,
  maxBorderTouchRatio: 0.62,
} as const;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function quantile(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[idx]!;
}

/**
 * Exponential moving average over square crops in source pixel coordinates. Smooths
 * centre and side independently, then clamps to an integer in-bounds square.
 */
export function smoothCrop(
  previous: CropRect | null | undefined,
  next: CropRect,
  source: Size,
  alpha: number = AUTO_FRAME_DEFAULTS.alpha,
): CropRect {
  const clampedNext = clampSquareCrop(next, source);
  if (!previous) return clampedNext;
  const clampedPrev = clampSquareCrop(previous, source);
  const a = clamp01(alpha);
  if (a >= 1) return clampedNext;
  const prevCx = clampedPrev.x + clampedPrev.width / 2;
  const prevCy = clampedPrev.y + clampedPrev.height / 2;
  const nextCx = clampedNext.x + clampedNext.width / 2;
  const nextCy = clampedNext.y + clampedNext.height / 2;
  const cx = prevCx + (nextCx - prevCx) * a;
  const cy = prevCy + (nextCy - prevCy) * a;
  const side = clampedPrev.width + (clampedNext.width - clampedPrev.width) * a;
  return clampSquareCrop({ x: cx - side / 2, y: cy - side / 2, width: side, height: side }, source);
}

/** Downsamples the full RGBA image into coarse Rec. 601 (Y, Cb, Cr) planes. */
function downsampleYcc(
  img: RgbaImage,
  gw: number,
  gh: number,
): { y: Float64Array; cb: Float64Array; cr: Float64Array } {
  const total = gw * gh;
  const yPlane = new Float64Array(total);
  const cbPlane = new Float64Array(total);
  const crPlane = new Float64Array(total);
  const cellW = img.width / gw;
  const cellH = img.height / gh;

  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * cellW));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      for (let py = y0; py < y1 && py < img.height; py++) {
        let i = (py * img.width + x0) * 4;
        for (let px = x0; px < x1 && px < img.width; px++, i += 4) {
          sr += img.data[i]!;
          sg += img.data[i + 1]!;
          sb += img.data[i + 2]!;
          n++;
        }
      }
      const idx = gy * gw + gx;
      if (n === 0) continue;
      const r = sr / n;
      const g = sg / n;
      const b = sb / n;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      yPlane[idx] = luma;
      cbPlane[idx] = b - luma;
      crPlane[idx] = r - luma;
    }
  }
  return { y: yPlane, cb: cbPlane, cr: crPlane };
}

/**
 * Analyses `img` to locate the primary foreground subject and return an integer square
 * crop around it, falling back to `opts.fallback` (or `defaultCrop`) on uniform or
 * unstructured frames.
 */
export function autoFrame(img: RgbaImage, opts: AutoFrameOptions = {}): AutoFrameResult {
  const size: Size = { width: img.width, height: img.height };
  const fallback = opts.fallback ? clampSquareCrop(opts.fallback, size) : defaultCrop(size);
  const alpha = opts.alpha ?? AUTO_FRAME_DEFAULTS.alpha;
  const fullRect: CropRect = { x: 0, y: 0, width: img.width, height: img.height };
  const quality = measureQuality(img, fullRect);

  const fallbackResult = (): AutoFrameResult => ({
    crop: smoothCrop(opts.previous, fallback, size, alpha),
    detected: false,
    confidence: 0,
    quality,
  });

  const maxGrid = opts.grid ?? AUTO_FRAME_DEFAULTS.grid;
  const longest = Math.max(img.width, img.height);
  const scale = Math.min(1, maxGrid / longest);
  const gw = Math.max(4, Math.round(img.width * scale));
  const gh = Math.max(4, Math.round(img.height * scale));
  const total = gw * gh;

  const { y, cb, cr } = downsampleYcc(img, gw, gh);

  // Fast exit when both luma contrast and chroma spread are flat (uniform wall/lens cover).
  if (quality.contrast < QUALITY_THRESHOLDS.minContrast) {
    let cbMin = Infinity;
    let cbMax = -Infinity;
    let crMin = Infinity;
    let crMax = -Infinity;
    for (let i = 0; i < total; i++) {
      if (cb[i]! < cbMin) cbMin = cb[i]!;
      if (cb[i]! > cbMax) cbMax = cb[i]!;
      if (cr[i]! < crMin) crMin = cr[i]!;
      if (cr[i]! > crMax) crMax = cr[i]!;
    }
    if (cbMax - cbMin < AUTO_FRAME_DEFAULTS.minDistance && crMax - crMin < AUTO_FRAME_DEFAULTS.minDistance) {
      return fallbackResult();
    }
  }

  // Sample border ring (outer ~10%, at least 1 cell thick) as the background reference.
  const ringX = Math.max(1, Math.floor(gw * 0.1));
  const ringY = Math.max(1, Math.floor(gh * 0.1));
  const isBorder = new Uint8Array(total);
  const borderIndices: number[] = [];
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      if (gx < ringX || gx >= gw - ringX || gy < ringY || gy >= gh - ringY) {
        const idx = gy * gw + gx;
        isBorder[idx] = 1;
        borderIndices.push(idx);
      }
    }
  }

  const bCount = borderIndices.length;
  const bY = new Float64Array(bCount);
  const bCb = new Float64Array(bCount);
  const bCr = new Float64Array(bCount);
  for (let i = 0; i < bCount; i++) {
    const idx = borderIndices[i]!;
    bY[i] = y[idx]!;
    bCb[i] = cb[idx]!;
    bCr[i] = cr[idx]!;
  }
  bY.sort();
  bCb.sort();
  bCr.sort();
  const bgY = quantile(bY, 0.5);
  const bgCb = quantile(bCb, 0.5);
  const bgCr = quantile(bCr, 0.5);

  // Measure background spread on the border using 75th percentile so a single hand/stem on
  // one edge does not mask the fruit, while a 50/50 split or full-frame texture does.
  const borderDist = new Float64Array(bCount);
  for (let i = 0; i < bCount; i++) {
    const idx = borderIndices[i]!;
    const dy = y[idx]! - bgY;
    const dcb = cb[idx]! - bgCb;
    const dcr = cr[idx]! - bgCr;
    borderDist[i] = Math.sqrt(dy * dy + 1.35 * (dcb * dcb + dcr * dcr));
  }
  borderDist.sort();
  const bgSpread = quantile(borderDist, 0.75);
  const threshold = Math.max(AUTO_FRAME_DEFAULTS.minDistance, bgSpread * AUTO_FRAME_DEFAULTS.spreadMultiplier);

  const dist = new Float64Array(total);
  const mask = new Uint8Array(total);
  let fgTotal = 0;
  for (let i = 0; i < total; i++) {
    const dy = y[i]! - bgY;
    const dcb = cb[i]! - bgCb;
    const dcr = cr[i]! - bgCr;
    const d = Math.sqrt(dy * dy + 1.35 * (dcb * dcb + dcr * dcr));
    dist[i] = d;
    if (d >= threshold) {
      mask[i] = 1;
      fgTotal++;
    }
  }

  const totalRatio = fgTotal / total;
  if (totalRatio < AUTO_FRAME_DEFAULTS.minAreaRatio || totalRatio > AUTO_FRAME_DEFAULTS.maxAreaRatio) {
    return fallbackResult();
  }

  // Find the strongest 4-connected foreground component (score combines contrast excess and gentle centre prior).
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let bestScore = -1;
  let bestCount = 0;
  let bestBorderCount = 0;
  let bestMinX = gw;
  let bestMaxX = 0;
  let bestMinY = gh;
  let bestMaxY = 0;
  let bestSumX = 0;
  let bestSumY = 0;
  let bestSumW = 0;
  let bestSumDist = 0;

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let count = 0;
    let borderCount = 0;
    let minX = gw;
    let maxX = 0;
    let minY = gh;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    let sumW = 0;
    let sumDist = 0;
    let score = 0;

    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      count++;
      if (isBorder[cur]) borderCount++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const d = dist[cur]!;
      const excess = Math.max(1, d - threshold * 0.5);
      const nx = (cx + 0.5) / gw - 0.5;
      const ny = (cy + 0.5) / gh - 0.5;
      const centerPrior = 1 - 0.35 * (nx * nx + ny * ny) * 2;
      sumX += (cx + 0.5) * excess;
      sumY += (cy + 0.5) * excess;
      sumW += excess;
      sumDist += d;
      score += excess * Math.max(0.4, centerPrior);

      if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (cx + 1 < gw && mask[cur + 1] && !visited[cur + 1]) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && mask[cur - gw] && !visited[cur - gw]) {
        visited[cur - gw] = 1;
        queue[tail++] = cur - gw;
      }
      if (cy + 1 < gh && mask[cur + gw] && !visited[cur + gw]) {
        visited[cur + gw] = 1;
        queue[tail++] = cur + gw;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCount = count;
      bestBorderCount = borderCount;
      bestMinX = minX;
      bestMaxX = maxX;
      bestMinY = minY;
      bestMaxY = maxY;
      bestSumX = sumX;
      bestSumY = sumY;
      bestSumW = sumW;
      bestSumDist = sumDist;
    }
  }

  const areaRatio = bestCount / total;
  const borderTouchRatio = bCount > 0 ? bestBorderCount / bCount : 0;
  if (
    bestCount === 0 ||
    areaRatio < AUTO_FRAME_DEFAULTS.minAreaRatio ||
    areaRatio > AUTO_FRAME_DEFAULTS.maxAreaRatio ||
    borderTouchRatio > AUTO_FRAME_DEFAULTS.maxBorderTouchRatio
  ) {
    return fallbackResult();
  }

  const cellW = img.width / gw;
  const cellH = img.height / gh;
  const boxW = (bestMaxX - bestMinX + 1) * cellW;
  const boxH = (bestMaxY - bestMinY + 1) * cellH;
  const boxCx = ((bestMinX + bestMaxX + 1) / 2) * cellW;
  const boxCy = ((bestMinY + bestMaxY + 1) / 2) * cellH;
  const centroidCx = bestSumW > 0 ? (bestSumX / bestSumW) * cellW : boxCx;
  const centroidCy = bestSumW > 0 ? (bestSumY / bestSumW) * cellH : boxCy;
  // Blend bounding-box centre with intensity-weighted centroid so tilted fruit stays inside the square.
  const cx = boxCx * 0.65 + centroidCx * 0.35;
  const cy = boxCy * 0.65 + centroidCy * 0.35;

  const shortSide = Math.min(img.width, img.height);
  const padding = opts.padding ?? AUTO_FRAME_DEFAULTS.padding;
  const minSide = Math.max(Math.min(MIN_CROP_PX, shortSide), Math.round(shortSide * (opts.minFraction ?? AUTO_FRAME_DEFAULTS.minFraction)));
  const maxSide = Math.min(shortSide, Math.round(shortSide * (opts.maxFraction ?? AUTO_FRAME_DEFAULTS.maxFraction)));
  const desiredSide = Math.max(boxW, boxH) * (1 + padding * 2);
  const side = Math.min(maxSide, Math.max(minSide, desiredSide));

  const target = clampSquareCrop({ x: cx - side / 2, y: cy - side / 2, width: side, height: side }, size);
  const crop = smoothCrop(opts.previous, target, size, alpha);
  const meanDist = bestSumDist / bestCount;
  const confidence = clamp01((meanDist - threshold) / 60 + 0.25);
  return { crop, detected: true, confidence, quality };
}

/** Stateful live-camera helper that maintains EMA smoothing across ticks. */
export function createAutoFramer(opts: Omit<AutoFrameOptions, 'previous'> = {}) {
  let previous: CropRect | null = null;
  return {
    update(img: RgbaImage, fallback?: CropRect): AutoFrameResult {
      const res = autoFrame(img, { ...opts, fallback: fallback ?? opts.fallback, previous });
      previous = res.crop;
      return res;
    },
    reset() {
      previous = null;
    },
    current(): CropRect | null {
      return previous;
    },
  };
}
