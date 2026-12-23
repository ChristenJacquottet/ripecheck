// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInferenceWorker } from './createWorker';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createInferenceWorker', () => {
  it('boots the bundled worker from a blob: module that imports it, and frees the blob once it runs', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:boot');
    const made: { url: string; listeners: Map<string, () => void> }[] = [];
    vi.stubGlobal(
      'Worker',
      class {
        listeners = new Map<string, () => void>();
        constructor(url: string, opts: WorkerOptions) {
          expect(opts).toMatchObject({ type: 'module' });
          made.push({ url, listeners: this.listeners });
        }
        addEventListener(type: string, fn: () => void) {
          this.listeners.set(type, fn);
        }
      },
    );
    createInferenceWorker();
    expect(made[0]!.url).toBe('blob:boot');
    expect(revoke).not.toHaveBeenCalled();
    made[0]!.listeners.get('message')!();
    expect(revoke).toHaveBeenCalledWith('blob:boot');
  });

  it('frees the blob URL when the Worker constructor throws, and rethrows for the fallback', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:boot');
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new DOMException('blocked', 'SecurityError');
        }
      },
    );
    expect(() => createInferenceWorker()).toThrow('blocked');
    expect(revoke).toHaveBeenCalledWith('blob:boot');
  });
});
