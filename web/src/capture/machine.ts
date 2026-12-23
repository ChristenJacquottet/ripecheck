/**
 * Capture/analyze state machine. Pure reducer — all side effects (media streams,
 * decoding, inference) live outside and report back with events that carry the
 * session/request token they were started with. Tokens are allocated by the caller from a
 * monotonic counter; events with a stale token are ignored, so a slow getUserMedia, decode
 * or analysis that resolves after "Try again" can never resurrect an old session or
 * overwrite a newer result.
 */
import type { CropRect } from '../crop/geometry';
import type { ColorStats } from '../inference/colorStats';
import type { QualityResult } from './quality';
import type { AnalysisOutcome } from '../inference/outcome';

export type Facing = 'environment' | 'user';
export type CameraUnavailableReason = 'permission-denied' | 'no-camera' | 'unsupported' | 'insecure-context' | 'in-use';

export interface CapturedImage {
  /** 'sample': a procedurally drawn gallery illustration, decoded like an upload. */
  source: 'camera' | 'upload' | 'sample';
  /** Raw pixels only — never contains UI overlays. */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  name: string;
}

export type CaptureState =
  | { phase: 'idle'; notice: string | null }
  | { phase: 'requesting'; session: number; facing: Facing }
  | { phase: 'streaming'; session: number; facing: Facing }
  | { phase: 'decoding'; request: number }
  | { phase: 'captured'; image: CapturedImage; crop: CropRect }
  | { phase: 'analyzing'; image: CapturedImage; crop: CropRect; request: number }
  | { phase: 'result'; image: CapturedImage; crop: CropRect; outcome: AnalysisOutcome; color: ColorStats | null; quality: QualityResult | null }
  | { phase: 'unavailable'; reason: CameraUnavailableReason; detail: string }
  | { phase: 'error'; detail: string };

export type CaptureEvent =
  | { type: 'START_CAMERA'; session: number; facing: Facing }
  | { type: 'CAMERA_READY'; session: number }
  | { type: 'CAMERA_UNAVAILABLE'; session: number | null; reason: CameraUnavailableReason; detail: string }
  | { type: 'CAMERA_FAILED'; session: number; detail: string }
  | { type: 'CAPTURED'; session: number; image: CapturedImage; crop: CropRect }
  | { type: 'UPLOAD_STARTED'; request: number }
  | { type: 'UPLOAD_DECODED'; request: number; image: CapturedImage; crop: CropRect }
  | { type: 'UPLOAD_REJECTED'; request: number | null; detail: string }
  | { type: 'CROP_CHANGED'; crop: CropRect }
  | { type: 'ANALYZE'; request: number }
  | { type: 'ANALYSIS_DONE'; request: number; outcome: AnalysisOutcome; color: ColorStats | null; quality: QualityResult | null }
  | { type: 'RESET'; notice?: string };

export const initialState: CaptureState = { phase: 'idle', notice: null };

const isBusy = (s: CaptureState) => s.phase === 'analyzing' || s.phase === 'decoding';
const isCameraLive = (s: CaptureState) => s.phase === 'requesting' || s.phase === 'streaming';

/** A new camera session may start unless one with the same facing is already live or work is in flight. */
export function canStartCamera(s: CaptureState, facing: Facing): boolean {
  if (isBusy(s)) return false;
  if (isCameraLive(s) && (s as { facing: Facing }).facing === facing) return false;
  return true;
}

export function canUpload(s: CaptureState): boolean {
  return s.phase !== 'analyzing';
}

export function captureReducer(s: CaptureState, e: CaptureEvent): CaptureState {
  switch (e.type) {
    case 'START_CAMERA':
      if (!canStartCamera(s, e.facing)) return s;
      return { phase: 'requesting', session: e.session, facing: e.facing };
    case 'CAMERA_READY':
      if (s.phase !== 'requesting' || s.session !== e.session) return s;
      return { phase: 'streaming', session: s.session, facing: s.facing };
    case 'CAMERA_UNAVAILABLE':
      if (e.session === null ? isBusy(s) : !(isCameraLive(s) && (s as { session: number }).session === e.session)) return s;
      return { phase: 'unavailable', reason: e.reason, detail: e.detail };
    case 'CAMERA_FAILED':
      if (!(isCameraLive(s) && (s as { session: number }).session === e.session)) return s;
      return { phase: 'error', detail: e.detail };
    case 'CAPTURED':
      if (s.phase !== 'streaming' || s.session !== e.session) return s;
      return { phase: 'captured', image: e.image, crop: e.crop };
    case 'UPLOAD_STARTED':
      if (!canUpload(s)) return s;
      return { phase: 'decoding', request: e.request };
    case 'UPLOAD_DECODED':
      if (s.phase !== 'decoding' || s.request !== e.request) return s;
      return { phase: 'captured', image: e.image, crop: e.crop };
    case 'UPLOAD_REJECTED':
      if (e.request === null ? s.phase === 'analyzing' : s.phase !== 'decoding' || s.request !== e.request) return s;
      return { phase: 'error', detail: e.detail };
    case 'CROP_CHANGED':
      if (s.phase === 'captured') return { ...s, crop: e.crop };
      // Editing the crop invalidates a shown result: it described a different region.
      if (s.phase === 'result') return { phase: 'captured', image: s.image, crop: e.crop };
      return s;
    case 'ANALYZE':
      if (s.phase !== 'captured' && s.phase !== 'result') return s;
      return { phase: 'analyzing', image: s.image, crop: s.crop, request: e.request };
    case 'ANALYSIS_DONE':
      if (s.phase !== 'analyzing' || s.request !== e.request) return s;
      return { phase: 'result', image: s.image, crop: s.crop, outcome: e.outcome, color: e.color, quality: e.quality };
    case 'RESET':
      return { phase: 'idle', notice: e.notice ?? null };
  }
}

/** The image currently held by the machine, if any. */
export function currentImage(s: CaptureState): CapturedImage | null {
  return s.phase === 'captured' || s.phase === 'analyzing' || s.phase === 'result' ? s.image : null;
}

type CameraErrorClass =
  | { kind: 'unavailable'; reason: CameraUnavailableReason; detail: string }
  | { kind: 'error'; detail: string };

/** Maps a getUserMedia rejection to a user-facing state. */
export function classifyCameraError(err: unknown): CameraErrorClass {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return {
        kind: 'unavailable',
        reason: 'permission-denied',
        detail: 'Camera permission was denied. You can upload a photo instead, or allow camera access in your browser settings and try again.',
      };
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'DevicesNotFoundError':
      return { kind: 'unavailable', reason: 'no-camera', detail: 'No usable camera was found on this device. You can upload a photo instead.' };
    case 'NotSupportedError':
      return { kind: 'unavailable', reason: 'unsupported', detail: UNSUPPORTED_DETAIL.unsupported };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        kind: 'unavailable',
        reason: 'in-use',
        detail: 'The camera could not be started — it may be in use by another app. Close it and try again, or upload a photo.',
      };
    default:
      return { kind: 'error', detail: 'The camera could not be started. Please try again or upload a photo.' };
  }
}

export const UNSUPPORTED_DETAIL: Record<'unsupported' | 'insecure-context', string> = {
  unsupported: 'This browser does not support camera capture. You can upload a photo instead.',
  'insecure-context': 'The camera is only available on a secure (https) page. You can upload a photo instead.',
};
