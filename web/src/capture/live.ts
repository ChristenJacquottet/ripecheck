/**
 * Live scanning: while the camera is open and a model is loaded, analyse the pixels under
 * the reticle a few times per second and show a smoothed result. Frames are copied 1:1
 * (no browser resampling) so the canonical preprocessing still applies. The loop is a
 * self-scheduling timeout that is cancelled on disable/unmount and never overlaps itself.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { coverReticleToSource, type CropRect } from '../crop/geometry';
import type { LoadResult } from '../inference/adapter';
import type { AnalysisOutcome, ClassScore } from '../inference/outcome';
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

export function useLiveScan(opts: {
  video: RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  intervalMs: number;
  reticle: number;
  model: () => Promise<LoadResult> | null;
}): LiveState {
  const { video: videoRef, enabled, intervalMs, reticle, model } = opts;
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
      const crop = coverReticleToSource({ width: video.clientWidth, height: video.clientHeight }, { width: fw, height: fh }, reticle);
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
  }, [enabled, videoRef, intervalMs, reticle]);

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
