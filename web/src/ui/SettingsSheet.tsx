import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ChevronRight, Download, FlaskConical, Images, Trash2, X } from 'lucide-react';
import { ChoiceChips } from '@/components/choice';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { Settings } from '../app/settings';
import type { AppMode } from '../inference/outcome';
import { SAMPLES, type SampleId } from '../samples/procedural';

const REPO = 'https://github.com/christenjacquottet/ripecheck';

interface Props {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  mode: AppMode;
  logCount: number;
  onExportLog: () => void;
  onClearLog: () => void;
  onPickSample?: (id: SampleId) => void;
}

const MODES: { mode: AppMode; label: string; hint: string }[] = [
  { mode: 'local', label: 'Normal', hint: 'Only a released, evaluated model may answer.' },
  { mode: 'evaluation', label: 'Evaluation', hint: 'Test an unvalidated candidate model (labelled).' },
  { mode: 'simulation', label: 'Simulation', hint: 'Synthetic fixture model — exercises the app only.' },
];

const RATES = [
  { ms: 800, label: 'Battery saver' },
  { ms: 400, label: 'Balanced' },
  { ms: 200, label: 'Fast' },
];

const SAMPLE_DOT: Record<SampleId, string> = {
  firm: 'bg-[#4f9446]',
  breaking: 'bg-[#396734]',
  ripe: 'bg-[#2c2529]',
  overripe: 'bg-[#1c1618]',
  'dim-off-centre': 'bg-[#7b6748]',
};

/**
 * Bottom sheet on phones, centred panel on larger screens. Native <dialog> gives modality,
 * focus trapping and Esc-to-close without injecting styles (keeps the strict CSP).
 * Inner body renders while `open` so closed sample labels never pollute document text checks.
 */
export function SettingsSheet({ open, onClose, settings, update, mode, logCount, onExportLog, onClearLog, onPickSample }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-3xl border bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm sm:m-auto sm:max-w-md sm:rounded-3xl"
      data-testid="settings-sheet"
    >
      {open && (
        <>
          <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-card/95 px-5 py-4 backdrop-blur">
            <span className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-muted-foreground/30 sm:hidden" aria-hidden="true" />
            <h2 id={titleId} className="text-xl font-semibold">
              Settings
            </h2>
            <Button type="button" variant="ghost" size="icon" className="size-11 rounded-full" onClick={onClose} aria-label="Close settings">
              <X />
            </Button>
          </div>

          <div className="space-y-6 px-5 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {onPickSample && (
              <Group title="Try a sample">
                <section aria-label="Try a sample" data-testid="sample-gallery" className="space-y-2.5">
                  <ul className="grid gap-1.5">
                    {SAMPLES.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onPickSample(s.id);
                          }}
                          aria-label={`Try sample: ${s.title}. ${s.hint}.`}
                          data-sample={s.id}
                          className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-background/60 px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                        >
                          <span className={cn('size-3 shrink-0 rounded-full ring-2 ring-black/10', SAMPLE_DOT[s.id])} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-foreground">{s.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">{s.hint}</span>
                          </span>
                          <Images className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Computer-drawn illustrations, not photos. Each runs through the same on-device pipeline as your own photo, and nothing is uploaded.
                  </p>
                </section>
              </Group>
            )}

            <Group title="Scanning">
              <Toggle label="Live scan" hint="Analyse the framed square continuously while the camera is open." checked={settings.liveScan} onChange={(v) => update({ liveScan: v })} />
              {settings.liveScan && (
                <ChoiceChips
                  legend="Live scan rate"
                  options={RATES.map((r) => ({ value: String(r.ms), label: r.label }))}
                  value={String(settings.liveIntervalMs)}
                  onChange={(v) => update({ liveIntervalMs: Number(v) })}
                  columns={3}
                />
              )}
              <Toggle
                label="Auto-capture when steady"
                hint="Take the photo by itself once the reading holds steady and the photo looks clear."
                checked={settings.autoCapture}
                onChange={(v) => update({ autoCapture: v })}
              />
              <Toggle label="Offer a second view" hint="After a result, suggest scanning the other side and combine both." checked={settings.secondView} onChange={(v) => update({ secondView: v })} />
              <Toggle label="Analyse after capture" hint="Skip the extra tap after taking or choosing a photo." checked={settings.autoAnalyse} onChange={(v) => update({ autoAnalyse: v })} />
              <label className="grid gap-2 text-sm">
                <span className="flex justify-between">
                  <span className="font-medium">Scan square size</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round(settings.reticle * 100)}%</span>
                </span>
                <input type="range" min={40} max={85} step={1} value={Math.round(settings.reticle * 100)} onChange={(e) => update({ reticle: Number(e.target.value) / 100 })} className="accent-[var(--primary)]" />
              </label>
            </Group>

            <Group title="Testing">
              <Toggle label="Tester details" hint="Open model scores, colour readout and photo-quality numbers with every result." checked={settings.testerMode} onChange={(v) => update({ testerMode: v })} />
              <Toggle label="Debug overlay" hint="Show crop pixels, frame size, latency and model details." checked={settings.debug} onChange={(v) => update({ debug: v })} />
              <Toggle
                label="Field test mode"
                hint="Tag results with a fruit ID and keep a local log for evaluation. Nothing is uploaded."
                checked={settings.fieldMode}
                onChange={(v) => update({ fieldMode: v })}
              />
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
                <span className="flex-1 text-muted-foreground">
                  Field log: <strong className="font-semibold text-foreground tabular-nums">{logCount}</strong> {logCount === 1 ? 'record' : 'records'}
                </span>
                <Button type="button" size="sm" variant="outline" onClick={onExportLog} disabled={logCount === 0}>
                  <Download /> Export
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-10" onClick={onClearLog} disabled={logCount === 0} aria-label="Clear field log">
                  <Trash2 />
                </Button>
              </div>
            </Group>

            <Group title="Model mode">
              <div className="grid gap-2">
                {MODES.map((m) => (
                  <a
                    key={m.mode}
                    href={m.mode === 'local' ? './' : `./?mode=${m.mode}`}
                    aria-current={mode === m.mode ? 'true' : undefined}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                      mode === m.mode ? 'border-primary bg-secondary/70' : 'hover:bg-muted',
                    )}
                  >
                    <span className={cn('mt-1 size-3 shrink-0 rounded-full border-2', mode === m.mode ? 'border-primary bg-primary' : 'border-muted-foreground/40')} aria-hidden="true" />
                    <span>
                      <span className="flex items-center gap-1.5 font-medium">
                        {m.mode !== 'local' && <FlaskConical className="size-3.5 text-warning-foreground" aria-hidden="true" />}
                        {m.label}
                      </span>
                      <span className="text-muted-foreground">{m.hint}</span>
                    </span>
                  </a>
                ))}
              </div>
            </Group>

            <div className="space-y-2 border-t pt-4 text-xs text-muted-foreground">
              <p>
                Settings stay in this browser. Decoding, cropping and inference run locally — nothing is uploaded.
              </p>
              <a className="inline-flex min-h-10 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline" href={`${REPO}/blob/main/docs/EVALUATION.md`}>
                Source, evaluation & limitations <ChevronRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="font-sans text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="grid gap-0.5 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
    </div>
  );
}
