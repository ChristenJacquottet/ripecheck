import { useEffect, useRef, useState } from 'react';
import { Flashlight, FlashlightOff, ImageUp, Settings2, SwitchCamera, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ModelStatus } from '../app/useRipeCheck';
import type { Facing } from '../capture/machine';
import { setTorch, STABLE_FRAMES, torchTrack, useLiveAutoFrame, useLiveScan } from '../capture/live';
import { QUALITY_GUIDANCE } from '../capture/quality';
import { coverReticleToSource, cropToCoverOverlayPercent, type CropRect } from '../crop/geometry';
import type { LoadResult } from '../inference/adapter';
import type { AnalysisOutcome, AppMode } from '../inference/outcome';
import { FULLSCREEN_SCANNER_QUERY, useMediaQuery, useModalLayer } from './modalLayer';

interface Props {
  stream: MediaStream | null;
  facing: Facing;
  mode: AppMode;
  modelStatus: ModelStatus;
  model: () => Promise<LoadResult> | null;
  live: boolean;
  liveIntervalMs: number;
  reticle: number;
  debug: boolean;
  /** Capture by itself once the live reading is steady and the photo quality is fine. */
  autoCapture: boolean;
  /** Shown at the top, e.g. "Other side · view 2 of 2". */
  viewLabel?: string;
  onCapture: (video: HTMLVideoElement | null, crop: CropRect | null, autoDetected?: boolean) => void;
  onSwitch: () => void;
  onCancel: () => void;
  onUpload: () => void;
  onSettings: () => void;
}

const STAGE_DOT: Record<string, string> = {
  firm: 'bg-chart-1',
  breaking: 'bg-chart-2',
  ready: 'bg-chart-3',
  overripe: 'bg-chart-4',
};

/**
 * Full-bleed mobile camera instrument (modal on phones, framed on larger screens).
 * Auto-frames the subject inside the viewfinder with EMA-smoothed source-pixel coordinates
 * while falling back cleanly to the centred reticle on uniform scenes. Overlays are DOM
 * siblings of <video>; only raw video pixels are ever captured.
 */
export function CameraView(p: Props) {
  const layerRef = useRef<HTMLElement>(null);
  const fullscreen = useMediaQuery(FULLSCREEN_SCANNER_QUERY);
  useModalLayer(layerRef, fullscreen);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackedCropRef = useRef<{ crop: CropRect; detected: boolean } | null>(null);
  const [ready, setReady] = useState(false);
  const [torch, setTorchTrack] = useState<MediaStreamTrack | null>(null);
  const [torchOn, setTorchOn] = useState(false);

  const autoFrameState = useLiveAutoFrame({ video: videoRef, enabled: ready, reticle: p.reticle, cropRef: trackedCropRef });
  const liveState = useLiveScan({
    video: videoRef,
    enabled: p.live && ready,
    intervalMs: p.liveIntervalMs,
    reticle: p.reticle,
    model: p.model,
    cropRef: trackedCropRef,
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !p.stream) return;
    video.srcObject = p.stream;
    void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [p.stream]);

  const markReady = () => {
    const video = videoRef.current;
    const ok = !!video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;
    setReady(ok);
    if (ok) setTorchTrack(torchTrack(p.stream));
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video) return;
    navigator.vibrate?.(12);
    const tracked = trackedCropRef.current;
    const crop =
      tracked?.crop ??
      (video.videoWidth && video.clientWidth
        ? coverReticleToSource({ width: video.clientWidth, height: video.clientHeight }, { width: video.videoWidth, height: video.videoHeight }, p.reticle)
        : null);
    p.onCapture(video, crop, tracked?.detected ?? false);
  };

  const toggleTorch = async () => {
    if (torch && (await setTorch(torch, !torchOn))) setTorchOn(!torchOn);
  };

  const reticleSize = `min(${p.reticle * 100}cqw, ${p.reticle * 100}cqh)`;
  const running = liveState.status === 'running' ? liveState : null;
  const locked = Boolean(running?.stable || autoFrameState.detected);

  // Compute dynamic reticle overlay position when foreground auto-framing locks onto a subject.
  const dynamicOverlay =
    autoFrameState.detected && autoFrameState.crop && autoFrameState.frame && autoFrameState.container
      ? cropToCoverOverlayPercent(autoFrameState.crop, autoFrameState.frame, autoFrameState.container, p.facing === 'user')
      : null;

  // Escape cancels the scan, unless a dialog (the settings sheet) is open and handles it.
  const onCancel = p.onCancel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  // Auto-capture: once per camera session, when the reading has been steady for
  // STABLE_FRAMES readings with no quality problem (the live hook only counts those).
  const firedRef = useRef(false);
  const stable = running?.stable ?? false;
  useEffect(() => {
    if (!stable || !p.autoCapture || firedRef.current) return;
    firedRef.current = true;
    capture();
  });

  const brackets = [
    'left-0 top-0 border-l-[4px] border-t-[4px] rounded-tl-[1.5rem]',
    'right-0 top-0 border-r-[4px] border-t-[4px] rounded-tr-[1.5rem]',
    'left-0 bottom-0 border-l-[4px] border-b-[4px] rounded-bl-[1.5rem]',
    'right-0 bottom-0 border-r-[4px] border-b-[4px] rounded-br-[1.5rem]',
  ];

  return (
    <section
      ref={layerRef}
      aria-label="Camera"
      role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen ? true : undefined}
      tabIndex={-1}
      data-step-focus
      className="fixed inset-0 z-40 flex touch-manipulation flex-col bg-chrome text-white outline-none md:relative md:inset-auto md:z-auto md:overflow-hidden md:rounded-3xl md:border md:border-white/10 md:shadow-2xl"
    >
      <div className="relative min-h-0 flex-1 overflow-hidden [container-type:size] md:aspect-[3/4] md:max-h-[68vh] md:flex-none">
        <video
          ref={videoRef}
          className={cn('absolute inset-0 size-full object-cover', p.facing === 'user' && '-scale-x-100')}
          muted
          playsInline
          autoPlay
          onLoadedData={markReady}
          onResize={markReady}
          data-testid="camera-video"
          aria-label="Live camera preview"
        />

        {/* Reticle: dynamically tracks auto-framed foreground or sits centred on uniform scenes. */}
        <div
          className={cn('pointer-events-none absolute inset-0', !dynamicOverlay && 'grid place-items-center')}
          aria-hidden="true"
          data-testid="camera-guide"
          data-locked={locked ? 'true' : 'false'}
        >
          <div
            className={cn(
              'rounded-[1.5rem] shadow-[0_0_0_200vmax_rgb(11_16_11/0.46)] ring-1 transition-[left,top,width,height,border-color] duration-200',
              locked ? 'ring-reticle-lock/60' : 'ring-white/25',
              dynamicOverlay ? 'absolute' : 'relative aspect-square',
            )}
            style={
              dynamicOverlay
                ? { left: `${dynamicOverlay.left}%`, top: `${dynamicOverlay.top}%`, width: `${dynamicOverlay.width}%`, height: `${dynamicOverlay.height}%` }
                : { width: reticleSize }
            }
          >
            {brackets.map((c) => (
              <span key={c} className={cn('absolute size-11 transition-colors duration-200', locked ? 'border-reticle-lock' : 'border-white/90', c)} />
            ))}
          </div>
        </div>

        {p.viewLabel && (
          <p className="absolute inset-x-0 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] mx-auto w-fit rounded-full bg-reticle-lock/95 px-3 py-1 text-xs font-semibold text-chrome" data-testid="view-label">
            {p.viewLabel}
          </p>
        )}

        {/* Top bar */}
        <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-chrome/80 to-transparent px-3 pb-8 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <RoundButton label="Cancel" onClick={p.onCancel}>
            <X />
          </RoundButton>
          <StatusPill ready={ready} mode={p.mode} modelStatus={p.modelStatus} live={p.live} autoLocked={autoFrameState.detected} />
          <div className="flex gap-2">
            {torch && (
              <RoundButton label={torchOn ? 'Turn torch off' : 'Turn torch on'} onClick={() => void toggleTorch()} pressed={torchOn}>
                {torchOn ? <FlashlightOff /> : <Flashlight />}
              </RoundButton>
            )}
            <RoundButton label="Settings" onClick={p.onSettings}>
              <Settings2 />
            </RoundButton>
          </div>
        </div>

        {/* Live status chip above the bottom bar */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 bg-gradient-to-t from-chrome/85 to-transparent px-4 pb-4 pt-16">
          {/* Announce changes of meaning only; the visible chip's percentage updates several times a second. */}
          <p className="sr-only" role="status" aria-live="polite" data-testid="live-announcement">
            {liveSummary(liveState, ready, p.live)}
          </p>
          <LiveChip state={liveState} ready={ready} live={p.live} autoCapture={p.autoCapture} autoLocked={autoFrameState.detected} />
          {p.debug && <DebugLine state={liveState} frame={running?.frame ?? autoFrameState.frame} autoDetected={autoFrameState.detected} />}
        </div>
      </div>

      {/* Bottom controls */}
      <div className="grid grid-cols-3 items-center border-t border-white/10 bg-chrome px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        <RoundButton label="Upload photo" onClick={p.onUpload} className="justify-self-start size-12">
          <ImageUp />
        </RoundButton>
        <button
          type="button"
          onClick={capture}
          disabled={!ready}
          aria-label="Capture photo"
          className={cn(
            'group grid size-[4.75rem] place-items-center justify-self-center rounded-full border-4 outline-none transition focus-visible:ring-4 focus-visible:ring-reticle-lock focus-visible:ring-offset-2 focus-visible:ring-offset-chrome disabled:opacity-40 enabled:active:scale-95',
            locked ? 'border-reticle-lock' : 'border-white/90',
          )}
        >
          <span className="size-[3.6rem] rounded-full bg-white transition group-enabled:group-active:scale-90" aria-hidden="true" />
        </button>
        <RoundButton label={p.facing === 'environment' ? 'Front camera' : 'Rear camera'} onClick={p.onSwitch} className="justify-self-end size-12">
          <SwitchCamera />
        </RoundButton>
      </div>
    </section>
  );
}

function RoundButton({ label, onClick, children, className, pressed }: { label: string; onClick: () => void; children: React.ReactNode; className?: string; pressed?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        'grid size-11 place-items-center rounded-full border border-white/12 bg-white/12 text-white backdrop-blur-md transition outline-none hover:bg-white/22 focus-visible:ring-4 focus-visible:ring-reticle-lock active:scale-95 [&_svg]:size-5',
        pressed && 'border-reticle-lock bg-reticle-lock text-chrome hover:bg-reticle-lock/90',
        className,
      )}
    >
      {children}
    </button>
  );
}

function StatusPill({ ready, mode, modelStatus, live, autoLocked }: { ready: boolean; mode: AppMode; modelStatus: ModelStatus; live: boolean; autoLocked: boolean }) {
  const text = !ready
    ? 'Starting…'
    : modelStatus.state === 'loading'
      ? 'Checking…'
      : modelStatus.state === 'unavailable'
        ? autoLocked
          ? 'No model · framed'
          : 'No model'
        : mode === 'simulation'
          ? 'Simulated'
          : mode === 'evaluation'
            ? 'Unvalidated'
            : live
              ? 'Live scan'
              : 'Camera';
  return (
    <span className="flex min-w-0 items-center gap-1.5 truncate rounded-full border border-white/15 bg-chrome/70 px-3 py-1.5 text-xs font-medium backdrop-blur-md" data-testid="scanner-status">
      <span
        className={cn(
          'size-2 shrink-0 rounded-full',
          !ready ? 'bg-white/40' : modelStatus.state === 'ready' && live ? 'bg-reticle-lock motion-safe:animate-pulse' : autoLocked ? 'bg-reticle-lock' : 'bg-amber-400',
        )}
        aria-hidden="true"
      />
      {text}
    </span>
  );
}

function LiveChip({ state, ready, live, autoCapture, autoLocked }: { state: ReturnType<typeof useLiveScan>; ready: boolean; live: boolean; autoCapture: boolean; autoLocked: boolean }) {
  const base = 'flex max-w-full items-center gap-2 rounded-full px-4 py-2 text-sm font-medium backdrop-blur-md';
  if (!ready) return <p className={cn(base, 'bg-chrome/65 text-white/90')}>Starting camera…</p>;
  if (!live || state.status === 'off') {
    return <p className={cn(base, 'bg-chrome/65 text-white/90')}>{autoLocked ? 'Subject framed — tap to capture' : 'Point at one avocado, then capture'}</p>;
  }
  if (state.status === 'starting') return <p className={cn(base, 'bg-chrome/65 text-white/90')}>Starting live scan…</p>;
  if (state.status === 'no-model') {
    return (
      <p className={cn(base, 'border border-white/15 bg-chrome/75 text-white/90')} data-testid="live-chip" data-status="no-model">
        No validated model — capture still works
      </p>
    );
  }
  const o: AnalysisOutcome = state.outcome;
  if (o.status === 'unavailable' || o.status === 'error') {
    return (
      <p className={cn(base, 'bg-chrome/75')} data-testid="live-chip" data-status={o.status}>
        Can't analyse this frame
      </p>
    );
  }
  const tag = o.resultKind === 'simulated-result' ? 'Simulated' : o.resultKind === 'evaluation-result' ? 'Unvalidated' : 'Estimate';
  const issue = state.quality.issue;
  const progress = Math.min(1, state.streak / STABLE_FRAMES);
  return (
    <div className="flex flex-col items-center gap-1" data-testid="live-chip" data-status={o.status} data-top-class={o.top.id} data-quality={issue ?? 'ok'}>
      {issue && (
        <p className={cn(base, 'bg-chrome/80 text-white')} data-testid="quality-hint">
          {QUALITY_GUIDANCE[issue].short}
        </p>
      )}
      {autoCapture && !issue && state.streak > 0 && (
        <span className="h-1 w-40 overflow-hidden rounded-full bg-white/25" aria-hidden="true">
          <span className="block h-full rounded-full bg-reticle-lock transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
        </span>
      )}
      <p className={cn(base, 'bg-card/95 text-foreground shadow-lg', issue && 'opacity-70')}>
        {o.status === 'uncertain' ? (
          <>Uncertain — hold steady or move closer</>
        ) : (
          <>
            <span className={cn('size-2.5 rounded-full', STAGE_DOT[o.top.id] ?? 'bg-primary')} aria-hidden="true" />
            {o.top.label}
            <span className="tabular-nums text-foreground/60">{Math.round(o.top.probability * 100)}%</span>
          </>
        )}
      </p>
      <span className="rounded-full bg-warning/95 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-warning-foreground">
        {autoCapture && !issue && state.streak > 0 && !state.stable ? 'Hold steady · ' : ''}
        {tag} · not food-safety advice
      </span>
    </div>
  );
}

/** Screen-reader text for the live scan: stable while the meaning is unchanged, so it is announced once. */
function liveSummary(state: ReturnType<typeof useLiveScan>, ready: boolean, live: boolean): string {
  if (!ready) return 'Starting camera.';
  if (!live || state.status === 'off') return 'Camera ready. Fit one avocado inside the square, then capture.';
  if (state.status === 'starting') return 'Starting live scan.';
  if (state.status === 'no-model') return 'No validated model. Capture still works.';
  const o = state.outcome;
  if (o.status === 'unavailable' || o.status === 'error') return "Can't analyse this frame.";
  if (state.quality.issue) return QUALITY_GUIDANCE[state.quality.issue].short;
  const tag = o.resultKind === 'simulated-result' ? 'simulated' : o.resultKind === 'evaluation-result' ? 'unvalidated' : 'estimate';
  if (o.status === 'uncertain') return `Uncertain (${tag}). Hold steady or move closer.`;
  return `${o.top.label} (${tag}).${state.stable ? ' Steady.' : ''}`;
}

function DebugLine({ state, frame, autoDetected }: { state: ReturnType<typeof useLiveScan>; frame: { width: number; height: number } | null; autoDetected: boolean }) {
  const r = state.status === 'running' ? state : null;
  return (
    <p className="rounded-md bg-chrome/80 px-2 py-1 font-mono text-[10px] leading-tight text-white/80" data-testid="debug-line">
      frame {frame ? `${frame.width}×${frame.height}` : '—'} · {autoDetected ? 'auto-frame' : 'reticle'}
      {r && (
        <>
          {' '}· crop {r.crop.width}px @{r.crop.x},{r.crop.y} · {r.latencyMs.toFixed(0)} ms · luma {r.quality.metrics.luma.toFixed(0)} · contrast{' '}
          {r.quality.metrics.contrast.toFixed(1)} · sharp {r.quality.metrics.sharpness.toFixed(1)} · streak {r.streak}
        </>
      )}{' '}
      · {state.status}
    </p>
  );
}
