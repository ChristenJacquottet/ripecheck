import { describe, expect, it, vi } from 'vitest';
import { testMetadata } from '../../test/helpers';
import { loadModel, type LoadOptions, type LoadResult, type RuntimeLike, type SessionLike, type TensorLike } from './adapter';
import type { ModelMetadata } from './metadata';
import { goldenPattern, type RgbaImage } from './preprocess';
import { loadModelPreferWorker, type WorkerLike } from './workerClient';
import { createInferenceHost, type LoadRequest, type WorkerRequest, type WorkerResponse } from './workerProtocol';

/** A fake ONNX runtime whose "model" is the per-channel mean of its input (like the fixture). */
function runtime(inputs: Float32Array[]): RuntimeLike {
  const tensor = (data: unknown, dims: readonly number[]): TensorLike => ({ data, dims, dispose: () => undefined });
  const session: SessionLike = {
    inputNames: ['input'],
    outputNames: ['logits'],
    run: async (feeds) => {
      const x = feeds.input!.data as Float32Array;
      inputs.push(x.slice());
      const plane = x.length / 3;
      const mean = (c: number) => x.subarray(c * plane, (c + 1) * plane).reduce((a, b) => a + b, 0) / plane;
      return { logits: tensor(new Float32Array([4 * mean(0) - 4 * mean(1), 4 * mean(1) - 4 * mean(0)]), [1, 2]) };
    },
    release: async () => undefined,
  };
  return { createSession: async () => session, createTensor: (data, dims) => tensor(data, dims) };
}

function options(meta: ModelMetadata, inputs: Float32Array[], patch: Partial<LoadOptions> = {}): LoadOptions {
  return {
    mode: 'simulation',
    baseUrl: 'https://app.test/ripecheck/',
    modelExpected: true,
    fetchFn: async () => ({ ok: true, status: 200, json: async () => meta, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer }),
    loadRuntime: async () => runtime(inputs),
    digest: async () => 'a'.repeat(64),
    ...patch,
  };
}

/** Runs the real worker host in-process, with structured cloning and transfer like postMessage. */
function inProcessWorker(load: (req: LoadRequest) => Promise<LoadResult>) {
  const transfers: Transferable[][] = [];
  const worker = {
    onmessage: null as WorkerLike['onmessage'],
    onerror: null as WorkerLike['onerror'],
    onmessageerror: null as WorkerLike['onmessageerror'],
    terminated: false,
    transfers,
    postMessage(message: WorkerRequest, transfer: Transferable[]) {
      transfers.push(transfer);
      const cloned = structuredClone(message, { transfer });
      queueMicrotask(() => void host(cloned));
    },
    terminate() {
      worker.terminated = true;
    },
    crash() {
      worker.onerror?.(new Event('error'));
    },
  };
  const host = createInferenceHost(load, (msg: WorkerResponse) => {
    if (!worker.terminated) queueMicrotask(() => worker.onmessage?.({ data: structuredClone(msg) } as MessageEvent<WorkerResponse>));
  });
  return worker;
}

const image: RgbaImage = goldenPattern(64, 48);
const crop = { x: 8, y: 0, width: 48, height: 48 };

describe('inference worker', () => {
  it('gives the same tensor and outcome as the main-thread adapter, and reports where it runs', async () => {
    const mainInputs: Float32Array[] = [];
    const main = await loadModel(options(testMetadata(), mainInputs));
    if (!main.ok) throw new Error('main-thread load failed');
    const expected = await main.adapter.analyze(image, crop);

    const workerInputs: Float32Array[] = [];
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), workerInputs)));
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    if (!loaded.ok) throw new Error('worker load failed');
    expect(loaded.adapter.executor).toBe('worker');
    expect(main.adapter.executor).toBe('main-thread');
    expect(loaded.adapter.metadata).toEqual(testMetadata());

    const outcome = await loaded.adapter.analyze(image, crop);
    expect(outcome).toEqual(expected);
    expect(outcome).toMatchObject({ status: 'simulated-result' });
    expect(Buffer.from(workerInputs[0]!.buffer).equals(Buffer.from(mainInputs[0]!.buffer))).toBe(true);
  });

  it('transfers only a copy of the crop; the caller keeps its pixels', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [])));
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    if (!loaded.ok) throw new Error('worker load failed');
    const before = image.data.slice();
    await loaded.adapter.analyze(image, crop);
    const sent = fake.transfers.at(-1)![0] as ArrayBuffer;
    expect(sent.byteLength).toBe(0); // detached by the transfer
    expect(image.data).toEqual(before);
    expect(image.data.byteLength).toBe(64 * 48 * 4);
  });

  it('answers concurrent analyses in order with their own results', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [])));
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    if (!loaded.ok) throw new Error('worker load failed');
    const red: RgbaImage = { width: 40, height: 40, data: new Uint8ClampedArray(40 * 40 * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)) };
    const green: RgbaImage = { width: 40, height: 40, data: new Uint8ClampedArray(40 * 40 * 4).map((_, i) => (i % 4 === 1 || i % 4 === 3 ? 255 : 0)) };
    const full = { x: 0, y: 0, width: 40, height: 40 };
    const [a, b] = await Promise.all([loaded.adapter.analyze(red, full), loaded.adapter.analyze(green, full)]);
    expect(a).toMatchObject({ top: { id: 'class-a' } });
    expect(b).toMatchObject({ top: { id: 'class-b' } });
  });

  it('refuses a crop outside the image without contacting the worker', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [])));
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    if (!loaded.ok) throw new Error('worker load failed');
    const sent = fake.transfers.length;
    expect(await loaded.adapter.analyze(image, { x: 40, y: 0, width: 48, height: 48 })).toMatchObject({ status: 'error', reason: 'preprocess-failed' });
    expect(fake.transfers.length).toBe(sent);
  });

  it('passes refusals through unchanged and stops the worker', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [], { digest: async () => 'b'.repeat(64) })));
    const fallback = vi.fn();
    const r = await loadModelPreferWorker(options(testMetadata(), [], { fetchFn: fallback }), () => fake);
    expect(r).toMatchObject({ ok: false, outcome: { status: 'unavailable', reason: 'checksum-mismatch' } });
    expect(fake.terminated).toBe(true);
    expect(fallback).not.toHaveBeenCalled();
  });

  /** A worker factory that records every worker it starts. */
  function workers(meta: () => ModelMetadata = testMetadata) {
    const started: ReturnType<typeof inProcessWorker>[] = [];
    const create = () => {
      const w = inProcessWorker(() => loadModel(options(meta(), [])));
      started.push(w);
      return w;
    };
    return { started, create };
  }

  it('a crash fails pending analyses with an error, never a class; Analyse again restarts the worker', async () => {
    const { started, create } = workers();
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    const expected = await loaded.adapter.analyze(image, crop);
    started[0]!.postMessage = () => undefined; // the worker never answers…
    const pending = loaded.adapter.analyze(image, crop);
    started[0]!.crash(); // …and then dies
    expect(await pending).toMatchObject({ status: 'error', reason: 'inference-failed', detail: expect.stringContaining('Analyse again') });
    expect(started[0]!.terminated).toBe(true);

    const [again, alsoAgain] = await Promise.all([loaded.adapter.analyze(image, crop), loaded.adapter.analyze(image, crop)]);
    expect(again).toEqual(expected);
    expect(alsoAgain).toEqual(expected);
    expect(started).toHaveLength(2); // one replacement, shared by concurrent calls
    expect(loaded.adapter.executor).toBe('worker');
  });

  it('a restarted worker that crashes too hands inference to the main thread', async () => {
    const { started, create } = workers();
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    const expected = await loaded.adapter.analyze(image, crop);
    started[0]!.crash();
    expect(await loaded.adapter.analyze(image, crop)).toEqual(expected);
    started[1]!.crash();
    expect(await loaded.adapter.analyze(image, crop)).toEqual(expected);
    expect(started).toHaveLength(2);
    expect(loaded.adapter.executor).toBe('main-thread');
  });

  it('refuses a replacement that is a different model', async () => {
    let calls = 0;
    const { started, create } = workers(() => {
      const meta = testMetadata();
      if (++calls === 2) meta.classes.reverse(); // same graph, different interpretation of its scores
      return meta;
    });
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    started[0]!.crash();
    expect(await loaded.adapter.analyze(image, crop)).toMatchObject({ status: 'unavailable', reason: 'incompatible-model' });
    expect(started[1]!.terminated).toBe(true);
    expect(await loaded.adapter.analyze(image, crop)).toMatchObject({ status: 'simulated-result' });
  });

  it('recovers after posting an analysis throws synchronously', async () => {
    const { started, create } = workers();
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    started[0]!.postMessage = () => { throw new Error('worker stopped'); };
    expect(await loaded.adapter.analyze(image, crop)).toMatchObject({ status: 'error', reason: 'inference-failed' });
    expect(await loaded.adapter.analyze(image, crop)).toMatchObject({ status: 'simulated-result' });
  });

  it('disposes a replacement that finishes loading after the app unloads', async () => {
    const { started, create } = workers();
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    started[0]!.crash();
    const pending = loaded.adapter.analyze(image, crop);
    await loaded.adapter.dispose();
    expect(started[1]!.terminated).toBe(true);
    expect(await pending).toMatchObject({ status: 'unavailable', reason: 'runtime-unavailable' });
  });

  it('after dispose, a crashed worker is not restarted', async () => {
    const { started, create } = workers();
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), create);
    if (!loaded.ok) throw new Error('worker load failed');
    started[0]!.crash();
    await loaded.adapter.dispose();
    expect(await loaded.adapter.analyze(image, crop)).toMatchObject({ status: 'unavailable', reason: 'runtime-unavailable' });
    expect(started).toHaveLength(1);
  });

  it('dispose terminates the worker and settles anything pending as unavailable', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [])));
    const loaded = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    if (!loaded.ok) throw new Error('worker load failed');
    fake.postMessage = () => undefined;
    const pending = loaded.adapter.analyze(image, crop);
    await loaded.adapter.dispose();
    expect(await pending).toMatchObject({ status: 'unavailable', reason: 'runtime-unavailable' });
    expect(fake.terminated).toBe(true);
  });
});

describe('main-thread fallback', () => {
  it('starts no worker when no model is expected', async () => {
    const create = vi.fn();
    const r = await loadModelPreferWorker({ ...options(testMetadata(), []), modelExpected: false }, create);
    expect(r).toMatchObject({ ok: false, outcome: { reason: 'no-model' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('uses the main thread when workers are unavailable or cannot be constructed', async () => {
    const none = await loadModelPreferWorker(options(testMetadata(), []), null);
    expect(none.ok && none.adapter.executor).toBe('main-thread');
    const throws = await loadModelPreferWorker(options(testMetadata(), []), () => {
      throw new Error('SecurityError');
    });
    expect(throws.ok && throws.adapter.executor).toBe('main-thread');
  });

  it('uses the main thread when the worker fails to boot', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [])));
    fake.postMessage = () => queueMicrotask(() => fake.crash());
    const r = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    expect(r.ok && r.adapter.executor).toBe('main-thread');
    expect(fake.terminated).toBe(true);
  });

  it('retries on the main thread when the runtime cannot start inside the worker', async () => {
    const fake = inProcessWorker(() => loadModel(options(testMetadata(), [], { loadRuntime: async () => Promise.reject(new Error('no wasm in workers')) })));
    const r = await loadModelPreferWorker(options(testMetadata(), []), () => fake);
    expect(r.ok && r.adapter.executor).toBe('main-thread');
    expect(fake.terminated).toBe(true);
  });
});
