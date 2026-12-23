/**
 * Inference worker entry: preprocessing and ONNX Runtime Web run here, off the main
 * thread, so the camera preview and UI stay responsive during an analysis. Started by
 * `createWorker.ts` through a blob: bootstrap so the page's CSP (connect-src 'self') also
 * applies inside the worker.
 */
import { loadModel } from './adapter';
import { loadOrtRuntime } from './ortRuntime';
import { createInferenceHost, type WorkerRequest, type WorkerResponse } from './workerProtocol';

interface WorkerScope {
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;

const host = createInferenceHost(
  (req) =>
    loadModel({
      mode: req.mode,
      baseUrl: req.baseUrl,
      modelExpected: req.modelExpected,
      fetchFn: (url) => fetch(url, { credentials: 'same-origin' }),
      loadRuntime: loadOrtRuntime,
    }),
  (msg) => scope.postMessage(msg),
);

scope.onmessage = (event) => void host(event.data);
