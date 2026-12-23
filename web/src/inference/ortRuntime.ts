/**
 * Production ONNX Runtime Web wiring. Loaded lazily (dynamic import) only when a model
 * is actually expected, so the default no-model build never downloads the runtime.
 * The WASM binary is bundled as a same-origin asset — no CDN, compatible with the CSP.
 * Runs inside the inference worker (see workerClient.ts) or, as a fallback, on the main
 * thread, so nothing here may touch `document`.
 */
import type { RuntimeLike, SessionLike, TensorLike } from './adapter';

export async function loadOrtRuntime(baseUrl: string): Promise<RuntimeLike> {
  // The `/wasm` bundle inlines its JS glue; only the .wasm binary is fetched (same origin).
  const [ort, wasmUrl] = await Promise.all([
    import('onnxruntime-web/wasm'),
    import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url').then((m: { default: string }) => m.default),
  ]);
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, baseUrl).href };
  // Single-threaded: no SharedArrayBuffer / cross-origin isolation requirement.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';

  return {
    async createSession(model: Uint8Array): Promise<SessionLike> {
      return ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    },
    createTensor(data: Float32Array, dims: readonly number[]): TensorLike {
      return new ort.Tensor('float32', data, dims);
    },
  };
}
