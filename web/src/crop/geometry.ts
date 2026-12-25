/**
 * Crop geometry. The crop rectangle always lives in *source pixel* coordinates — the
 * pixels of the decoded image (EXIF orientation already applied) or the raw video frame.
 * The on-screen overlay is derived from it, never the other way round, so display
 * scaling cannot leak into what the model sees.
 */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_CROP_PX = 32;

/** Largest centred square, scaled by `fraction` (default crop and "Reset crop"). */
export function defaultCrop(source: Size, fraction = 0.8): CropRect {
  assertPositiveSize(source);
  const side = Math.max(Math.min(MIN_CROP_PX, source.width, source.height), Math.round(Math.min(source.width, source.height) * fraction));
  return {
    x: Math.floor((source.width - side) / 2),
    y: Math.floor((source.height - side) / 2),
    width: side,
    height: side,
  };
}

/** Square crop clamped inside the source with integer coordinates. */
export function clampSquareCrop(crop: CropRect, source: Size): CropRect {
  assertPositiveSize(source);
  const maxSide = Math.min(source.width, source.height);
  const minSide = Math.min(MIN_CROP_PX, maxSide);
  const side = Math.round(Math.min(Math.max(Math.min(crop.width, crop.height), minSide), maxSide));
  const x = Math.round(Math.min(Math.max(crop.x, 0), source.width - side));
  const y = Math.round(Math.min(Math.max(crop.y, 0), source.height - side));
  return { x, y, width: side, height: side };
}

/** Converts a pointer delta measured in CSS pixels on the displayed image into source pixels. */
export function displayDeltaToSource(dx: number, dy: number, displayed: Size, source: Size): { dx: number; dy: number } {
  assertPositiveSize(displayed);
  return { dx: (dx * source.width) / displayed.width, dy: (dy * source.height) / displayed.height };
}

/** Overlay position as percentages of the displayed image box. */
export function cropToOverlayPercent(crop: CropRect, source: Size): { left: number; top: number; width: number; height: number } {
  return {
    left: (crop.x / source.width) * 100,
    top: (crop.y / source.height) * 100,
    width: (crop.width / source.width) * 100,
    height: (crop.height / source.height) * 100,
  };
}

export function moveCrop(crop: CropRect, dx: number, dy: number, source: Size): CropRect {
  return clampSquareCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, source);
}

/** Resize around the crop centre. */
export function resizeCrop(crop: CropRect, delta: number, source: Size): CropRect {
  const side = Math.min(crop.width, crop.height) + delta;
  const cx = crop.x + crop.width / 2;
  const cy = crop.y + crop.height / 2;
  return clampSquareCrop({ x: cx - side / 2, y: cy - side / 2, width: side, height: side }, source);
}

function assertPositiveSize(s: Size): void {
  if (!(s.width > 0 && s.height > 0) || !Number.isFinite(s.width) || !Number.isFinite(s.height)) {
    throw new RangeError(`size must be positive and finite, got ${s.width}×${s.height}`);
  }
}

/**
 * Maps a centred square reticle drawn over an `object-fit: cover` video back to source
 * pixels of the video frame. `fraction` is the reticle side as a share of the container's
 * short side. The result is clamped and square, so it can be used directly as a crop.
 */
export function coverReticleToSource(container: Size, frame: Size, fraction: number): CropRect {
  assertPositiveSize(container);
  assertPositiveSize(frame);
  const scale = Math.max(container.width / frame.width, container.height / frame.height);
  const sideDisplay = Math.min(container.width, container.height) * fraction;
  const side = sideDisplay / scale;
  const cx = frame.width / 2;
  const cy = frame.height / 2;
  return clampSquareCrop({ x: cx - side / 2, y: cy - side / 2, width: side, height: side }, frame);
}

/**
 * Inverse of `coverReticleToSource`: maps a source-pixel square crop back to overlay
 * percentages over an `object-fit: cover` container (mirrored horizontally when requested,
 * e.g. for a front-facing preview).
 */
export function cropToCoverOverlayPercent(
  crop: CropRect,
  frame: Size,
  container: Size,
  mirrorX = false,
): { left: number; top: number; width: number; height: number } {
  assertPositiveSize(frame);
  assertPositiveSize(container);
  const scale = Math.max(container.width / frame.width, container.height / frame.height);
  const offsetX = (container.width - frame.width * scale) / 2;
  const offsetY = (container.height - frame.height * scale) / 2;
  const widthPct = ((crop.width * scale) / container.width) * 100;
  const heightPct = ((crop.height * scale) / container.height) * 100;
  const rawLeft = ((offsetX + crop.x * scale) / container.width) * 100;
  const left = mirrorX ? 100 - rawLeft - widthPct : rawLeft;
  const top = ((offsetY + crop.y * scale) / container.height) * 100;
  return { left, top, width: widthPct, height: heightPct };
}
