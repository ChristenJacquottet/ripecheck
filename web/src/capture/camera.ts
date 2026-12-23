/**
 * Owns at most one MediaStream. Every start() stops the previous stream first, and a
 * stream that resolves after it was superseded (or after stop()) is stopped immediately,
 * so repeated start/stop/retry cycles can never accumulate live camera tracks.
 */
import type { Facing } from './machine';

export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
}

export type CameraSupport = 'ok' | 'insecure-context' | 'unsupported';

export function cameraSupport(win: { isSecureContext?: boolean; navigator?: { mediaDevices?: Partial<MediaDevicesLike> } } = window): CameraSupport {
  if (win.isSecureContext === false) return 'insecure-context';
  if (typeof win.navigator?.mediaDevices?.getUserMedia !== 'function') return 'unsupported';
  return 'ok';
}

export function constraintsFor(facing: Facing): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      facingMode: { ideal: facing },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  };
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export class CameraController {
  private stream: MediaStream | null = null;
  private generation = 0;
  private readonly devices: MediaDevicesLike;

  constructor(devices: MediaDevicesLike) {
    this.devices = devices;
  }

  /** Resolves with the new stream, or null if it was superseded before it arrived. */
  async start(facing: Facing): Promise<MediaStream | null> {
    this.stop();
    const generation = ++this.generation;
    const stream = await this.devices.getUserMedia(constraintsFor(facing));
    if (generation !== this.generation) {
      stopStream(stream);
      return null;
    }
    this.stream = stream;
    return stream;
  }

  stop(): void {
    this.generation++;
    stopStream(this.stream);
    this.stream = null;
  }

  get active(): MediaStream | null {
    return this.stream;
  }
}
