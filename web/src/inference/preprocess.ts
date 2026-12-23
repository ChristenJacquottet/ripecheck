/**
 * ripecheck-preprocess-v1 — the canonical image → tensor transform.
 *
 * Implemented identically in `ml/ripecheck_ml/preprocess.py`. Both implementations are
 * checked against the same golden vectors in `contracts/golden/` so the pixels a model
 * sees in the browser match the pixels it saw during training and offline evaluation.
 * We do NOT use canvas drawImage scaling for resizing: browser resamplers are
 * unspecified and differ between engines. See docs/MODEL_CONTRACT.md for the spec.
 */
import type { CropRect } from '../crop/geometry';

export interface RgbaImage {
  width: number;
  height: number;
  /** Unpremultiplied RGBA, row-major, 4 bytes per pixel (ImageData layout). */
  data: Uint8ClampedArray | Uint8Array;
}

export interface PreprocessSpec {
  width: number;
  height: number;
  mean: readonly [number, number, number];
  std: readonly [number, number, number];
}

export class PreprocessError extends Error {}

function assertCrop(img: RgbaImage, crop: CropRect): void {
  const { x, y, width: w, height: h } = crop;
  if (![x, y, w, h].every(Number.isInteger) || w <= 0 || h <= 0) {
    throw new PreprocessError('crop must be a positive integer rectangle');
  }
  if (x < 0 || y < 0 || x + w > img.width || y + h > img.height) {
    throw new PreprocessError('crop lies outside the image');
  }
  if (img.data.length !== img.width * img.height * 4) {
    throw new PreprocessError('pixel buffer size does not match dimensions');
  }
}

/**
 * Copies the crop's RGBA bytes into a new, tightly packed image. Preprocessing the copy
 * with the full rectangle `{0, 0, w, h}` reads exactly the same bytes in the same order as
 * preprocessing the original with `crop`, so the result is bit-identical. Used to hand only
 * the needed pixels to the inference worker (its buffer is transferred, not cloned).
 */
export function extractCrop(img: RgbaImage, crop: CropRect): RgbaImage {
  assertCrop(img, crop);
  const { x, y, width: w, height: h } = crop;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const start = ((y + row) * img.width + x) * 4;
    data.set(img.data.subarray(start, start + w * 4), row * w * 4);
  }
  return { width: w, height: h, data };
}

/** Step 1: crop to an RGB float64 plane-major buffer [3][h][w] with values 0..255. */
export function cropRgb(img: RgbaImage, crop: CropRect): { w: number; h: number; planes: Float64Array } {
  assertCrop(img, crop);
  const { x, y, width: w, height: h } = crop;
  const planes = new Float64Array(3 * w * h);
  const plane = w * h;
  for (let row = 0; row < h; row++) {
    let src = ((y + row) * img.width + x) * 4;
    let dst = row * w;
    for (let col = 0; col < w; col++, src += 4, dst++) {
      planes[dst] = img.data[src]!;
      planes[plane + dst] = img.data[src + 1]!;
      planes[2 * plane + dst] = img.data[src + 2]!;
    }
  }
  return { w, h, planes };
}

/** Step 2: integer box pre-filter (anti-aliasing for large downscales). */
export function boxDownsample(
  src: { w: number; h: number; planes: Float64Array },
  outW: number,
  outH: number,
): { w: number; h: number; planes: Float64Array } {
  const k = Math.max(1, Math.floor(Math.min(src.w / outW, src.h / outH)));
  if (k === 1) return src;
  const w = Math.floor(src.w / k);
  const h = Math.floor(src.h / k);
  const planes = new Float64Array(3 * w * h);
  const inv = 1 / (k * k);
  for (let c = 0; c < 3; c++) {
    const sOff = c * src.w * src.h;
    const dOff = c * w * h;
    for (let oy = 0; oy < h; oy++) {
      for (let ox = 0; ox < w; ox++) {
        let sum = 0;
        for (let dy = 0; dy < k; dy++) {
          let i = sOff + (oy * k + dy) * src.w + ox * k;
          for (let dx = 0; dx < k; dx++, i++) sum += src.planes[i]!;
        }
        planes[dOff + oy * w + ox] = sum * inv;
      }
    }
  }
  return { w, h, planes };
}

/** Step 3: bilinear resize, half-pixel centres, edge clamping, no antialiasing. */
export function bilinearResize(
  src: { w: number; h: number; planes: Float64Array },
  outW: number,
  outH: number,
): Float64Array {
  const out = new Float64Array(3 * outW * outH);
  const sx = src.w / outW;
  const sy = src.h / outH;
  const xs0 = new Int32Array(outW);
  const xs1 = new Int32Array(outW);
  const wx = new Float64Array(outW);
  for (let ox = 0; ox < outW; ox++) {
    const fx = Math.min(Math.max((ox + 0.5) * sx - 0.5, 0), src.w - 1);
    const x0 = Math.floor(fx);
    xs0[ox] = x0;
    xs1[ox] = Math.min(x0 + 1, src.w - 1);
    wx[ox] = fx - x0;
  }
  for (let c = 0; c < 3; c++) {
    const sOff = c * src.w * src.h;
    const dOff = c * outW * outH;
    for (let oy = 0; oy < outH; oy++) {
      const fy = Math.min(Math.max((oy + 0.5) * sy - 0.5, 0), src.h - 1);
      const y0 = Math.floor(fy);
      const y1 = Math.min(y0 + 1, src.h - 1);
      const wy = fy - y0;
      const r0 = sOff + y0 * src.w;
      const r1 = sOff + y1 * src.w;
      for (let ox = 0; ox < outW; ox++) {
        const a = src.planes[r0 + xs0[ox]!]!;
        const b = src.planes[r0 + xs1[ox]!]!;
        const cc = src.planes[r1 + xs0[ox]!]!;
        const d = src.planes[r1 + xs1[ox]!]!;
        const w = wx[ox]!;
        const top = a + (b - a) * w;
        const bottom = cc + (d - cc) * w;
        out[dOff + oy * outW + ox] = top + (bottom - top) * wy;
      }
    }
  }
  return out;
}

/** Full pipeline: crop → box prefilter → bilinear → scale to [0,1] → normalise. NCHW float32. */
export function preprocess(img: RgbaImage, crop: CropRect, spec: PreprocessSpec): Float32Array {
  const cropped = cropRgb(img, crop);
  const filtered = boxDownsample(cropped, spec.width, spec.height);
  const resized = bilinearResize(filtered, spec.width, spec.height);
  const plane = spec.width * spec.height;
  const out = new Float32Array(3 * plane);
  for (let c = 0; c < 3; c++) {
    const mean = spec.mean[c]!;
    const std = spec.std[c]!;
    for (let i = 0; i < plane; i++) {
      out[c * plane + i] = (resized[c * plane + i]! / 255 - mean) / std;
    }
  }
  if (!out.every(Number.isFinite)) throw new PreprocessError('preprocessing produced non-finite values');
  return out;
}

/**
 * Deterministic synthetic test image shared with the Python implementation
 * (`ml/ripecheck_ml/preprocess.py::golden_pattern`). Not a photo of anything.
 */
export function goldenPattern(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 7 + y * 3) % 256;
      data[i + 1] = (x * y) % 256;
      data[i + 2] = (x + 2 * y) % 256;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}
