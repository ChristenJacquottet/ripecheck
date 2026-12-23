import { describe, expect, it, vi } from 'vitest';
import { captureVideoFrame, ImageInputError, validateDimensions, validateImageFile } from './image';

describe('validateImageFile', () => {
  it.each([
    [null, /No file/],
    [{ name: 'a.jpg', type: 'image/jpeg', size: 0 }, /empty/],
    [{ name: 'a.gif', type: 'image/gif', size: 10 }, /not a supported image/],
    [{ name: 'a.txt', type: 'text/plain', size: 10 }, /not a supported image/],
    [{ name: 'a.heic', type: '', size: 10 }, /not a supported image/],
    [{ name: 'a.jpg', type: 'image/jpeg', size: 26 * 1024 * 1024 }, /larger than 25 MB/],
  ])('rejects %j', (file, msg) => {
    expect(validateImageFile(file)).toMatch(msg);
  });

  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s', (type) => {
    expect(validateImageFile({ name: 'a', type, size: 1000 })).toBeNull();
  });

  it('rejects zero and huge dimensions', () => {
    expect(validateDimensions(0, 10)).toMatch(/no pixels/);
    expect(validateDimensions(10_000, 10_000)).toMatch(/too large/);
    expect(validateDimensions(4000, 3000)).toBeNull();
  });
});

describe('captureVideoFrame', () => {
  function fakeDoc() {
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
    return { doc: { createElement: () => canvas } as unknown as Document, canvas, drawImage };
  }

  it('copies only the video element at native resolution (read at capture time)', () => {
    const { doc, canvas, drawImage } = fakeDoc();
    const video = { videoWidth: 1080, videoHeight: 1920, readyState: 4 } as HTMLVideoElement;
    const out = captureVideoFrame(video, doc);
    expect(out).toBe(canvas);
    expect([canvas.width, canvas.height]).toEqual([1080, 1920]);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1080, 1920);
  });

  it('refuses zero-size or not-ready video', () => {
    const { doc } = fakeDoc();
    expect(() => captureVideoFrame({ videoWidth: 0, videoHeight: 0, readyState: 4 } as HTMLVideoElement, doc)).toThrow(ImageInputError);
    expect(() => captureVideoFrame({ videoWidth: 640, videoHeight: 480, readyState: 1 } as HTMLVideoElement, doc)).toThrow(ImageInputError);
  });
});
