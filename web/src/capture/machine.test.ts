import { describe, expect, it } from 'vitest';
import { canStartCamera, captureReducer, classifyCameraError, initialState, type CaptureEvent, type CaptureState, type CapturedImage } from './machine';

const image = { source: 'upload', canvas: {} as HTMLCanvasElement, width: 100, height: 80, name: 'x.jpg' } satisfies CapturedImage;
const crop = { x: 10, y: 0, width: 80, height: 80 };
const unavailable = { status: 'unavailable', reason: 'no-model', detail: 'none' } as const;

const run = (events: CaptureEvent[], from: CaptureState = initialState) => events.reduce(captureReducer, from);

describe('captureReducer', () => {
  it('walks the camera journey: idle → requesting → streaming → captured → analyzing → result → idle', () => {
    const states = [
      { type: 'START_CAMERA', session: 1, facing: 'environment' },
      { type: 'CAMERA_READY', session: 1 },
      { type: 'CAPTURED', session: 1, image: { ...image, source: 'camera' }, crop },
      { type: 'ANALYZE', request: 2 },
      { type: 'ANALYSIS_DONE', request: 2, outcome: unavailable, color: null, quality: null },
      { type: 'RESET' },
    ].reduce<string[]>((acc, _e, i, all) => [...acc, run(all.slice(0, i + 1) as CaptureEvent[]).phase], []);
    expect(states).toEqual(['requesting', 'streaming', 'captured', 'analyzing', 'result', 'idle']);
  });

  it('does not open a second session while one is live with the same facing', () => {
    const s = run([{ type: 'START_CAMERA', session: 1, facing: 'environment' }]);
    expect(canStartCamera(s, 'environment')).toBe(false);
    expect(captureReducer(s, { type: 'START_CAMERA', session: 2, facing: 'environment' })).toBe(s);
  });

  it('a facing change supersedes the old session; its late READY is ignored', () => {
    const s = run([
      { type: 'START_CAMERA', session: 1, facing: 'environment' },
      { type: 'START_CAMERA', session: 2, facing: 'user' },
      { type: 'CAMERA_READY', session: 1 },
    ]);
    expect(s).toEqual({ phase: 'requesting', session: 2, facing: 'user' });
  });

  it('ignores camera events that arrive after reset', () => {
    const s = run([{ type: 'START_CAMERA', session: 1, facing: 'environment' }, { type: 'RESET' }, { type: 'CAMERA_READY', session: 1 }]);
    expect(s.phase).toBe('idle');
    expect(run([{ type: 'CAMERA_UNAVAILABLE', session: 1, reason: 'permission-denied', detail: '' }], s).phase).toBe('idle');
  });

  it('maps permission denial to unavailable', () => {
    const s = run([
      { type: 'START_CAMERA', session: 1, facing: 'environment' },
      { type: 'CAMERA_UNAVAILABLE', session: 1, reason: 'permission-denied', detail: 'denied' },
    ]);
    expect(s).toMatchObject({ phase: 'unavailable', reason: 'permission-denied' });
  });

  it('ignores a stale analysis result after the crop changed and analysis restarted', () => {
    const s = run([
      { type: 'UPLOAD_STARTED', request: 1 },
      { type: 'UPLOAD_DECODED', request: 1, image, crop },
      { type: 'ANALYZE', request: 2 },
      { type: 'RESET' },
      { type: 'ANALYSIS_DONE', request: 2, outcome: unavailable, color: null, quality: null },
    ]);
    expect(s.phase).toBe('idle');
  });

  it('a stale decode cannot replace a newer upload', () => {
    const s = run([
      { type: 'UPLOAD_STARTED', request: 1 },
      { type: 'UPLOAD_STARTED', request: 2 },
      { type: 'UPLOAD_DECODED', request: 1, image: { ...image, name: 'old.jpg' }, crop },
    ]);
    expect(s).toEqual({ phase: 'decoding', request: 2 });
  });

  it('editing the crop after a result invalidates that result', () => {
    const s = run([
      { type: 'UPLOAD_STARTED', request: 1 },
      { type: 'UPLOAD_DECODED', request: 1, image, crop },
      { type: 'ANALYZE', request: 2 },
      { type: 'ANALYSIS_DONE', request: 2, outcome: unavailable, color: null, quality: null },
      { type: 'CROP_CHANGED', crop: { ...crop, x: 0 } },
    ]);
    expect(s).toMatchObject({ phase: 'captured', crop: { x: 0 } });
  });

  it('cannot start camera or upload while analysing', () => {
    const s = run([{ type: 'UPLOAD_STARTED', request: 1 }, { type: 'UPLOAD_DECODED', request: 1, image, crop }, { type: 'ANALYZE', request: 2 }]);
    expect(captureReducer(s, { type: 'START_CAMERA', session: 3, facing: 'environment' })).toBe(s);
    expect(captureReducer(s, { type: 'UPLOAD_STARTED', request: 3 })).toBe(s);
  });

  it('rejected uploads go to a recoverable error, and reset recovers without reload', () => {
    const s = run([{ type: 'UPLOAD_REJECTED', request: null, detail: 'empty' }]);
    expect(s).toEqual({ phase: 'error', detail: 'empty' });
    expect(captureReducer(s, { type: 'RESET' }).phase).toBe('idle');
  });
});

describe('classifyCameraError', () => {
  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['SecurityError', 'permission-denied'],
    ['NotFoundError', 'no-camera'],
    ['OverconstrainedError', 'no-camera'],
    ['NotReadableError', 'in-use'],
    ['NotSupportedError', 'unsupported'], // e.g. embedded WebViews / headless shells without capture support
  ])('%s → %s', (name, reason) => {
    expect(classifyCameraError(new DOMException('x', name))).toMatchObject({ kind: 'unavailable', reason });
  });

  it('unknown failures are errors that suggest upload', () => {
    expect(classifyCameraError(new Error('weird'))).toMatchObject({ kind: 'error' });
    expect(classifyCameraError(undefined)).toMatchObject({ kind: 'error' });
  });
});
