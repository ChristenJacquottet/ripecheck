import { CircleCheck, CircleHelp, Clock, Hourglass, RefreshCw, ShieldOff, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { QualityResult } from '../capture/quality';
import type { AnalysisOutcome } from '../inference/outcome';
import { plainResult, type Tone } from '../inference/plain';

const TONE: Record<Tone, { icon: typeof CircleCheck; surface: string; chip: string }> = {
  go: { icon: CircleCheck, surface: 'border-chart-3/30 bg-card', chip: 'bg-primary text-primary-foreground' },
  wait: { icon: Hourglass, surface: 'border-chart-1/30 bg-card', chip: 'bg-chart-1 text-white' },
  past: { icon: Clock, surface: 'border-pit/30 bg-card', chip: 'bg-pit text-white' },
  unsure: { icon: CircleHelp, surface: 'border-warning-foreground/25 bg-warning/45', chip: 'bg-warning-foreground text-white' },
  none: { icon: ShieldOff, surface: 'border-border bg-card', chip: 'bg-secondary text-secondary-foreground' },
};

interface Props {
  outcome: AnalysisOutcome;
  quality: QualityResult | null;
  /** Number of views combined into `outcome` (1 or 2). */
  views: number;
  canAddView: boolean;
  onAddView: () => void;
}

/**
 * The shopper's answer: one plain sentence, one next step, the provenance tag, and an
 * offer to check the other side. Raw scores stay available under "Details" (ResultPanel).
 */
export function ShopperResult({ outcome, quality, views, canAddView, onAddView }: Props) {
  const p = plainResult(outcome, quality?.issue ?? null);
  const t = TONE[p.tone];
  const Icon = p.qualityOverride ? TriangleAlert : t.icon;
  return (
    <section
      className={cn('flex flex-col gap-4 rounded-2xl border p-5 shadow-xs', t.surface)}
      data-testid="shopper-result"
      data-tone={p.tone}
      aria-live="polite"
    >
      <div className="flex items-start gap-3.5">
        <span className={cn('grid size-11 shrink-0 place-items-center rounded-full', t.chip)} aria-hidden="true">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 space-y-1">
          {/* Focus lands here when the scanner closes on an answer, so the answer is read first. */}
          <h2 className="text-2xl font-semibold leading-tight text-foreground outline-none sm:text-3xl" data-testid="shopper-headline" tabIndex={-1} data-step-focus>
            {p.headline}
          </h2>
          <p className="text-sm leading-relaxed text-foreground/80 sm:text-base">{p.advice}</p>
        </div>
      </div>

      {(p.tag || views > 1) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {p.tag && (
            <span className="rounded-full bg-warning px-2.5 py-1 font-semibold uppercase tracking-wider text-warning-foreground" data-testid="shopper-tag">
              {p.tag} · not food-safety advice
            </span>
          )}
          {views > 1 && (
            <span className="rounded-full bg-secondary px-2.5 py-1 font-medium text-secondary-foreground" data-testid="views-badge">
              Based on {views} views
            </span>
          )}
        </div>
      )}

      {canAddView && (
        <Button type="button" variant="outline" size="lg" className="h-12 w-full rounded-xl" onClick={onAddView}>
          <RefreshCw aria-hidden="true" /> Check the other side
        </Button>
      )}

      {outcome.status === 'unavailable' && (
        <p className="rounded-xl bg-muted px-3.5 py-2.5 text-sm text-foreground/85" data-testid="hand-check-tip">
          <span className="font-medium">Meanwhile, the usual hand check:</span> press gently near the stem. A slight give usually means ready.
        </p>
      )}

      {/* Only a real (released or candidate) model was trained on Hass photos; the synthetic test model never saw an avocado. */}
      {p.tone !== 'none' && 'model' in outcome && (outcome.model.kind === 'candidate' || outcome.model.kind === 'released') && (
        <p className="text-xs text-muted-foreground" data-testid="hass-disclaimer">
          Estimates are trained on Hass avocados (dark-skinned when ripe). Other varieties may be judged wrongly.
        </p>
      )}
    </section>
  );
}
