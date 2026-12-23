/**
 * Starts the inference worker (browser only).
 *
 * The bundled worker is not loaded from its own URL directly. Instead a two-line blob:
 * module imports it. A worker whose script comes from a blob: URL inherits the page's
 * Content-Security-Policy, so `connect-src 'self'` also binds the code that handles the
 * pixels. A worker loaded straight from an https: URL takes its policy only from that
 * script's response headers, and a static host such as GitHub Pages sends none (a
 * <meta> policy never reaches a worker).
 */
import workerUrl from './inference.worker.ts?worker&url';
import type { WorkerLike } from './workerClient';

export function createInferenceWorker(): WorkerLike {
  const src = new URL(workerUrl, document.baseURI).href;
  const boot = URL.createObjectURL(new Blob([`import ${JSON.stringify(src)};\n`], { type: 'text/javascript' }));
  const revoke = () => URL.revokeObjectURL(boot);
  let worker: Worker;
  try {
    worker = new Worker(boot, { type: 'module', name: 'ripecheck-inference' });
  } catch (err) {
    revoke(); // e.g. a SecurityError: the caller falls back to the main thread
    throw err;
  }
  // The blob URL is captured when the worker is constructed; free it once it has booted.
  worker.addEventListener('message', revoke, { once: true });
  worker.addEventListener('error', revoke, { once: true });
  return worker as unknown as WorkerLike;
}
