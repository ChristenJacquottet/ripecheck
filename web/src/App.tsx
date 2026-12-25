import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CameraOff,
  ChevronDown,
  Crop,
  ImageUp,
  Info,
  Loader2,
  RotateCcw,
  ScanLine,
  ScanSearch,
  Settings2,
  ShieldCheck,
  SwitchCamera,
  TriangleAlert,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AvocadoMark, ModeBanner, ModelBadge } from '@/components/brand';
import { cn } from '@/lib/utils';
import { downloadBlob, loadLog, saveLog, toJsonl, type FieldLogRecord } from './app/fieldLog';
import { useSettings } from './app/settings';
import { useRipeCheck, type ModelStatus, type RipeCheckDeps } from './app/useRipeCheck';
import { ACCEPTED_TYPES } from './capture/image';
import type { Facing } from './capture/machine';
import type { AnalysisOutcome, AppMode } from './inference/outcome';
import { combineViews } from './inference/plain';
import { isSampleId, type SampleId } from './samples/procedural';
import { CameraView } from './ui/CameraView';
import { CropEditor } from './ui/CropEditor';
import {
  DESKTOP_HANDOFF_QUERY,
  DesktopHandoff,
  readDesktopBypass,
  shouldBypassDesktopGate,
  writeDesktopBypass,
} from './ui/DesktopHandoff';
import { FieldLogBar } from './ui/FieldLogBar';
import { FULLSCREEN_SCANNER_QUERY, useMediaQuery, useStepFocus } from './ui/modalLayer';
import { AnalyzingPanel, ResultPanel } from './ui/ResultPanel';
import { ResultPreview } from './ui/ResultPreview';
import { SampleWalkthrough } from './ui/SampleGallery';
import { SettingsSheet } from './ui/SettingsSheet';
import { ShopperResult } from './ui/ShopperResult';

type Props = Omit<RipeCheckDeps, 'autoAnalyse'> & {
  mode: AppMode;
  /** Open straight into a gallery sample (`?sample=<id>` deep link). */
  initialSample?: SampleId | null;
};

export function App({ mode, initialSample = null, ...deps }: Props) {
  const fullscreen = useMediaQuery(FULLSCREEN_SCANNER_QUERY);
  const desktopPointer = useMediaQuery(DESKTOP_HANDOFF_QUERY);
  const showDesktopGate = desktopPointer && !fullscreen;
  const [desktopBypassed, setDesktopBypassed] = useState(
    () => shouldBypassDesktopGate(window.location.search, mode, initialSample) || readDesktopBypass(),
  );

  const [settings, updateSettings] = useSettings();
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const autoAnalyse = useCallback(() => settingsRef.current.autoAnalyse, []);
  const { state, modelStatus, cropOrigin, stream, model, actions } = useRipeCheck({ ...deps, autoAnalyse });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preferredFacing, setPreferredFacing] = useState<Facing>('environment');
  // Manual crop editor stays tucked behind "Adjust crop" unless auto-analyse is off.
  const [editingCrop, setEditingCrop] = useState(false);
  // Two-view scan: the first view's outcome, kept while the user scans the other side.
  const [firstView, setFirstView] = useState<AnalysisOutcome | null>(null);

  const startOver = () => {
    setFirstView(null);
    setEditingCrop(false);
    actions.reset();
  };

  const [log, setLog] = useState<FieldLogRecord[]>(loadLog);
  const lastFruit = log.at(-1)?.fruit_id ?? '';
  const addRecord = (r: FieldLogRecord) =>
    setLog((prev) => {
      const next = [...prev, r];
      saveLog(next);
      return next;
    });
  const exportLog = () => downloadBlob(new Blob([toJsonl(log)], { type: 'application/x-ndjson' }), `ripecheck-field-log-${new Date().toISOString().slice(0, 10)}.jsonl`);
  const clearLog = () => {
    if (!window.confirm(`Delete ${log.length} field-log records from this browser? Export them first if you need them.`)) return;
    setLog([]);
    saveLog([]);
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const openPicker = () => fileRef.current?.click();
  // Which path led to an error, so the error can name it and offer the matching retry.
  const [lastSource, setLastSource] = useState<'upload' | 'camera'>('upload');
  const startCamera = (facing: Facing) => {
    setLastSource('camera');
    setEditingCrop(false);
    setPreferredFacing(facing);
    void actions.startCamera(facing);
  };
  const pickSample = (id: SampleId) => {
    setFirstView(null);
    setEditingCrop(false);
    setLastSource('upload');
    void actions.loadSample(id);
  };

  // `?sample=<id>`: run that sample once on first render (landing-page and walkthrough links).
  const openedSample = useRef(false);
  const loadSampleAction = actions.loadSample;
  useEffect(() => {
    if (openedSample.current || !initialSample) return;
    openedSample.current = true;
    void loadSampleAction(initialSample);
  }, [initialSample, loadSampleAction]);

  const busy = state.phase === 'analyzing';
  const hasImage = state.phase === 'captured' || state.phase === 'analyzing' || state.phase === 'result';
  const combined = state.phase === 'result' && firstView ? combineViews([firstView, state.outcome]) : null;
  const resultSheetRef = useRef<HTMLDivElement>(null);
  const showCropEditor = state.phase === 'captured' || (state.phase === 'result' && editingCrop);

  // Move focus cleanly when a step unmounts the previously focused button.
  useStepFocus(`${state.phase}:${showCropEditor ? 'crop' : 'view'}`);

  const showingResultSheet = state.phase === 'result' && !editingCrop;
  useEffect(() => {
    const el = resultSheetRef.current;
    if (!showingResultSheet || !el || typeof el.scrollIntoView !== 'function') return;
    const rect = el.getBoundingClientRect();
    if (rect.top >= 0 && rect.top < window.innerHeight - 120) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [showingResultSheet]);

  if (showDesktopGate && !desktopBypassed) {
    return (
      <DesktopHandoff
        onContinue={() => {
          writeDesktopBypass();
          setDesktopBypassed(true);
        }}
      />
    );
  }

  const noAnswer = state.phase === 'result' && (state.outcome.status === 'unavailable' || state.outcome.status === 'error');
  const sampleName = hasImage && state.image.source === 'sample' ? /^ripecheck-sample-(.+)\.png$/.exec(state.image.name)?.[1] : undefined;
  const sampleId = isSampleId(sampleName) ? sampleName : null;

  const handleAnalyze = () => {
    setEditingCrop(false);
    void actions.analyze();
  };

  const settingsSheet = (
    <SettingsSheet
      open={settingsOpen}
      onClose={() => setSettingsOpen(false)}
      settings={settings}
      update={updateSettings}
      mode={mode}
      logCount={log.length}
      onExportLog={exportLog}
      onClearLog={clearLog}
      onPickSample={pickSample}
    />
  );

  return (
    <div className="flex min-h-dvh flex-col bg-chrome text-white md:items-center md:justify-center md:bg-background md:px-6 md:py-6 md:text-foreground">
      <div className="flex min-h-dvh w-full flex-col bg-chrome text-white md:min-h-[min(48rem,calc(100dvh-3rem))] md:max-w-[460px] md:overflow-hidden md:rounded-[2rem] md:border md:border-border md:shadow-soft">
        {/* Minimal top instrument bar: brand mark + status pill + settings */}
        <header className="flex items-center justify-between gap-2 px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <a
            href="./"
            className="flex shrink-0 items-center gap-2 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-reticle-lock"
          >
            <AvocadoMark className="size-8 shrink-0 text-reticle-lock" />
            <h1 className="font-display text-lg font-semibold tracking-tight text-white">RipeCheck</h1>
          </a>
          <div className="flex min-w-0 items-center gap-1.5">
            <ModelBadge status={modelStatus} mode={mode} tone="dark" />
            <button
              type="button"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
              className="grid size-11 shrink-0 place-items-center rounded-full text-white/90 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-reticle-lock active:scale-95 [&_svg]:size-5"
            >
              <Settings2 />
            </button>
          </div>
        </header>

        {mode !== 'local' && <ModeBanner mode={mode} />}

        <input
          ref={fileRef}
          type="file"
          accept={ACCEPTED_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            setLastSource('upload');
            setEditingCrop(false);
            void actions.upload(file);
          }}
        />

        <main className="flex min-h-0 flex-1 flex-col">
          {state.phase === 'idle' && (
            <section aria-labelledby="start-title" className="flex flex-1 flex-col">
              {/* Calm dark viewfinder-framed hero stage */}
              <div className="relative flex flex-1 flex-col items-center justify-center px-5 py-6 text-center">
                <div className="relative flex aspect-square w-full max-w-[17.5rem] flex-col items-center justify-center rounded-[1.75rem] border border-white/10 bg-chrome-surface/80 px-5 py-6">
                  {/* Subtle precision viewfinder brackets */}
                  {[
                    'left-2.5 top-2.5 border-l-[3px] border-t-[3px] rounded-tl-2xl',
                    'right-2.5 top-2.5 border-r-[3px] border-t-[3px] rounded-tr-2xl',
                    'left-2.5 bottom-2.5 border-l-[3px] border-b-[3px] rounded-bl-2xl',
                    'right-2.5 bottom-2.5 border-r-[3px] border-b-[3px] rounded-br-2xl',
                  ].map((corner) => (
                    <span key={corner} aria-hidden="true" className={cn('pointer-events-none absolute size-8 border-reticle-lock/75', corner)} />
                  ))}

                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-[11px] font-medium text-white/75">
                    <ShieldCheck className="size-3.5 text-reticle-lock" aria-hidden="true" />
                    On-device · never uploaded
                  </span>

                  <h2 id="start-title" className="mt-4 font-display text-3xl font-semibold leading-tight text-white">
                    Point at one avocado
                  </h2>
                  <p className="mt-2 max-w-[15rem] text-xs leading-relaxed text-white/65">
                    Auto-frames and checks locally. If it can’t know, it says so.
                  </p>
                </div>

                <ModelNotice status={modelStatus} mode={mode} />

                {state.notice && (
                  <p className="mt-3 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs text-white/90" role="status">
                    {state.notice}
                  </p>
                )}
              </div>

              {/* Clean bottom instrument bar: Upload · Scan an avocado · Flip camera */}
              <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 border-t border-white/10 bg-chrome px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:gap-3 sm:px-4">
                <button
                  type="button"
                  onClick={openPicker}
                  aria-label="Upload photo"
                  title="Upload photo"
                  className="grid size-11 place-items-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-reticle-lock active:scale-95 sm:size-12 [&_svg]:size-5"
                >
                  <ImageUp aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => startCamera(preferredFacing)}
                  data-step-focus
                  className="inline-flex h-13 w-full min-w-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3 text-[15px] font-semibold whitespace-nowrap text-primary-foreground shadow-lg transition hover:bg-[#006834] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-reticle-lock focus-visible:ring-offset-2 focus-visible:ring-offset-chrome active:scale-[0.98] sm:h-14 sm:gap-2 sm:px-4 sm:text-base"
                >
                  <ScanLine className="size-4 shrink-0 sm:size-5" aria-hidden="true" />
                  <span>Scan an avocado</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPreferredFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
                  aria-label={preferredFacing === 'environment' ? 'Switch to front camera' : 'Switch to rear camera'}
                  aria-pressed={preferredFacing === 'user'}
                  title={preferredFacing === 'environment' ? 'Rear camera selected' : 'Front camera selected'}
                  className={cn(
                    'grid size-11 place-items-center rounded-full border text-white transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-reticle-lock active:scale-95 sm:size-12 [&_svg]:size-5',
                    preferredFacing === 'user' ? 'border-reticle-lock bg-reticle-lock/20 text-reticle-lock' : 'border-white/15 bg-white/10 hover:bg-white/20',
                  )}
                >
                  <SwitchCamera aria-hidden="true" />
                </button>
              </div>
            </section>
          )}

          {state.phase === 'requesting' && (
            <DarkStatus icon={<Loader2 className="size-6 motion-safe:animate-spin" />} title="Waiting for camera permission…" live>
              <p className="max-w-xs text-sm text-white/70">Allow camera access to scan. The video never leaves this device.</p>
              <div className="flex w-full max-w-xs flex-col gap-2.5 pt-2">
                <Button type="button" size="lg" className="h-12 w-full rounded-full" onClick={openPicker}>
                  <ImageUp aria-hidden="true" /> Upload photo
                </Button>
                <Button type="button" size="lg" variant="ghost" className="h-11 w-full rounded-full text-white/80 hover:bg-white/10 hover:text-white" onClick={startOver}>
                  Cancel
                </Button>
              </div>
            </DarkStatus>
          )}

          {state.phase === 'streaming' && (
            <CameraView
              stream={stream()}
              facing={state.facing}
              mode={mode}
              modelStatus={modelStatus}
              model={model}
              live={settings.liveScan}
              liveIntervalMs={settings.liveIntervalMs}
              reticle={settings.reticle}
              debug={settings.debug}
              autoCapture={settings.autoCapture}
              viewLabel={firstView ? 'Other side · view 2 of 2' : undefined}
              onCapture={actions.capture}
              onSwitch={() => startCamera(state.facing === 'environment' ? 'user' : 'environment')}
              onCancel={startOver}
              onUpload={openPicker}
              onSettings={() => setSettingsOpen(true)}
            />
          )}

          {state.phase === 'decoding' && <DarkStatus icon={<Loader2 className="size-6 motion-safe:animate-spin" />} title="Reading photo…" live />}

          {state.phase === 'analyzing' && (
            <div className="flex flex-1 flex-col">
              <ResultPreview image={state.image} crop={state.crop} cropOrigin={cropOrigin} />
              <div className="flex-1 rounded-t-3xl bg-background px-4 py-6 text-foreground">
                <AnalyzingPanel />
              </div>
            </div>
          )}

          {showCropEditor && (state.phase === 'captured' || state.phase === 'result') && (
            <div className="flex flex-1 flex-col bg-background px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-foreground">
              <CropEditor image={state.image} crop={state.crop} disabled={busy} onChange={actions.setCrop} />
              <div
                className="sticky bottom-0 z-10 -mx-4 mt-4 grid grid-cols-[auto_1fr] gap-3 border-t bg-card/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur"
                data-testid="action-bar"
              >
                {state.phase === 'result' ? (
                  <>
                    <Button type="button" size="lg" variant="outline" className="h-12 rounded-full" onClick={() => setEditingCrop(false)}>
                      Back
                    </Button>
                    <Button type="button" size="lg" className="h-12 rounded-full text-base" onClick={handleAnalyze} disabled={busy}>
                      <ScanSearch aria-hidden="true" /> Analyse again
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" size="lg" variant="outline" className="h-12 rounded-full" onClick={startOver} disabled={busy}>
                      <RotateCcw aria-hidden="true" /> Start over
                    </Button>
                    <Button type="button" size="lg" className="h-12 rounded-full text-base" onClick={handleAnalyze} disabled={busy} data-step-focus>
                      <ScanSearch aria-hidden="true" /> Analyse
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}

          {showingResultSheet && (
            <div className="flex flex-1 flex-col">
              <ResultPreview image={state.image} crop={state.crop} cropOrigin={cropOrigin} />

              {/* Crisp bottom-sheet Result Card */}
              <div
                ref={resultSheetRef}
                className="flex flex-1 scroll-mt-4 flex-col gap-4 rounded-t-3xl bg-background px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-foreground"
                aria-label="Result"
              >
                <ShopperResult
                  outcome={combined ?? state.outcome}
                  quality={state.quality}
                  views={firstView ? 2 : 1}
                  canAddView={settings.secondView && !firstView && !sampleId && state.outcome.status !== 'unavailable' && state.outcome.status !== 'error'}
                  onAddView={() => {
                    setFirstView(state.outcome);
                    setEditingCrop(false);
                    actions.reset();
                    startCamera('environment');
                  }}
                />

                {/* Static in-flow action bar on results so it never covers the answer or details */}
                <div className="static grid grid-cols-[auto_1fr] gap-2.5" data-testid="action-bar">
                  <Button type="button" size="lg" variant="outline" className="h-12 rounded-full bg-card px-4" onClick={() => setEditingCrop(true)}>
                    <Crop aria-hidden="true" /> Adjust crop
                  </Button>
                  <Button type="button" size="lg" className="h-12 rounded-full text-base" onClick={startOver}>
                    <ScanLine aria-hidden="true" /> New scan
                  </Button>
                </div>

                {sampleId && (
                  <SampleWalkthrough
                    id={sampleId}
                    image={state.image}
                    crop={state.crop}
                    outcome={state.outcome}
                    quality={state.quality}
                    color={state.color}
                    mode={mode}
                    modelInput={modelStatus.state === 'ready' ? modelStatus.input : null}
                  />
                )}

                <details className="group rounded-2xl border border-border bg-card/70 px-3 py-1" open={settings.testerMode} data-testid="result-details">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-1 text-sm font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                    <span className="group-open:hidden">{noAnswer ? 'Show details (colour readout)' : 'Show details (model scores, colour readout)'}</span>
                    <span className="hidden group-open:inline">Hide details</span>
                  </summary>
                  <div className="space-y-3 pb-3 pt-2">
                    <ResultPanel outcome={state.outcome} color={state.color} />
                    {state.quality && (
                      <p className="rounded-lg bg-muted px-3 py-2 font-mono text-[11px] text-muted-foreground" data-testid="quality-metrics">
                        photo quality: {state.quality.issue ?? 'ok'} · luma {state.quality.metrics.luma.toFixed(0)} · contrast {state.quality.metrics.contrast.toFixed(1)} · sharpness{' '}
                        {state.quality.metrics.sharpness.toFixed(1)} (heuristic)
                      </p>
                    )}
                    <Button type="button" size="sm" variant="outline" className="h-10 rounded-full" onClick={handleAnalyze} disabled={busy}>
                      <ScanSearch aria-hidden="true" /> Analyse again
                    </Button>
                  </div>
                </details>

                {settings.fieldMode && state.image.source !== 'sample' && (
                  <FieldLogBar
                    key={state.image.name + JSON.stringify(state.crop)}
                    outcome={state.outcome}
                    image={{ ...state.image, source: state.image.source }}
                    crop={state.crop}
                    mode={mode}
                    qualityIssue={state.quality?.issue ?? null}
                    viewIndex={firstView ? 2 : 1}
                    lastFruitId={lastFruit}
                    onAdd={addRecord}
                  />
                )}

                {settings.debug && (
                  <p className="rounded-lg bg-muted px-3 py-2 font-mono text-[11px] text-muted-foreground" data-testid="result-debug">
                    image {state.image.width}×{state.image.height} ({state.image.source}) · crop {state.crop.width}px @{state.crop.x},{state.crop.y} ({cropOrigin}) · mode {mode}
                  </p>
                )}
              </div>
            </div>
          )}

          {state.phase === 'unavailable' && (
            <DarkStatus icon={<CameraOff className="size-6" />} title="Camera unavailable" testId="camera-unavailable" reason={state.reason}>
              <p className="max-w-xs text-sm text-white/75">{state.detail}</p>
              <div className="flex w-full max-w-xs flex-col gap-2.5 pt-2">
                <Button type="button" size="lg" className="h-12 w-full rounded-full" onClick={openPicker} data-step-focus>
                  <ImageUp aria-hidden="true" /> Upload a photo instead
                </Button>
                <Button type="button" size="lg" variant="outline" className="h-12 w-full rounded-full border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={startOver}>
                  Start over
                </Button>
              </div>
            </DarkStatus>
          )}

          {state.phase === 'error' && (
            <div className="flex flex-1 flex-col justify-center bg-background px-5 py-6 text-foreground" data-testid="error" data-source={lastSource}>
              <div className="flex flex-col gap-4">
                <Alert variant="destructive" className="rounded-2xl bg-card">
                  <TriangleAlert aria-hidden="true" />
                  <AlertTitle>{lastSource === 'upload' ? 'Couldn’t read that photo' : 'The camera didn’t start'}</AlertTitle>
                  <AlertDescription>
                    <p className="text-foreground">{state.detail}</p>
                    <p className="text-muted-foreground">
                      {lastSource === 'upload'
                        ? 'JPEG, PNG or WebP photos work best. Nothing was analysed and nothing left this device.'
                        : 'Nothing was recorded. You can retry or use a photo instead.'}
                    </p>
                  </AlertDescription>
                </Alert>
                <div className="flex flex-col gap-2.5">
                  {lastSource === 'upload' ? (
                    <Button type="button" size="lg" className="h-12 w-full rounded-full" onClick={openPicker} data-step-focus>
                      <ImageUp aria-hidden="true" /> Choose another photo
                    </Button>
                  ) : (
                    <Button type="button" size="lg" className="h-12 w-full rounded-full" onClick={() => startCamera('environment')} data-step-focus>
                      <ScanLine aria-hidden="true" /> Try the camera again
                    </Button>
                  )}
                  {lastSource === 'upload' ? (
                    <Button type="button" size="lg" variant="outline" className="h-12 w-full rounded-full bg-card" onClick={startOver}>
                      <RotateCcw aria-hidden="true" /> Start over
                    </Button>
                  ) : (
                    <Button type="button" size="lg" variant="outline" className="h-12 w-full rounded-full bg-card" onClick={openPicker}>
                      <ImageUp aria-hidden="true" /> Upload photo
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>

        <footer className="border-t border-white/10 bg-chrome px-4 py-2 text-center text-[11px] text-white/50">
          Research prototype — not food-safety advice. No photo is uploaded.
        </footer>

        {settingsSheet}
      </div>
    </div>
  );
}

/**
 * Quiet expectation-setting pill on the start viewfinder when no validated model is
 * installed, so a scan ending in "No ripeness model yet" is never a surprise.
 */
function ModelNotice({ status, mode }: { status: ModelStatus; mode: AppMode }) {
  if (mode !== 'local' || status.state !== 'unavailable') return null;
  return (
    <p
      role="note"
      data-testid="model-notice"
      className="mt-4 flex max-w-[17.5rem] items-start gap-2 rounded-2xl border border-white/12 bg-white/6 px-3.5 py-2.5 text-left text-xs leading-snug text-white/80"
    >
      <Info className="mt-0.5 size-3.5 shrink-0 text-reticle-lock" aria-hidden="true" />
      <span>No validated ripeness model is available yet — RipeCheck will report that instead of guessing.</span>
    </p>
  );
}

function DarkStatus({
  icon,
  title,
  children,
  live = false,
  testId,
  reason,
}: {
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  live?: boolean;
  testId?: string;
  reason?: string;
}) {
  return (
    <section
      className="flex flex-1 flex-col items-center justify-center gap-3.5 px-6 py-10 text-center text-white"
      role={live ? 'status' : undefined}
      aria-live={live ? 'polite' : undefined}
      data-testid={testId}
      data-reason={reason}
    >
      <span className="grid size-14 place-items-center rounded-full border border-white/15 bg-white/10 text-reticle-lock" aria-hidden="true">
        {icon}
      </span>
      <h2 className="font-display text-2xl font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}
