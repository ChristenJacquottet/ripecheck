/**
 * Live scanning & live auto-framing: while the camera is open, track the foreground
 * subject on a tiny downscaled canvas (even when no model is installed) and, when a model
 * is loaded, analyse the framed pixels a few times per second with EMA-smoothed scores.
 * Frames are copied 1:1 for inference so canonical preprocessing always applies.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { clampSquareCrop, coverReticleToSource, type CropRect, type Size } from '../crop/geometry';
import type { LoadResult } from '../inference/adapter';
import type { AnalysisOutcome, ClassScore } from '../inference/outcome';
import { createAutoFramer } from './autoFrame';
import { assessQuality, type QualityResult } from './quality';

export type LiveState =
  | { status: 'off' }
  | { status: 'starting' }
  | { status: 'no-model'; detail: string }
  | {
      status: 'running';
      outcome: AnalysisOutcome;
      latencyMs: number;
      crop: CropRect;
      frame: { width: number; height: number };
      /** Same confident top class for STABLE_FRAMES consecutive readings. */
      stable: boolean;
      /** Consecutive readings with the same confident top class (0 = none). */
      streak: number;
      quality: QualityResult;
    };

export interface LiveAutoFrameState {
  crop: CropRect | null;
  detected: boolean;
  frame: Size | null;
  container: Size | null;
}

/** Readings in a row that must agree before the result counts as steady. */
export const STABLE_FRAMES = 3;

type Scored = Extract<AnalysisOutcome, { top: ClassScore }>;
const isScored = (o: AnalysisOutcome): o is Scored => o.status !== 'unavailable' && o.status !== 'error';

/**
 * Exponential moving average over class probabilities. Uncertainty is recomputed on the
 * smoothed scores with the model's own threshold; errors/unavailable pass through.
 */
export function smoothOutcome(prev: AnalysisOutcome | null, next: AnalysisOutcome, alpha = 0.5): AnalysisOutcome {
  if (!isScored(next) || !prev || !isScored(prev) || prev.model.modelId !== next.model.modelId) return next;
  const prevById = new Map(prev.scores.map((s) => [s.id, s.probability]));
  const scores = next.scores.map((s) => ({ ...s, probability: alpha * s.probability + (1 - alpha) * (prevById.get(s.id) ?? s.probability) }));
  const top = scores.reduce((a, b) => (b.probability > a.probability ? b : a));
  return { ...next, scores, top, status: top.probability < next.minConfidence ? 'uncertain' : next.resultKind };
}

/**
 * Lightweight live foreground tracker: downscales the video feed to <= 96px on the longest
 * side and computes an EMA-smoothed square crop in native source pixels. Works with zero
 * model/worker dependency so auto-framing runs even when no model is installed.
 */
export function useLiveAutoFrame(opts: {
  video: RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  reticle: number;
  intervalMs?: number;
  cropRef?: RefObject<{ crop: CropRect; detected: boolean } | null>;
}): LiveAutoFrameState {
  const { video: videoRef, enabled, reticle, intervalMs = 240, cropRef } = opts;
  const [state, setState] = useState<LiveAutoFrameState>({ crop: null, detected: false, frame: null, container: null });

  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const framer = createAutoFramer({ alpha: 0.35, grid: 48 });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });

    const schedule = (ms: number) => {
      if (!cancelled) timer = setTimeout(tick, ms);
    };

    const tick = () => {
      if (cancelled) return;
      const fw = video.videoWidth;
      const fh = video.videoHeight;
      if (!ctx || video.readyState < 2 || fw === 0 || fh === 0 || video.clientWidth === 0 || video.clientHeight === 0) {
        return schedule(180);
      }
      const fallback = coverReticleToSource({ width: video.clientWidth, height: video.clientHeight }, { width: fw, height: fh }, reticle);
      const scale = Math.min(1, 96 / Math.max(fw, fh));
      const sw = Math.max(8, Math.round(fw * scale));
      const sh = Math.max(8, Math.round(fh * scale));
      if (canvas.width !== sw || canvas.height !== sh) {
        canvas.width = sw;
        canvas.height = sh;
      }
      ctx.drawImage(video, 0, 0, sw, sh);
      const small = ctx.getImageData(0, 0, sw, sh);
      const smallFallback = clampSquareCrop(
        {
          x: fallback.x * (sw / fw),
          y: fallback.y * (sh / fh),
          width: fallback.width * (sw / fw),
          height: fallback.height * (sh / fh),
        },
        { width: sw, height: sh },
      );
      const res = framer.update(small, smallFallback);
      let crop = fallback;
      if (res.detected) {
        // Keep the live reticle inside the visible object-cover viewport so corner brackets
        // never clip off the edges of a tall phone screen.
        const coverScale = Math.max(video.clientWidth / fw, video.clientHeight / fh);
        const visW = video.clientWidth / coverScale;
        const visH = video.clientHeight / coverScale;
        const margin = Math.min(visW, visH) * 0.06;
        const maxVisSide = Math.max(32, Math.min(visW, visH) - margin * 2);
        const rawSide = (res.crop.width * fw) / sw;
        const side = Math.min(rawSide, maxVisSide);
        const rawCx = ((res.crop.x + res.crop.width / 2) * fw) / sw;
        const rawCy = ((res.crop.y + res.crop.height / 2) * fh) / sh;
        const minX = (fw - visW) / 2 + margin;
        const maxX = (fw + visW) / 2 - margin - side;
        const minY = (fh - visH) / 2 + margin;
        const maxY = (fh + visH) / 2 - margin - side;
        const x = Math.min(Math.max(rawCx - side / 2, minX), Math.max(minX, maxX));
        const y = Math.min(Math.max(rawCy - side / 2, minY), Math.max(minY, maxY));
        crop = clampSquareCrop({ x, y, width: side, height: side }, { width: fw, height: fh });
      }
      if (cropRef) cropRef.current = { crop, detected: res.detected };
      setState({
        crop,
        detected: res.detected,
        frame: { width: fw, height: fh },
        container: { width: video.clientWidth, height: video.clientHeight },
      });
      schedule(intervalMs);
    };

    schedule(80);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (cropRef) cropRef.current = null;
      canvas.width = 0;
      canvas.height = 0;
      setState({ crop: null, detected: false, frame: null, container: null });
    };
  }, [enabled, videoRef, reticle, intervalMs, cropRef]);

  return enabled ? state : { crop: null, detected: false, frame: null, container: null };
}

export function useLiveScan(opts: {
  video: RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  intervalMs: number;
  reticle: number;
  model: () => Promise<LoadResult> | null;
  cropRef?: RefObject<{ crop: CropRect; detected: boolean } | null>;
}): LiveState {
  const { video: videoRef, enabled, intervalMs, reticle, model, cropRef } = opts;
  const [state, setState] = useState<LiveState>({ status: 'starting' });
  const modelRef = useRef(model);

  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: AnalysisOutcome | null = null;
    let lastTop: string | null = null;
    let streak = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });

    const schedule = (ms: number) => {
      if (!cancelled) timer = setTimeout(tick, ms);
    };

    const tick = async () => {
      const loaded = await modelRef.current();
      if (cancelled) return;
      if (!loaded || !loaded.ok) {
        setState({ status: 'no-model', detail: loaded ? loaded.outcome.detail : 'Model not loaded.' });
        return; // nothing to run; capture still works
      }
      const fw = video.videoWidth;
      const fh = video.videoHeight;
      if (!ctx || video.readyState < 2 || fw === 0 || fh === 0 || video.clientWidth === 0) return schedule(150);
      const tracked = cropRef?.current;
      const crop = tracked
        ? clampSquareCrop(tracked.crop, { width: fw, height: fh })
        : coverReticleToSource({ width: video.clientWidth, height: video.clientHeight }, { width: fw, height: fh }, reticle);
      canvas.width = crop.width;
      canvas.height = crop.height;
      ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
      const pixels = ctx.getImageData(0, 0, crop.width, crop.height);
      const quality = assessQuality(pixels, { x: 0, y: 0, width: crop.width, height: crop.height });
      const t0 = performance.now();
      const outcome = await loaded.adapter.analyze(pixels, { x: 0, y: 0, width: crop.width, height: crop.height });
      const latencyMs = performance.now() - t0;
      if (cancelled) return;
      last = smoothOutcome(last, outcome);
      const topId = isScored(last) && last.status !== 'uncertain' && !quality.issue ? last.top.id : null;
      streak = topId ? (topId === lastTop ? streak + 1 : 1) : 0;
      lastTop = topId;
      setState({ status: 'running', outcome: last, latencyMs, crop, frame: { width: fw, height: fh }, stable: streak >= STABLE_FRAMES, streak, quality });
      schedule(Math.max(0, intervalMs - latencyMs));
    };

    schedule(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      canvas.width = 0;
      canvas.height = 0;
      setState({ status: 'starting' });
    };
  }, [enabled, videoRef, intervalMs, reticle, cropRef]);

  return enabled ? state : { status: 'off' };
}

/** Torch (flashlight) support on the active rear camera, where the browser exposes it. */
export function torchTrack(stream: MediaStream | null): MediaStreamTrack | null {
  const track = stream?.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== 'function') return null;
  const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
  return caps.torch ? track : null;
}

export async function setTorch(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}
