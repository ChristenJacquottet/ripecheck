import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  ImageUp,
  Info,
  Loader2,
  RotateCcw,
  ScanLine,
  ScanSearch,
  Settings2,
  ShieldCheck,
  TriangleAlert,
  CameraOff,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AvocadoHalves, AvocadoMark, ModeBanner, ModelBadge, StepIndicator } from '@/components/brand';
import { downloadBlob, loadLog, saveLog, toJsonl, type FieldLogRecord } from './app/fieldLog';
import { useSettings } from './app/settings';
import { useRipeCheck, type ModelStatus, type RipeCheckDeps } from './app/useRipeCheck';
import { ACCEPTED_TYPES } from './capture/image';
import type { CaptureState, Facing } from './capture/machine';
import type { AnalysisOutcome, AppMode } from './inference/outcome';
import { combineViews } from './inference/plain';
import { CameraView } from './ui/CameraView';
import { CropEditor } from './ui/CropEditor';
import { FieldLogBar } from './ui/FieldLogBar';
import { AnalyzingPanel, ResultPanel } from './ui/ResultPanel';
import { SettingsSheet } from './ui/SettingsSheet';
import { useStepFocus } from './ui/modalLayer';
import { ShopperResult } from './ui/ShopperResult';
import { SampleGallery, SampleWalkthrough } from './ui/SampleGallery';
import { isSampleId, type SampleId } from './samples/procedural';

const REPO = 'https://github.com/christenjacquottet/ripecheck';

type Props = Omit<RipeCheckDeps, 'autoAnalyse'> & {
  mode: AppMode;
  /** Open straight into a gallery sample (`?sample=<id>` deep link). */
  initialSample?: SampleId | null;
};

function stepFor(phase: CaptureState['phase']): 0 | 1 | 2 | 3 {
  if (phase === 'captured') return 1;
  if (phase === 'analyzing') return 2;
  if (phase === 'result') return 3;
  return 0;
}

/** Stacked full-width on phones, side by side from `sm`. (`flex-1` alone collapses height in a column.) */
const PAIR = 'flex w-full max-w-md flex-col gap-3 sm:flex-row';
const PAIR_ITEM = 'h-12 w-full text-base sm:w-auto sm:flex-1';

export function App({ mode, initialSample = null, ...deps }: Props) {
  const [settings, updateSettings] = useSettings();
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const autoAnalyse = useCallback(() => settingsRef.current.autoAnalyse, []);
  const { state, modelStatus, stream, model, actions } = useRipeCheck({ ...deps, autoAnalyse });

  const [settingsOpen, setSettingsOpen] = useState(false);
  // Two-view scan: the first view's outcome, kept while the user scans the other side.
  const [firstView, setFirstView] = useState<AnalysisOutcome | null>(null);
  const startOver = () => {
    setFirstView(null);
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
    void actions.startCamera(facing);
  };
  const pickSample = (id: SampleId) => {
    setFirstView(null);
    setLastSource('upload');
    void actions.loadSample(id);
  };
  // `?sample=<id>`: run that sample once on first render (README and walkthrough links).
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
  const asideRef = useRef<HTMLElement>(null);
  // Leaving the scanner, a result or an error unmounts the focused button: hand focus to
  // the next step's main control (marked data-step-focus) instead of dropping it on <body>.
  useStepFocus(state.phase);

  // Bring the answer card's top into view. On phones it renders first, so after a scan
  // started from a scrolled page it can sit above the screen; on wider layouts it can sit
  // below the photo.
  const showingResult = state.phase === 'result';
  useEffect(() => {
    const el = asideRef.current;
    if (!showingResult || !el || typeof el.scrollIntoView !== 'function') return;
    const rect = el.getBoundingClientRect();
    if (rect.top >= 0 && rect.top < window.innerHeight - 120) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [showingResult]);

  const uploadButton = (label = 'Upload photo', variant: 'outline' | 'default' = 'outline', stepFocus = false) => (
    <Button type="button" size="lg" variant={variant} onClick={openPicker} disabled={busy} className={PAIR_ITEM} data-step-focus={stepFocus || undefined}>
      <ImageUp aria-hidden="true" /> {label}
    </Button>
  );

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
    />
  );

  const noAnswer = state.phase === 'result' && (state.outcome.status === 'unavailable' || state.outcome.status === 'error');
  // Which gallery sample is on screen (samples are named ripecheck-sample-<id>.png).
  const sampleName = hasImage && state.image.source === 'sample' ? /^ripecheck-sample-(.+)\.png$/.exec(state.image.name)?.[1] : undefined;
  const sampleId = isSampleId(sampleName) ? sampleName : null;

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-4 px-4 pb-6 pt-[max(1rem,env(safe-area-inset-top))] sm:gap-5 sm:px-6 sm:pt-6">
      <header className="flex items-center justify-between gap-3">
        <a href="./" className="flex shrink-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          <AvocadoMark className="size-10 shrink-0 drop-shadow-sm" />
          <div className="min-w-0 leading-tight">
            <h1 className="text-2xl font-semibold">RipeCheck</h1>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">On-device avocado photo experiment</p>
          </div>
        </a>
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="outline" className="hidden rounded-full bg-card/70 py-1 text-muted-foreground backdrop-blur lg:inline-flex">
            <ShieldCheck className="text-primary" aria-hidden="true" /> Photos stay on this device
          </Badge>
          <ModelBadge status={modelStatus} />
          <Button type="button" variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings2 />
          </Button>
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
          void actions.upload(file);
        }}
      />

      <main className="grid flex-1 grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <Card className="gap-5 p-4 shadow-soft sm:p-6">
          <StepIndicator current={stepFor(state.phase)} />

          {state.phase === 'idle' && (
            <section className="flex flex-col items-center gap-5 py-2 text-center sm:py-8" aria-labelledby="start-title">
              <AvocadoHalves className="w-40 max-w-full sm:w-72" />
              <div className="max-w-md space-y-2">
                <h2 id="start-title" className="text-4xl font-semibold sm:text-5xl">
                  Is it ready yet?
                </h2>
                <p className="text-balance text-muted-foreground">
                  Point your camera at one avocado. RipeCheck looks right here in your browser — and if it can't know, it says so.
                </p>
              </div>
              <ModelNotice status={modelStatus} mode={mode} />
              <ol className="grid w-full max-w-md gap-2 text-left text-sm sm:grid-cols-3" aria-label="How a scan works">
                {[
                  ['Point', 'Fill the square with one avocado.'],
                  ['Hold steady', 'It captures by itself when the view is clear.'],
                  ['Get a plain answer', 'Or an honest “hard to tell”.'],
                ].map(([title, text], i) => (
                  <li key={title} className="flex gap-2 rounded-xl bg-muted/60 px-3 py-2 sm:flex-col sm:gap-1">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span>
                      <span className="font-medium">{title}.</span> <span className="text-muted-foreground">{text}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {state.notice && (
                <p className="rounded-lg bg-secondary px-3 py-2 text-sm text-secondary-foreground" role="status">
                  {state.notice}
                </p>
              )}
              <div className={PAIR}>
                <Button
                  type="button"
                  size="lg"
                  className="h-14 w-full rounded-2xl text-base shadow-soft sm:h-12 sm:w-auto sm:flex-1"
                  onClick={() => startCamera('environment')}
                  data-step-focus
                >
                  <ScanLine aria-hidden="true" /> Start scanning
                </Button>
                {uploadButton()}
              </div>
              <SampleGallery onPick={pickSample} />
            </section>
          )}

          {state.phase === 'requesting' && (
            <StatusBlock icon={<Loader2 className="size-6 motion-safe:animate-spin" />} title="Waiting for camera permission…" live>
              <p className="max-w-md">Your browser should ask whether RipeCheck may use the camera. Choose “Allow”. The video stays on this device.</p>
              <div className={PAIR}>
                <Button type="button" size="lg" variant="ghost" className={PAIR_ITEM} onClick={startOver}>
                  Cancel
                </Button>
                {uploadButton()}
              </div>
            </StatusBlock>
          )}

          {state.phase === 'streaming' && (
            <CameraView
              stream={stream()}
              facing={state.facing}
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

          {state.phase === 'decoding' && <StatusBlock icon={<Loader2 className="size-6 motion-safe:animate-spin" />} title="Reading photo…" live />}

          {hasImage && (
            <>
              <CropEditor image={state.image} crop={state.crop} disabled={busy} onChange={actions.setCrop} />
              {/* Pinned to the bottom of a phone screen while cropping; on a result it stays in the
                  flow, so it never covers the answer, the step indicator or the crop label. */}
              <div
                className={cn(
                  'z-10 -mx-4 grid grid-cols-[auto_1fr] gap-3 border-t bg-card/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0',
                  state.phase === 'result' ? 'static' : 'sticky bottom-0',
                )}
                data-testid="action-bar"
              >
                {state.phase === 'result' ? (
                  <>
                    <Button type="button" size="lg" variant="outline" className="h-12" onClick={() => void actions.analyze()} disabled={busy}>
                      <ScanSearch aria-hidden="true" /> Analyse again
                    </Button>
                    <Button type="button" size="lg" className="h-12 text-base" onClick={startOver}>
                      <ScanLine aria-hidden="true" /> New scan
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" size="lg" variant="outline" className="h-12" onClick={startOver} disabled={busy}>
                      <RotateCcw aria-hidden="true" /> Start over
                    </Button>
                    <Button type="button" size="lg" className="h-12 text-base" onClick={() => void actions.analyze()} disabled={busy} data-step-focus={state.phase === 'captured' || undefined}>
                      {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <ScanSearch aria-hidden="true" />}
                      {busy ? 'Analysing…' : 'Analyse'}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}

          {state.phase === 'unavailable' && (
            <StatusBlock icon={<CameraOff className="size-6" />} title="Camera unavailable" testId="camera-unavailable" reason={state.reason}>
              <p className="max-w-md">{state.detail}</p>
              <div className={PAIR}>
                {uploadButton('Upload a photo instead', 'default', true)}
                <Button type="button" size="lg" variant="outline" className={PAIR_ITEM} onClick={startOver}>
                  Start over
                </Button>
              </div>
            </StatusBlock>
          )}

          {state.phase === 'error' && (
            <div className="flex flex-col gap-4 py-2" data-testid="error" data-source={lastSource}>
              <Alert variant="destructive">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>{lastSource === 'upload' ? 'Couldn’t read that photo' : 'The camera didn’t start'}</AlertTitle>
                <AlertDescription>
                  <p className="text-foreground">{state.detail}</p>
                  <p className="text-muted-foreground">
                    {lastSource === 'upload' ? 'JPEG, PNG or WebP photos work best. Nothing was analysed and nothing left this device.' : 'Nothing was recorded. You can retry or use a photo instead.'}
                  </p>
                </AlertDescription>
              </Alert>
              <div className="flex flex-col gap-3 sm:flex-row">
                {lastSource === 'upload' ? (
                  uploadButton('Choose another photo', 'default', true)
                ) : (
                  <Button type="button" size="lg" className={PAIR_ITEM} onClick={() => startCamera('environment')} data-step-focus>
                    <ScanLine aria-hidden="true" /> Try the camera again
                  </Button>
                )}
                {lastSource === 'upload' ? (
                  <Button type="button" size="lg" variant="outline" className={PAIR_ITEM} onClick={startOver}>
                    <RotateCcw aria-hidden="true" /> Start over
                  </Button>
                ) : (
                  uploadButton()
                )}
              </div>
            </div>
          )}
        </Card>

        <aside ref={asideRef} className={cn('flex scroll-mt-4 flex-col gap-4', state.phase === 'result' && 'order-first lg:order-none')} aria-label="Result">
          {state.phase === 'analyzing' && <AnalyzingPanel />}
          {state.phase === 'result' && (
            <>
              <ShopperResult
                outcome={combined ?? state.outcome}
                quality={state.quality}
                views={firstView ? 2 : 1}
                canAddView={settings.secondView && !firstView && !sampleId && state.outcome.status !== 'unavailable' && state.outcome.status !== 'error'}
                onAddView={() => {
                  setFirstView(state.outcome);
                  actions.reset();
                  startCamera('environment');
                }}
              />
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
              <details className="group rounded-xl" open={settings.testerMode} data-testid="result-details">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground [&::-webkit-details-marker]:hidden">
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                  <span className="group-open:hidden">{noAnswer ? 'Show details (colour readout)' : 'Show details (model scores, colour readout)'}</span>
                  <span className="hidden group-open:inline">Hide details</span>
                </summary>
                <div className="mt-2">
                  <ResultPanel outcome={state.outcome} color={state.color} />
                  {state.quality && (
                    <p className="mt-3 rounded-lg bg-muted px-3 py-2 font-mono text-[11px] text-muted-foreground" data-testid="quality-metrics">
                      photo quality: {state.quality.issue ?? 'ok'} · luma {state.quality.metrics.luma.toFixed(0)} · contrast {state.quality.metrics.contrast.toFixed(1)} · sharpness{' '}
                      {state.quality.metrics.sharpness.toFixed(1)} (heuristic)
                    </p>
                  )}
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
                  image {state.image.width}×{state.image.height} ({state.image.source}) · crop {state.crop.width}px @{state.crop.x},{state.crop.y} · mode {mode}
                </p>
              )}
            </>
          )}
          {state.phase !== 'analyzing' && state.phase !== 'result' && <HowItWorks />}
        </aside>
      </main>

      <footer className="flex flex-col items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground sm:flex-row">
        <p>Research prototype — not a food-quality or safety tool. No photo is uploaded.</p>
        <a className="inline-flex min-h-11 items-center gap-1 font-medium text-foreground/80 underline-offset-4 hover:underline sm:min-h-0" href={REPO}>
          Source, evaluation & limitations <ChevronRight className="size-3.5" aria-hidden="true" />
        </a>
      </footer>

      {settingsSheet}
    </div>
  );
}

/**
 * First-run expectation setting: say up front when no validated model is installed, so a
 * first scan ending in "No ripeness model yet" is not a surprise. Only for the default mode;
 * evaluation/simulation already carry their own banner.
 */
function ModelNotice({ status, mode }: { status: ModelStatus; mode: AppMode }) {
  if (mode !== 'local' || status.state !== 'unavailable') return null;
  return (
    <p role="note" data-testid="model-notice" className="flex max-w-md items-start gap-2.5 rounded-xl border border-dashed bg-card px-3.5 py-2.5 text-left text-sm text-foreground/85">
      <Info className="mt-0.5 size-4 shrink-0 text-pit" aria-hidden="true" />
      <span>
        <strong className="font-semibold">No validated ripeness model is available yet.</strong> You can still try the camera and crop; the answer will say there is no model instead of
        guessing.
      </span>
    </p>
  );
}

function StatusBlock({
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
      className="flex flex-col items-center gap-4 py-10 text-center text-muted-foreground"
      role={live ? 'status' : undefined}
      aria-live={live ? 'polite' : undefined}
      data-testid={testId}
      data-reason={reason}
    >
      <span className="grid size-14 place-items-center rounded-full bg-secondary text-secondary-foreground" aria-hidden="true">
        {icon}
      </span>
      <h2 className="text-2xl font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

const PRINCIPLES = [
  { icon: ShieldCheck, title: 'Your photo stays here', text: 'Decoding, cropping and inference run in this browser. Nothing is uploaded — the page is not even allowed to.' },
  { icon: BadgeCheck, title: 'Only validated models answer', text: 'A model must pass a published evaluation gate on real, held-out avocados before it can show a result.' },
  { icon: CircleSlash, title: 'Otherwise, no guess', text: 'Without a validated model you get “Model unavailable” — never a made-up label.' },
];

function HowItWorks() {
  return (
    <Card className="gap-4 bg-card/80 backdrop-blur">
      <CardHeader>
        <CardTitle className="font-display text-xl">How RipeCheck decides</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {PRINCIPLES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="flex gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-secondary text-secondary-foreground">
              <Icon className="size-[18px]" aria-hidden="true" />
            </span>
            <div className="space-y-0.5">
              <p className="font-medium">{title}</p>
              <p className="text-sm text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
        <a className="inline-flex min-h-11 items-center gap-1 pt-1 text-sm font-medium text-primary underline-offset-4 hover:underline" href={`${REPO}/blob/main/docs/EVALUATION.md`}>
          Read the evaluation ladder <ChevronRight className="size-4" aria-hidden="true" />
        </a>
      </CardContent>
    </Card>
  );
}
