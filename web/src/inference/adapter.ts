/**
 * The inference boundary. `loadModel` either returns a ready adapter or an explicit
 * `unavailable` outcome — there is no code path where a missing/invalid model produces a
 * class. The ONNX runtime is injected (`RuntimeLike`) so every refusal path is unit-testable
 * without WebAssembly; production wiring lives in `ortRuntime.ts`.
 */
import type { CropRect } from '../crop/geometry';
import { parseModelMetadata, type ModelMetadata } from './metadata';
import { interpretOutput, PERMITTED_KINDS, type AnalysisOutcome, type AppMode, type UnavailableReason } from './outcome';
import { preprocess, PreprocessError, type RgbaImage } from './preprocess';

export interface TensorLike {
  readonly data: unknown;
  readonly dims: readonly number[];
  dispose(): void;
}

export interface SessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  readonly inputMetadata?: readonly { name: string; isTensor: boolean; shape?: ReadonlyArray<number | string> }[];
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
  release(): Promise<void>;
}

export interface RuntimeLike {
  createSession(model: Uint8Array): Promise<SessionLike>;
  createTensor(data: Float32Array, dims: readonly number[]): TensorLike;
}

/** Where preprocessing and ONNX inference run. */
export type Executor = 'worker' | 'main-thread';

export interface InferenceAdapter {
  readonly metadata: ModelMetadata;
  readonly executor: Executor;
  analyze(image: RgbaImage, crop: CropRect): Promise<AnalysisOutcome>;
  dispose(): Promise<void>;
}

export type Unavailable = Extract<AnalysisOutcome, { status: 'unavailable' }>;
export type LoadResult = { ok: true; adapter: InferenceAdapter } | { ok: false; outcome: Unavailable };

export const MODEL_SLOTS: Record<AppMode, string> = {
  local: 'models/active/',
  simulation: 'models/fixture/',
  evaluation: 'models/candidate/',
};

export interface LoadOptions {
  mode: AppMode;
  /** Absolute base URL the slot is resolved against (the document base in the app). */
  baseUrl: string;
  /** False when the build knows no model is installed for this mode — skips all requests. */
  modelExpected: boolean;
  fetchFn: (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'arrayBuffer'>>;
  /** Receives the same absolute base URL, so runtime assets resolve inside a worker too. */
  loadRuntime: (baseUrl: string) => Promise<RuntimeLike>;
  digest?: (bytes: ArrayBuffer) => Promise<string>;
}

const unavailable = (reason: UnavailableReason, detail: string): LoadResult => ({ ok: false, outcome: { status: 'unavailable', reason, detail } });

export async function loadModel(opts: LoadOptions): Promise<LoadResult> {
  const { mode } = opts;
  if (!opts.modelExpected) {
    return unavailable(
      'no-model',
      'No validated ripeness model is installed in this build, so RipeCheck will not guess. The photo stays on your device.',
    );
  }
  const slot = new URL(MODEL_SLOTS[mode], opts.baseUrl);

  let raw: unknown;
  try {
    const res = await opts.fetchFn(new URL('model.json', slot).href);
    if (!res.ok) return unavailable('model-not-found', `No model metadata was found for this mode (HTTP ${res.status}).`);
    raw = await res.json();
  } catch {
    return unavailable('model-not-found', 'The model metadata could not be loaded.');
  }

  if (raw && typeof raw === 'object' && 'classes' in raw && !Array.isArray((raw as { classes: unknown }).classes)) {
    return unavailable('unknown-class-map', 'The model does not declare its class order, so its output cannot be interpreted.');
  }
  const parsed = parseModelMetadata(raw);
  if (!parsed.ok) {
    const classProblem = parsed.problems.some((p) => p.startsWith('classes'));
    return unavailable(
      classProblem ? 'unknown-class-map' : 'invalid-metadata',
      `The model metadata is invalid: ${parsed.problems.slice(0, 3).join('; ')}`,
    );
  }
  const meta = parsed.metadata;
  if (!PERMITTED_KINDS[mode].includes(meta.kind)) {
    return unavailable(
      'model-not-permitted',
      mode === 'local'
        ? `The installed model (${meta.modelId} ${meta.version}) has not passed the evaluation gate, so it is not used.`
        : `A “${meta.kind}” model cannot be used in ${mode} mode.`,
    );
  }

  let bytes: ArrayBuffer;
  try {
    const res = await opts.fetchFn(new URL(meta.file.path, slot).href);
    if (!res.ok) return unavailable('model-not-found', `The model file is missing (HTTP ${res.status}).`);
    bytes = await res.arrayBuffer();
  } catch {
    return unavailable('model-not-found', 'The model file could not be loaded.');
  }
  const digest = opts.digest ?? sha256Hex;
  if (bytes.byteLength !== meta.file.bytes || (await digest(bytes)) !== meta.file.sha256) {
    return unavailable('checksum-mismatch', 'The model file does not match the checksum in its metadata.');
  }

  let runtime: RuntimeLike;
  let session: SessionLike;
  try {
    runtime = await opts.loadRuntime(opts.baseUrl);
    session = await runtime.createSession(new Uint8Array(bytes));
  } catch (err) {
    return unavailable('runtime-unavailable', `The on-device model runtime could not start: ${errorText(err)}`);
  }

  const compat = checkCompatibility(session, meta);
  if (compat) {
    await session.release().catch(() => undefined);
    return unavailable('incompatible-model', compat);
  }
  return { ok: true, adapter: new OnnxAdapter(meta, runtime, session, mode) };
}

export function checkCompatibility(session: SessionLike, meta: ModelMetadata): string | null {
  if (!session.inputNames.includes(meta.input.name)) return `The model has no input named “${meta.input.name}”.`;
  if (!session.outputNames.includes(meta.output.name)) return `The model has no output named “${meta.output.name}”.`;
  const input = session.inputMetadata?.find((m) => m.name === meta.input.name);
  if (input?.isTensor && input.shape && input.shape.length > 0) {
    const expected = [1, 3, meta.input.height, meta.input.width];
    if (input.shape.length !== 4) return `The model input has rank ${input.shape.length}; expected 4 (NCHW).`;
    for (let i = 1; i < 4; i++) {
      const dim = input.shape[i];
      if (typeof dim === 'number' && dim !== expected[i]) {
        return `The model input shape [${input.shape.join(', ')}] does not match metadata [${expected.join(', ')}].`;
      }
    }
  }
  return null;
}

export class OnnxAdapter implements InferenceAdapter {
  readonly metadata: ModelMetadata;
  readonly executor = 'main-thread';
  private readonly runtime: RuntimeLike;
  private session: SessionLike | null;
  private readonly mode: AppMode;
  /** ONNX sessions must not run concurrently (live scan + capture): analyses are queued. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(metadata: ModelMetadata, runtime: RuntimeLike, session: SessionLike, mode: AppMode) {
    this.metadata = metadata;
    this.runtime = runtime;
    this.session = session;
    this.mode = mode;
  }

  analyze(image: RgbaImage, crop: CropRect): Promise<AnalysisOutcome> {
    const run = this.queue.then(() => this.analyzeNow(image, crop));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async analyzeNow(image: RgbaImage, crop: CropRect): Promise<AnalysisOutcome> {
    const session = this.session;
    if (!session) return { status: 'unavailable', reason: 'runtime-unavailable', detail: 'The model has been unloaded.' };
    const { input, output } = this.metadata;

    let data: Float32Array;
    try {
      data = preprocess(image, crop, input);
    } catch (err) {
      return { status: 'error', reason: 'preprocess-failed', detail: err instanceof PreprocessError ? err.message : 'Preprocessing failed.' };
    }

    const tensor = this.runtime.createTensor(data, [1, 3, input.height, input.width]);
    let results: Record<string, TensorLike> | null = null;
    try {
      results = await session.run({ [input.name]: tensor });
      const out = results[output.name];
      if (!out) return { status: 'error', reason: 'malformed-output', detail: `The model produced no “${output.name}” output.` };
      const n = this.metadata.classes.length;
      const shapeOk = (out.dims.length === 2 && out.dims[0] === 1 && out.dims[1] === n) || (out.dims.length === 1 && out.dims[0] === n);
      if (!shapeOk || !(out.data instanceof Float32Array)) {
        return { status: 'error', reason: 'malformed-output', detail: `Unexpected output shape [${out.dims.join(', ')}]; expected [1, ${n}].` };
      }
      return interpretOutput(this.metadata, out.data, this.mode);
    } catch (err) {
      return { status: 'error', reason: 'inference-failed', detail: `Inference failed: ${errorText(err)}` };
    } finally {
      tensor.dispose();
      if (results) for (const t of Object.values(results)) t.dispose();
    }
  }

  async dispose(): Promise<void> {
    const s = this.session;
    this.session = null;
    await s?.release();
  }
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
