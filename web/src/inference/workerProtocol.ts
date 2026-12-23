/**
 * Messages between the page and the inference worker, and the worker-side host. The host
 * wraps the same `loadModel` / `OnnxAdapter` the main thread uses, so every refusal path
 * (no model, checksum, class map, malformed output…) behaves identically in both places.
 * Kept free of worker globals so it can be unit-tested in-process.
 */
import type { InferenceAdapter, LoadResult, Unavailable } from './adapter';
import type { ModelMetadata } from './metadata';
import type { AnalysisOutcome, AppMode } from './outcome';
import type { RgbaImage } from './preprocess';

export interface LoadRequest {
  type: 'load';
  mode: AppMode;
  /** Absolute document base URL (a blob: worker has no usable base of its own). */
  baseUrl: string;
  modelExpected: boolean;
}

/** Pixels are already cropped on the page (`extractCrop`): the model sees the whole image. */
export interface AnalyzeRequest {
  type: 'analyze';
  id: number;
  image: RgbaImage;
}

export type WorkerRequest = LoadRequest | AnalyzeRequest | { type: 'dispose' };

export type WorkerResponse =
  | { type: 'loaded'; ok: true; metadata: ModelMetadata }
  | { type: 'loaded'; ok: false; outcome: Unavailable }
  | { type: 'analyzed'; id: number; outcome: AnalysisOutcome };

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createInferenceHost(load: (req: LoadRequest) => Promise<LoadResult>, post: (msg: WorkerResponse) => void): (req: WorkerRequest) => Promise<void> {
  let adapter: Promise<InferenceAdapter | null> = Promise.resolve(null);

  return async (req) => {
    if (req.type === 'load') {
      const loading = load(req).catch(
        (err): LoadResult => ({
          ok: false,
          outcome: { status: 'unavailable', reason: 'runtime-unavailable', detail: `The on-device model runtime could not start: ${errorText(err)}` },
        }),
      );
      adapter = loading.then((r) => (r.ok ? r.adapter : null));
      const r = await loading;
      post(r.ok ? { type: 'loaded', ok: true, metadata: r.adapter.metadata } : { type: 'loaded', ok: false, outcome: r.outcome });
      return;
    }
    if (req.type === 'analyze') {
      const a = await adapter;
      const { width, height } = req.image;
      let outcome: AnalysisOutcome;
      if (!a) {
        outcome = { status: 'unavailable', reason: 'runtime-unavailable', detail: 'No model is loaded in the inference worker.' };
      } else {
        try {
          outcome = await a.analyze(req.image, { x: 0, y: 0, width, height });
        } catch (err) {
          outcome = { status: 'error', reason: 'inference-failed', detail: `Inference failed: ${errorText(err)}` };
        }
      }
      post({ type: 'analyzed', id: req.id, outcome });
      return;
    }
    const a = await adapter;
    adapter = Promise.resolve(null);
    await a?.dispose().catch(() => undefined);
  };
}
