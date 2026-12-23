/**
 * Page side of the inference worker. `loadModelPreferWorker` loads the model in a Web
 * Worker when one can start, and otherwise falls back to the main-thread adapter (tests,
 * old browsers, a worker that fails to boot). Either way the caller gets the same
 * `LoadResult`, and the same refusal outcomes.
 */
import { loadModel, type Executor, type InferenceAdapter, type LoadOptions, type LoadResult } from './adapter';
import type { CropRect } from '../crop/geometry';
import type { ModelMetadata } from './metadata';
import type { AnalysisOutcome } from './outcome';
import { extractCrop, PreprocessError, type RgbaImage } from './preprocess';
import type { LoadRequest, WorkerRequest, WorkerResponse } from './workerProtocol';

/** The subset of `Worker` used here (injectable for tests). */
export interface WorkerLike {
  postMessage(message: WorkerRequest, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessageerror: ((event: Event) => void) | null;
  terminate(): void;
}

const UNLOADED: AnalysisOutcome = { status: 'unavailable', reason: 'runtime-unavailable', detail: 'The model has been unloaded.' };
const CRASHED: AnalysisOutcome = {
  status: 'error',
  reason: 'inference-failed',
  detail: 'The on-device inference worker stopped unexpectedly. Analyse again to restart it.',
};

/** Loads a replacement after a crash: a fresh worker first, then the main thread. */
type Recover = () => Promise<LoadResult>;

export class WorkerAdapter implements InferenceAdapter {
  readonly metadata: ModelMetadata;
  private worker: WorkerLike | null;
  /** Why the worker is gone; returned to analyses that cannot be recovered. */
  private stopped: AnalysisOutcome = UNLOADED;
  private disposed = false;
  private nextId = 1;
  private readonly pending = new Map<number, (outcome: AnalysisOutcome) => void>();
  private readonly recover: Recover | null;
  /** After a crash: the adapter that took over (a new worker or the main thread). */
  private replacement: Promise<InferenceAdapter | AnalysisOutcome> | null = null;
  private current: InferenceAdapter | null = null;

  constructor(metadata: ModelMetadata, worker: WorkerLike, recover: Recover | null = null) {
    this.metadata = metadata;
    this.worker = worker;
    this.recover = recover;
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type !== 'analyzed') return;
      const resolve = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      resolve?.(msg.outcome);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.stop(CRASHED);
    };
    worker.onmessageerror = () => this.stop(CRASHED);
  }

  /** Where inference runs now: 'worker', or 'main-thread' after a fallback. */
  get executor(): Executor {
    return this.current?.executor ?? 'worker';
  }

  async analyze(image: RgbaImage, crop: CropRect): Promise<AnalysisOutcome> {
    const worker = this.worker;
    if (!worker) return this.analyzeAfterStop(image, crop);
    let pixels: RgbaImage;
    try {
      pixels = extractCrop(image, crop);
    } catch (err) {
      return { status: 'error', reason: 'preprocess-failed', detail: err instanceof PreprocessError ? err.message : 'Preprocessing failed.' };
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      // Transfer, don't copy: the cropped buffer is ours alone.
      try {
        worker.postMessage({ type: 'analyze', id, image: pixels }, [pixels.data.buffer]);
      } catch {
        this.stop(CRASHED);
      }
    });
  }

  /**
   * After a crash, Analyse again loads a replacement once (concurrent calls share it) and
   * hands the work over. If that fails, the reason is returned and the next Analyse tries
   * again. After dispose, or without a way to recover, the stop reason is returned.
   */
  private async analyzeAfterStop(image: RgbaImage, crop: CropRect): Promise<AnalysisOutcome> {
    if (this.disposed || !this.recover) return this.stopped;
    const recover = this.recover;
    this.replacement ??= recover().then(
      async (r): Promise<InferenceAdapter | AnalysisOutcome> => {
        if (!r.ok) return r.outcome;
        // Both objects came through the same metadata schema. Class order, thresholds and
        // input preprocessing matter even when the graph's checksum has not changed.
        if (JSON.stringify(r.adapter.metadata) !== JSON.stringify(this.metadata)) {
          await r.adapter.dispose();
          return { status: 'unavailable', reason: 'incompatible-model', detail: 'The model changed while the page was open. Reload the page.' };
        }
        return r.adapter;
      },
      (): AnalysisOutcome => CRASHED,
    );
    const next = await this.replacement;
    if (this.disposed) return UNLOADED; // dispose() owns the in-flight replacement
    if (!('analyze' in next)) {
      this.replacement = null; // let the next Analyse try again
      return next;
    }
    this.current = next;
    return next.analyze(image, crop);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.stop(UNLOADED);
    this.stopped = UNLOADED;
    const next = await this.replacement?.catch(() => null);
    if (next && 'analyze' in next) await next.dispose();
  }

  private stop(outcome: AnalysisOutcome): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.stopped = outcome;
    for (const resolve of this.pending.values()) resolve(outcome);
    this.pending.clear();
  }
}

/**
 * Asks a started worker to load the model. Resolves `null` when the worker itself failed
 * (it could not boot, or its runtime could not start there) so the caller can fall back.
 */
export function loadInWorker(worker: WorkerLike, req: Omit<LoadRequest, 'type'>, recover: Recover | null = null): Promise<LoadResult | null> {
  return new Promise((resolve) => {
    const failed = (event?: Event) => {
      event?.preventDefault();
      worker.terminate();
      resolve(null);
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type !== 'loaded') return;
      if (msg.ok) {
        resolve({ ok: true, adapter: new WorkerAdapter(msg.metadata, worker, recover) });
      } else if (msg.outcome.reason === 'runtime-unavailable') {
        failed(); // e.g. WebAssembly unavailable in workers here: the main thread may still manage
      } else {
        worker.terminate();
        resolve({ ok: false, outcome: msg.outcome });
      }
    };
    try {
      worker.postMessage({ type: 'load', ...req }, []);
    } catch {
      failed();
    }
  });
}

/**
 * Loads the model off the main thread when possible. Without an expected model there is
 * nothing to run, so no worker is started at all (the default build makes no requests).
 * If the worker crashes later, the next analysis restarts it; if a restarted worker
 * crashes too (`workerRestarts` used up), inference moves to the main thread.
 */
export async function loadModelPreferWorker(opts: LoadOptions, createWorker: (() => WorkerLike) | null, workerRestarts = 1): Promise<LoadResult> {
  if (!opts.modelExpected || !createWorker) return loadModel(opts);
  let worker: WorkerLike;
  try {
    worker = createWorker();
  } catch {
    return loadModel(opts);
  }
  const recover: Recover = () => (workerRestarts > 0 ? loadModelPreferWorker(opts, createWorker, workerRestarts - 1) : loadModel(opts));
  const result = await loadInWorker(worker, { mode: opts.mode, baseUrl: opts.baseUrl, modelExpected: opts.modelExpected }, recover);
  return result ?? loadModel(opts);
}
