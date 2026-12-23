import { describe, expect, it, vi } from 'vitest';
import { testMetadata } from '../../test/helpers';
import { loadModel, type LoadOptions, type RuntimeLike, type SessionLike, type TensorLike } from './adapter';
import type { ModelMetadata } from './metadata';
import { goldenPattern } from './preprocess';

const MODEL_BYTES = new Uint8Array([1, 2, 3, 4]).buffer;

function fakeTensor(data: unknown, dims: number[]): TensorLike & { disposed: boolean } {
  const t = { data, dims, disposed: false, dispose: () => void (t.disposed = true) };
  return t;
}

interface Harness {
  opts: LoadOptions;
  session: SessionLike & { released: boolean };
  tensors: ReturnType<typeof fakeTensor>[];
  fetched: string[];
}

function harness(
  meta: unknown,
  {
    mode = 'simulation',
    output = () => ({ logits: fakeTensor(new Float32Array([0, 3]), [1, 2]) }) as Record<string, TensorLike>,
    session: sessionPatch = {},
    bytes = MODEL_BYTES,
    sha = 'a'.repeat(64),
    status = 200,
  }: {
    mode?: LoadOptions['mode'];
    output?: () => Record<string, TensorLike>;
    session?: Partial<SessionLike>;
    bytes?: ArrayBuffer;
    sha?: string;
    status?: number;
  } = {},
): Harness {
  const tensors: ReturnType<typeof fakeTensor>[] = [];
  const fetched: string[] = [];
  const session = {
    inputNames: ['input'],
    outputNames: ['logits'],
    inputMetadata: [{ name: 'input', isTensor: true, shape: ['batch', 3, 224, 224] }],
    released: false,
    run: vi.fn(async () => {
      const out = output();
      Object.values(out).forEach((t) => tensors.push(t as ReturnType<typeof fakeTensor>));
      return out;
    }),
    release: vi.fn(async () => void (session.released = true)),
    ...sessionPatch,
  };
  const runtime: RuntimeLike = {
    createSession: vi.fn(async () => session),
    createTensor: (data, dims) => {
      const t = fakeTensor(data, [...dims]);
      tensors.push(t);
      return t;
    },
  };
  const opts: LoadOptions = {
    mode,
    baseUrl: 'https://app.test/ripecheck/',
    modelExpected: true,
    fetchFn: async (url) => {
      fetched.push(url);
      return {
        ok: status === 200,
        status,
        json: async () => meta,
        arrayBuffer: async () => bytes,
      };
    },
    loadRuntime: async () => runtime,
    digest: async () => sha,
  };
  return { opts, session, tensors, fetched };
}

const img = goldenPattern(64, 48);
const crop = { x: 8, y: 0, width: 48, height: 48 };

describe('loadModel refusals', () => {
  it('makes no requests when the build has no model', async () => {
    const h = harness(testMetadata());
    const r = await loadModel({ ...h.opts, modelExpected: false });
    expect(r).toMatchObject({ ok: false, outcome: { status: 'unavailable', reason: 'no-model' } });
    expect(h.fetched).toEqual([]);
  });

  it('reports a missing model as unavailable', async () => {
    const r = await loadModel(harness(null, { status: 404 }).opts);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'model-not-found' } });
  });

  it('resolves model files inside the mode slot, same origin', async () => {
    const h = harness(testMetadata());
    await loadModel(h.opts);
    expect(h.fetched).toEqual(['https://app.test/ripecheck/models/fixture/model.json', 'https://app.test/ripecheck/models/fixture/model.onnx']);
  });

  it.each([
    ['null class map', { ...testMetadata(), classes: null }, 'unknown-class-map'],
    ['malformed metadata', { ...testMetadata(), input: { width: 'big' } }, 'invalid-metadata'],
  ])('%s → unavailable', async (_n, meta, reason) => {
    const r = await loadModel(harness(meta).opts);
    expect(r).toMatchObject({ ok: false, outcome: { status: 'unavailable', reason } });
  });

  it.each<[LoadOptions['mode'], ModelMetadata['kind']]>([
    ['local', 'candidate'],
    ['local', 'synthetic-fixture'],
    ['local', 'smoke'],
    ['simulation', 'candidate'],
    ['simulation', 'smoke'],
  ])('%s mode refuses a %s model', async (mode, kind) => {
    const r = await loadModel(harness(testMetadata({ kind }), { mode }).opts);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'model-not-permitted' } });
  });

  it('rejects a checksum mismatch before starting the runtime', async () => {
    const h = harness(testMetadata(), { sha: 'b'.repeat(64) });
    const r = await loadModel(h.opts);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'checksum-mismatch' } });
  });

  it('rejects a byte-length mismatch', async () => {
    const r = await loadModel(harness(testMetadata(), { bytes: new ArrayBuffer(9) }).opts);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'checksum-mismatch' } });
  });

  it.each([
    ['missing input name', { inputNames: ['pixels'] }],
    ['missing output name', { outputNames: ['probs'] }],
    ['wrong input size', { inputMetadata: [{ name: 'input', isTensor: true, shape: [1, 3, 128, 128] }] }],
    ['wrong rank', { inputMetadata: [{ name: 'input', isTensor: true, shape: [1, 224, 224] }] }],
  ])('rejects incompatible graph: %s, releasing the session', async (_n, patch) => {
    const h = harness(testMetadata(), { session: patch });
    const r = await loadModel(h.opts);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'incompatible-model' } });
    expect(h.session.release).toHaveBeenCalled();
  });

  it('reports runtime start-up failure as unavailable', async () => {
    const h = harness(testMetadata());
    const r = await loadModel({ ...h.opts, loadRuntime: async () => Promise.reject(new Error('no wasm')) });
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'runtime-unavailable' } });
  });
});

describe('OnnxAdapter.analyze', () => {
  async function ready(h: Harness) {
    const r = await loadModel(h.opts);
    if (!r.ok) throw new Error(r.outcome.detail);
    return r.adapter;
  }

  it('returns a labeled simulated result and disposes every tensor', async () => {
    const h = harness(testMetadata());
    const a = await ready(h);
    const o = await a.analyze(img, crop);
    expect(o).toMatchObject({ status: 'simulated-result', top: { id: 'class-b' } });
    expect(h.tensors.length).toBe(2);
    expect(h.tensors.every((t) => t.disposed)).toBe(true);
    const input = h.tensors[0]!;
    expect(input.dims).toEqual([1, 3, 224, 224]);
    expect((input.data as Float32Array).length).toBe(3 * 224 * 224);
  });

  it.each([
    ['wrong output shape', () => ({ logits: fakeTensor(new Float32Array([1, 2, 3]), [1, 3]) }), 'malformed-output'],
    ['missing output', () => ({ other: fakeTensor(new Float32Array([1, 2]), [1, 2]) }), 'malformed-output'],
    ['non-float output', () => ({ logits: fakeTensor([1, 2], [1, 2]) }), 'malformed-output'],
    ['NaN output', () => ({ logits: fakeTensor(new Float32Array([NaN, 1]), [1, 2]) }), 'non-finite-output'],
  ])('%s → error', async (_n, output, reason) => {
    const h = harness(testMetadata(), { output: output as () => Record<string, TensorLike> });
    const o = await (await ready(h)).analyze(img, crop);
    expect(o).toMatchObject({ status: 'error', reason });
    expect(h.tensors.every((t) => t.disposed)).toBe(true);
  });

  it('turns a runtime exception into an error and still disposes the input tensor', async () => {
    const h = harness(testMetadata(), { session: { run: vi.fn(async () => Promise.reject(new Error('boom'))) } });
    const o = await (await ready(h)).analyze(img, crop);
    expect(o).toMatchObject({ status: 'error', reason: 'inference-failed' });
    expect(h.tensors.length).toBe(1);
    expect(h.tensors[0]!.disposed).toBe(true);
  });

  it('reports a bad crop as a preprocessing error without running the model', async () => {
    const h = harness(testMetadata());
    const o = await (await ready(h)).analyze(img, { x: 40, y: 0, width: 48, height: 48 });
    expect(o).toMatchObject({ status: 'error', reason: 'preprocess-failed' });
    expect(h.session.run).not.toHaveBeenCalled();
  });

  it('never runs two inferences on the session at once', async () => {
    let active = 0;
    let maxActive = 0;
    const h = harness(testMetadata(), {
      session: {
        run: vi.fn(async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
          return { logits: fakeTensor(new Float32Array([0, 3]), [1, 2]) };
        }),
      },
    });
    const a = await ready(h);
    const results = await Promise.all([a.analyze(img, crop), a.analyze(img, crop), a.analyze(img, crop)]);
    expect(maxActive).toBe(1);
    expect(results.every((r) => r.status === 'simulated-result')).toBe(true);
  });

  it('releases the session on dispose and refuses afterwards', async () => {
    const h = harness(testMetadata());
    const a = await ready(h);
    await a.dispose();
    expect(h.session.released).toBe(true);
    expect(await a.analyze(img, crop)).toMatchObject({ status: 'unavailable' });
  });
});
