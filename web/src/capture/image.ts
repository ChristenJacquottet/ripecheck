/**
 * Getting raw pixels in: camera frames and uploaded files. Both produce a canvas that
 * holds only source pixels; overlays are separate DOM elements and are never drawn here.
 */
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PIXELS = 50_000_000;

export class ImageInputError extends Error {}

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

/** Cheap checks before decoding. Returns a user-facing message, or null if acceptable. */
export function validateImageFile(file: FileLike | null | undefined): string | null {
  if (!file) return 'No file was selected.';
  if (file.size === 0) return `“${file.name}” is empty (0 bytes). Choose a different photo.`;
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return `“${file.name}” is not a supported image. Use a JPEG, PNG or WebP photo.`;
  }
  if (file.size > MAX_FILE_BYTES) return `“${file.name}” is larger than 25 MB. Choose a smaller photo.`;
  return null;
}

export function validateDimensions(width: number, height: number): string | null {
  if (!(width > 0 && height > 0)) return 'The image has no pixels (zero width or height).';
  if (width * height > MAX_PIXELS) return 'The image is too large to process on this device (over 50 megapixels).';
  return null;
}

export function makeCanvas(width: number, height: number, doc: Document = document): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new ImageInputError('Canvas 2D is not available in this browser.');
  return ctx;
}

/**
 * Copies the current video frame at its native resolution. Dimensions are read at capture
 * time so device rotation between frames is handled. Only the <video> element is drawn.
 */
export function captureVideoFrame(video: HTMLVideoElement, doc: Document = document): HTMLCanvasElement {
  const width = video.videoWidth;
  const height = video.videoHeight;
  const problem = validateDimensions(width, height);
  if (problem || video.readyState < 2) {
    throw new ImageInputError('The camera has not delivered a frame yet. Wait a moment and capture again.');
  }
  const canvas = makeCanvas(width, height, doc);
  context2d(canvas).drawImage(video, 0, 0, width, height);
  return canvas;
}

/** Decodes an uploaded file with EXIF orientation applied. */
export async function decodeImageFile(file: File, doc: Document = document): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageInputError(`“${file.name}” could not be decoded. It may be corrupted or in an unsupported format.`);
  }
  try {
    const problem = validateDimensions(bitmap.width, bitmap.height);
    if (problem) throw new ImageInputError(problem);
    const canvas = makeCanvas(bitmap.width, bitmap.height, doc);
    context2d(canvas).drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export function readPixels(canvas: HTMLCanvasElement): ImageData {
  return context2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
}

/** Frees the backing store of a canvas we no longer need (helps mobile memory). */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}
