/**
 * Browser side of the sample gallery. A sample is drawn in this browser and encoded as a
 * PNG `File`, then handed to the same path as an upload: file checks, decoding, default
 * crop, quality check, colour readout and the model step. Nothing is fetched or sent.
 */
import { ImageInputError, makeCanvas, releaseCanvas } from '../capture/image';
import { renderSample, SAMPLE_BY_ID, SAMPLE_SIZE, type SampleId } from './procedural';

export async function sampleFile(id: SampleId, doc: Document = document): Promise<File> {
  const { width, height } = SAMPLE_SIZE;
  const canvas = makeCanvas(width, height, doc);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageInputError('Canvas 2D is not available in this browser.');
    ctx.putImageData(new ImageData(renderSample(SAMPLE_BY_ID[id], width, height), width, height), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new ImageInputError('The sample image could not be prepared in this browser.');
    return new File([blob], `ripecheck-sample-${id}.png`, { type: 'image/png' });
  } finally {
    releaseCanvas(canvas);
  }
}

const thumbs = new Map<string, ImageData>();

/** Small rendering of a sample for the gallery (cached; same drawing, smaller). */
export function sampleThumbnail(id: SampleId, width: number, height: number): ImageData {
  const key = `${id}@${width}x${height}`;
  let data = thumbs.get(key);
  if (!data) {
    data = new ImageData(renderSample(SAMPLE_BY_ID[id], width, height), width, height);
    thumbs.set(key, data);
  }
  return data;
}
