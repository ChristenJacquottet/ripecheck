import { describe, expect, it, vi } from 'vitest';
import { CameraController, cameraSupport, constraintsFor } from './camera';

function fakeStream() {
  const track = { stop: vi.fn(), readyState: 'live' as string };
  track.stop.mockImplementation(() => void (track.readyState = 'ended'));
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

describe('CameraController', () => {
  it('requests the rear camera without audio', () => {
    expect(constraintsFor('environment')).toMatchObject({ audio: false, video: { facingMode: { ideal: 'environment' } } });
  });

  it('stops the previous stream before starting another (source change)', async () => {
    const a = fakeStream();
    const b = fakeStream();
    const gum = vi.fn().mockResolvedValueOnce(a.stream).mockResolvedValueOnce(b.stream);
    const c = new CameraController({ getUserMedia: gum });
    await c.start('environment');
    await c.start('user');
    expect(a.track.stop).toHaveBeenCalledTimes(1);
    expect(b.track.stop).not.toHaveBeenCalled();
    expect(c.active).toBe(b.stream);
  });

  it('never accumulates live tracks over repeated start/stop cycles', async () => {
    const all: ReturnType<typeof fakeStream>[] = [];
    const c = new CameraController({
      getUserMedia: async () => {
        const s = fakeStream();
        all.push(s);
        return s.stream;
      },
    });
    for (let i = 0; i < 20; i++) {
      await c.start(i % 2 ? 'user' : 'environment');
      if (i % 3 === 0) c.stop();
    }
    c.stop();
    expect(all).toHaveLength(20);
    expect(all.filter((s) => s.track.readyState === 'live')).toHaveLength(0);
  });

  it('stops a stream that resolves after it was superseded or cancelled', async () => {
    const slow = deferred<MediaStream>();
    const late = fakeStream();
    const c = new CameraController({ getUserMedia: () => slow.promise });
    const pending = c.start('environment');
    c.stop(); // user pressed Cancel while the permission prompt was open
    slow.resolve(late.stream);
    expect(await pending).toBeNull();
    expect(late.track.stop).toHaveBeenCalled();
    expect(c.active).toBeNull();
  });

  it('propagates permission errors', async () => {
    const c = new CameraController({ getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')) });
    await expect(c.start('environment')).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(c.active).toBeNull();
  });

  it('detects missing API and insecure contexts', () => {
    expect(cameraSupport({ isSecureContext: false, navigator: {} })).toBe('insecure-context');
    expect(cameraSupport({ isSecureContext: true, navigator: {} })).toBe('unsupported');
    expect(cameraSupport({ isSecureContext: true, navigator: { mediaDevices: { getUserMedia: async () => ({}) as MediaStream } } })).toBe('ok');
  });
});
