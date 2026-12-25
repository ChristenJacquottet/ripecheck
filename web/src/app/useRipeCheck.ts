/**
 * Wires the pure state machine to side effects. Effects here depend only on stable
 * identities (session numbers, image objects), never on derived state objects, to avoid
 * the 2023 prototype's bug where camera/model effects re-triggered on every state change.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { autoFrame } from '../capture/autoFrame';
import { CameraController, cameraSupport, type MediaDevicesLike } from '../capture/camera';
import { captureVideoFrame, decodeImageFile, ImageInputError, readPixels, releaseCanvas, validateImageFile } from '../capture/image';
import {
  canStartCamera,
  canUpload,
  captureReducer,
  classifyCameraError,
  currentImage,
  initialState,
  UNSUPPORTED_DETAIL,
  type CaptureState,
  type CapturedImage,
  type Facing,
} from '../capture/machine';
import { assessQuality, type QualityResult } from '../capture/quality';
import { clampSquareCrop, defaultCrop, type CropRect } from '../crop/geometry';
import type { Executor, LoadResult } from '../inference/adapter';
import { colorStats, type ColorStats } from '../inference/colorStats';
import type { AnalysisOutcome } from '../inference/outcome';
import type { SampleId } from '../samples/procedural';
import { sampleFile } from '../samples/sampleFile';

export type ModelLoader = () => Promise<LoadResult>;

export type CropOrigin = 'auto' | 'centered' | 'manual';

export interface RipeCheckDeps {
  mediaDevices: MediaDevicesLike | null;
  loadModel: ModelLoader;
  /** Overridable for tests. */
  support?: () => ReturnType<typeof cameraSupport>;
  /** Analyse immediately after a capture or upload (read on each use). */
  autoAnalyse?: () => boolean;
  /** Overridable for tests: draws a gallery sample as an image file. */
  sampleFile?: (id: SampleId) => Promise<File>;
}

export type ModelStatus =
  | { state: 'loading' }
  | { state: 'ready'; modelId: string; version: string; kind: string; executor: Executor; input: { width: number; height: number } }
  | { state: 'unavailable'; detail: string };

export function useRipeCheck(deps: RipeCheckDeps) {
  const [state, dispatch] = useReducer(captureReducer, initialState);
  const [modelStatus, setModelStatus] = useState<ModelStatus>({ state: 'loading' });
  const [cropOrigin, setCropOrigin] = useState<CropOrigin>('centered');
  const tokenRef = useRef(0);
  const controllerRef = useRef<CameraController | null>(null);
  const modelRef = useRef<Promise<LoadResult> | null>(null);
  const depsRef = useRef(deps);
  const nextToken = () => ++tokenRef.current;

  const controller = useCallback((): CameraController | null => {
    const devices = depsRef.current.mediaDevices;
    if (!devices) return null;
    controllerRef.current ??= new CameraController(devices);
    return controllerRef.current;
  }, []);

  // Load the model once per mount; release the session on unmount.
  useEffect(() => {
    let cancelled = false;
    const promise = depsRef.current.loadModel();
    modelRef.current = promise;
    promise.then(
      (r) => {
        if (cancelled) return;
        setModelStatus(
          r.ok
            ? {
                state: 'ready',
                modelId: r.adapter.metadata.modelId,
                version: r.adapter.metadata.version,
                kind: r.adapter.metadata.kind,
                executor: r.adapter.executor,
                input: { width: r.adapter.metadata.input.width, height: r.adapter.metadata.input.height },
              }
            : { state: 'unavailable', detail: r.outcome.detail },
        );
      },
      () => !cancelled && setModelStatus({ state: 'unavailable', detail: 'The model could not be loaded.' }),
    );
    return () => {
      cancelled = true;
      void promise.then((r) => (r.ok ? r.adapter.dispose() : undefined)).catch(() => undefined);
    };
  }, []);

  // Stop camera tracks on unmount.
  useEffect(() => () => controllerRef.current?.stop(), []);

  // Safety net: whenever the machine is not in a camera phase, no tracks may be live.
  const cameraPhase = state.phase === 'requesting' || state.phase === 'streaming';
  useEffect(() => {
    if (!cameraPhase) controllerRef.current?.stop();
  }, [cameraPhase]);

  // Free the previous image's pixel buffer when it is replaced or on unmount.
  const image = currentImage(state);
  useEffect(() => () => releaseCanvas(image?.canvas), [image]);

  const startCamera = useCallback(
    async (facing: Facing, current: CaptureState) => {
      if (!canStartCamera(current, facing)) return;
      const session = nextToken();
      dispatch({ type: 'START_CAMERA', session, facing });
      const support = (depsRef.current.support ?? cameraSupport)();
      const ctl = controller();
      if (support !== 'ok' || !ctl) {
        const reason = support === 'insecure-context' ? 'insecure-context' : 'unsupported';
        dispatch({ type: 'CAMERA_UNAVAILABLE', session, reason, detail: UNSUPPORTED_DETAIL[reason] });
        return;
      }
      try {
        const stream = await ctl.start(facing);
        if (stream && tokenRef.current === session) dispatch({ type: 'CAMERA_READY', session });
        else if (stream) ctl.stop();
      } catch (err) {
        if (tokenRef.current !== session) return;
        const c = classifyCameraError(err);
        dispatch(c.kind === 'unavailable' ? { type: 'CAMERA_UNAVAILABLE', session, reason: c.reason, detail: c.detail } : { type: 'CAMERA_FAILED', session, detail: c.detail });
      }
    },
    [controller],
  );

  /** Dispatches ANALYZE and runs inference on the given image/crop (token-guarded). */
  const runAnalysis = useCallback(async (image: CapturedImage, crop: CropRect) => {
    const request = nextToken();
    dispatch({ type: 'ANALYZE', request });
    let outcome: AnalysisOutcome;
    let color: ColorStats | null = null;
    let quality: QualityResult | null = null;
    try {
      const pixels = readPixels(image.canvas);
      color = colorStats(pixels, crop);
      quality = assessQuality(pixels, crop);
      const loaded = await (modelRef.current ?? depsRef.current.loadModel());
      outcome = loaded.ok ? await loaded.adapter.analyze(pixels, crop) : loaded.outcome;
      if (loaded.ok) {
        // A crashed worker may have been replaced, possibly by the main thread: keep the chip honest.
        const executor = loaded.adapter.executor;
        setModelStatus((s) => (s.state === 'ready' && s.executor !== executor ? { ...s, executor } : s));
      }
    } catch (err) {
      outcome = { status: 'error', reason: 'inference-failed', detail: err instanceof Error ? err.message : 'Analysis failed.' };
    }
    if (tokenRef.current === request) dispatch({ type: 'ANALYSIS_DONE', request, outcome, color, quality });
  }, []);

  const capture = useCallback(
    (video: HTMLVideoElement | null, current: CaptureState, cropHint?: CropRect | null, autoDetected = false) => {
      if (current.phase !== 'streaming' || !video) return;
      try {
        const canvas = captureVideoFrame(video);
        controllerRef.current?.stop();
        const size = { width: canvas.width, height: canvas.height };
        const image: CapturedImage = { source: 'camera', canvas, ...size, name: `camera-${new Date().toISOString()}` };
        let crop: CropRect;
        let origin: CropOrigin;
        if (cropHint) {
          crop = clampSquareCrop(cropHint, size);
          origin = autoDetected ? 'auto' : 'centered';
        } else {
          crop = defaultCrop(size);
          origin = 'centered';
          try {
            const framed = autoFrame(readPixels(canvas), { fallback: crop });
            crop = framed.crop;
            origin = framed.detected ? 'auto' : 'centered';
          } catch {
            /* keep default crop fallback */
          }
        }
        setCropOrigin(origin);
        dispatch({ type: 'CAPTURED', session: current.session, image, crop });
        if (depsRef.current.autoAnalyse?.()) void runAnalysis(image, crop);
      } catch (err) {
        // A frame that is not ready yet ends this session with a retryable error (Capture is
        // disabled until the video reports a frame, so this is a rare race).
        if (err instanceof ImageInputError) dispatch({ type: 'CAMERA_FAILED', session: current.session, detail: err.message });
        else throw err;
      }
    },
    [runAnalysis],
  );

  /**
   * The shared path for an uploaded photo and a gallery sample: file checks → decode (EXIF
   * orientation applied) → auto-frame (with centred fallback) → analysis. `file` may be
   * produced lazily (a sample is drawn and encoded first) while "Reading photo…" shows.
   */
  const ingest = useCallback(
    async (source: 'upload' | 'sample', getFile: () => Promise<File | null | undefined>, current: CaptureState, analyseNow: boolean) => {
      if (!canUpload(current)) return;
      controllerRef.current?.stop();
      const request = nextToken();
      dispatch({ type: 'UPLOAD_STARTED', request });
      try {
        const file = await getFile();
        const problem = validateImageFile(file);
        if (problem || !file) {
          dispatch({ type: 'UPLOAD_REJECTED', request, detail: problem ?? 'No file selected.' });
          return;
        }
        const canvas = await decodeImageFile(file);
        const size = { width: canvas.width, height: canvas.height };
        if (tokenRef.current !== request) {
          releaseCanvas(canvas);
          return;
        }
        const image: CapturedImage = { source, canvas, ...size, name: file.name };
        let crop = defaultCrop(size);
        let origin: CropOrigin = 'centered';
        try {
          const framed = autoFrame(readPixels(canvas), { fallback: crop });
          crop = framed.crop;
          origin = framed.detected ? 'auto' : 'centered';
        } catch {
          /* keep centred fallback when pixels cannot be read */
        }
        setCropOrigin(origin);
        dispatch({ type: 'UPLOAD_DECODED', request, image, crop });
        if (analyseNow) void runAnalysis(image, crop);
      } catch (err) {
        dispatch({ type: 'UPLOAD_REJECTED', request, detail: err instanceof ImageInputError ? err.message : 'The image could not be read.' });
      }
    },
    [runAnalysis],
  );

  const upload = useCallback(
    async (file: File | null | undefined, current: CaptureState) => {
      if (!canUpload(current)) return;
      const problem = validateImageFile(file);
      if (problem || !file) {
        controllerRef.current?.stop();
        dispatch({ type: 'UPLOAD_REJECTED', request: null, detail: problem ?? 'No file selected.' });
        return;
      }
      await ingest('upload', async () => file, current, depsRef.current.autoAnalyse?.() ?? false);
    },
    [ingest],
  );

  /** One click: draw the sample, then run it through the upload path and analyse it. */
  const loadSample = useCallback(
    (id: SampleId, current: CaptureState) => ingest('sample', () => (depsRef.current.sampleFile ?? sampleFile)(id), current, true),
    [ingest],
  );

  const setCrop = useCallback((crop: CropRect) => {
    setCropOrigin('manual');
    dispatch({ type: 'CROP_CHANGED', crop });
  }, []);

  const analyze = useCallback(
    async (current: CaptureState) => {
      if (current.phase !== 'captured' && current.phase !== 'result') return;
      await runAnalysis(current.image, current.crop);
    },
    [runAnalysis],
  );

  const reset = useCallback((notice?: string) => {
    nextToken();
    controllerRef.current?.stop();
    setCropOrigin('centered');
    dispatch({ type: 'RESET', notice });
  }, []);

  return {
    state,
    modelStatus,
    cropOrigin,
    stream: () => controllerRef.current?.active ?? null,
    /** The model load result (resolves once); used by live scanning. */
    model: () => modelRef.current,
    actions: {
      startCamera: (facing: Facing) => startCamera(facing, state),
      capture: (video: HTMLVideoElement | null, cropHint?: CropRect | null, autoDetected?: boolean) => capture(video, state, cropHint, autoDetected),
      upload: (file: File | null | undefined) => upload(file, state),
      loadSample: (id: SampleId) => loadSample(id, state),
      setCrop,
      analyze: () => analyze(state),
      reset,
    },
  };
}
