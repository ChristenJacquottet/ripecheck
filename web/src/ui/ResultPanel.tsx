import { AlertTriangle, ChevronRight, CircleHelp, Loader2, Palette, ShieldOff } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { COLOR_EXPERIMENT_LABEL, type ColorStats } from '../inference/colorStats';
import type { AnalysisOutcome, ClassScore } from '../inference/outcome';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const DOCS = 'https://github.com/christenjacquottet/ripecheck/blob/main/docs/EVALUATION.md';

/** Ordered stage ids of the proposed `ripeness-stage-v1` task. */
const STAGES = ['firm', 'breaking', 'ready', 'overripe'] as const;
const STAGE_COLORS = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4'];

export function AnalyzingPanel() {
  return (
    <Card className="items-center gap-3 py-8 text-center" role="status" aria-live="polite" data-testid="analysis-pending">
      <Loader2 className="size-6 text-primary motion-safe:animate-spin" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">Analysing on this device…</p>
    </Card>
  );
}

export function ResultPanel({ outcome, color }: { outcome: AnalysisOutcome; color: ColorStats | null }) {
  const data =
    outcome.status === 'unavailable' || outcome.status === 'error'
      ? { 'data-status': outcome.status, 'data-reason': outcome.reason }
      : {
          'data-status': outcome.status,
          'data-top-class': outcome.top.id,
          'data-probabilities': JSON.stringify(Object.fromEntries(outcome.scores.map((s) => [s.id, s.probability]))),
          'data-model': `${outcome.model.modelId}@${outcome.model.version}`,
        };

  return (
    <div className="flex flex-col gap-4">
      {outcome.status === 'unavailable' && (
        <Card className="gap-4 border-2 border-dashed bg-card/70 shadow-none" data-testid="analysis-outcome" {...data}>
          <CardHeader className="gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-secondary text-secondary-foreground">
              <ShieldOff className="size-5" aria-hidden="true" />
            </span>
            <CardTitle className="font-display text-2xl">Model unavailable</CardTitle>
            <CardDescription className="text-base text-foreground/80">{outcome.detail}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>No ripeness result is shown because there is no validated model to produce one. RipeCheck never falls back to a guess.</p>
            <a className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline" href={DOCS}>
              How a model earns its place <ChevronRight className="size-4" aria-hidden="true" />
            </a>
          </CardContent>
        </Card>
      )}

      {outcome.status === 'error' && (
        <Alert variant="destructive" data-testid="analysis-outcome" {...data}>
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Analysis failed</AlertTitle>
          <AlertDescription>
            <p>{outcome.detail}</p>
            <p>Nothing was concluded from this photo. Analyse again, or adjust the crop.</p>
          </AlertDescription>
        </Alert>
      )}

      {outcome.status !== 'unavailable' && outcome.status !== 'error' && (
        <Card className="gap-5 shadow-soft" data-testid="analysis-outcome" {...data}>
          <CardHeader className="gap-3">
            <Badge className="rounded-full border-warning-foreground/20 bg-warning text-warning-foreground" data-testid="provenance-label">
              {outcome.label}
            </Badge>
            <CardTitle className="flex items-center gap-2 font-display text-3xl">
              {outcome.status === 'uncertain' ? (
                <>
                  <CircleHelp className="size-7 text-muted-foreground" aria-hidden="true" /> Uncertain
                </>
              ) : (
                outcome.top.label
              )}
            </CardTitle>
            {outcome.status === 'uncertain' && (
              <CardDescription>
                The top score ({pct(outcome.top.probability)}) is below this model's threshold of {pct(outcome.minConfidence)}, so no class is reported.
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            {isStageModel(outcome.scores) && <RipenessScale scores={outcome.scores} uncertain={outcome.status === 'uncertain'} />}
            <ul className="space-y-3" aria-label="Model scores">
              {outcome.scores.map((s) => (
                <li key={s.id} className="grid grid-cols-[minmax(7rem,auto)_1fr_3.5rem] items-center gap-3 text-sm">
                  <span className={cn(s.id === outcome.top.id && outcome.status !== 'uncertain' && 'font-semibold')}>{s.label}</span>
                  <span className="relative">
                    <Progress value={s.probability * 100} aria-label={`${s.label} score`} className="h-2.5 bg-muted" />
                    <span
                      className="pointer-events-none absolute -inset-y-1 w-0.5 rounded-full bg-foreground/70"
                      style={{ left: `calc(${outcome.minConfidence * 100}% - 1px)` }}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="text-right tabular-nums text-muted-foreground">{pct(s.probability)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5 rounded-lg bg-muted/70 px-3 py-2.5 text-xs text-muted-foreground" data-testid="calibration-note">
              <p>
                <span className="font-medium text-foreground">How to read these scores.</span> RipeCheck names a stage only when the top score reaches this model's threshold of{' '}
                <span className="tabular-nums">{pct(outcome.minConfidence)}</span> (the tick on each bar); below it, the answer is “hard to tell”.
              </p>
              <p>A score is the model's output, not a measured chance of being right.{' '}
                {outcome.resultKind === 'result'
                  ? 'Its calibration was checked on the release evaluation set; your phone, lighting and fruit may differ.'
                  : 'This model has not passed the release gate, so its scores are not evidence about this fruit.'}
              </p>
              <p>
                Model {outcome.model.modelId} {outcome.model.version} ({outcome.model.kind}).
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {color && <ColorExperiment color={color} />}
    </div>
  );
}

function isStageModel(scores: ClassScore[]): boolean {
  return scores.length === STAGES.length && scores.every((s, i) => s.id === STAGES[i]);
}

/** Ordinal scale firm → overripe with the predicted stage marked. */
function RipenessScale({ scores, uncertain }: { scores: ClassScore[]; uncertain: boolean }) {
  const top = scores.reduce((a, b) => (b.probability > a.probability ? b : a));
  const idx = scores.indexOf(top);
  return (
    <div aria-hidden="true" className="space-y-2">
      <div className="relative flex h-3 gap-1">
        {scores.map((s, i) => (
          <span key={s.id} className={cn('flex-1 rounded-full', STAGE_COLORS[i], uncertain && 'opacity-40')} />
        ))}
        {!uncertain && (
          <span
            className="absolute -top-1.5 size-6 -translate-x-1/2 rounded-full border-4 border-card bg-foreground shadow"
            style={{ left: `${((idx + 0.5) / scores.length) * 100}%` }}
          />
        )}
      </div>
      <div className="flex justify-between text-[11px] uppercase tracking-wider text-muted-foreground">
        <span>Firm</span>
        <span>Ready</span>
        <span>Past ready</span>
      </div>
    </div>
  );
}

function ColorExperiment({ color }: { color: ColorStats }) {
  const [r, g, b] = color.meanRgb.map(Math.round) as [number, number, number];
  const stats = [
    ['Mean colour', `rgb(${r}, ${g}, ${b})`, 'color-mean'],
    ['Hue', `${color.hue.toFixed(0)}°`, undefined],
    ['Saturation', pct(color.saturation), undefined],
    ['Brightness', pct(color.brightness), undefined],
  ] as const;
  return (
    <details className="group rounded-xl border bg-card px-4 py-3 text-sm" data-testid="color-experiment">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
        <Palette className="size-4 text-pit" aria-hidden="true" />
        <span className="flex-1">{COLOR_EXPERIMENT_LABEL}</span>
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
      </summary>
      <div className="mt-4 flex items-center gap-4">
        <span className="size-16 shrink-0 rounded-xl border shadow-inner" style={{ background: `rgb(${r} ${g} ${b})` }} aria-hidden="true" />
        <dl className="grid flex-1 grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {stats.map(([k, v, id]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="tabular-nums" data-testid={id}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Descriptive measurements of the cropped pixels under your lighting. They are not a classifier, not a confidence and not food-quality advice.
      </p>
    </details>
  );
}

