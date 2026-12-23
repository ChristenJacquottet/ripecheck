import { Check, FlaskConical } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ModelStatus } from '@/app/useRipeCheck';
import type { AppMode } from '@/inference/outcome';

/** Compact logo: a halved avocado. Colours come from the theme's fruit tokens. */
export function AvocadoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <path d="M32 3c9.5 0 15.5 9.6 17.4 19.7C51.6 33 58 37.6 58 46.4 58 56 47.4 62 32 62S6 56 6 46.4c0-8.8 6.4-13.4 8.6-23.7C16.5 12.6 22.5 3 32 3Z" fill="var(--skin)" />
      <path d="M32 9c7 0 11.7 7.6 13.3 16 1.6 8.3 6.7 12 6.7 19.4C52 52.3 43.3 57 32 57S12 52.3 12 44.4C12 37 17.1 33.3 18.7 25 20.3 16.6 25 9 32 9Z" fill="var(--flesh)" />
      <circle cx="32" cy="41" r="10" fill="var(--pit)" />
      <ellipse cx="28.5" cy="37.5" rx="3" ry="2.2" fill="white" opacity=".25" />
    </svg>
  );
}

/** Hero illustration: two halves, one with the pit. Decorative. */
export function AvocadoHalves({ className }: { className?: string }) {
  return (
    <svg viewBox="-8 0 256 150" aria-hidden="true" className={className}>
      <ellipse cx="120" cy="138" rx="96" ry="8" fill="var(--skin)" opacity=".12" />
      <g transform="translate(-14 0) rotate(-8 78 78)">
        <path d="M78 10c19 0 31 19 34.5 39C116 69 128 78 128 95c0 19-21 31-50 31s-50-12-50-31c0-17 12-26 15.5-46C47 29 59 10 78 10Z" fill="var(--skin)" />
        <path d="M78 20c14 0 23 15 26 31 3 16 13 23 13 38 0 15-17 25-39 25s-39-10-39-25c0-15 10-22 13-38 3-16 12-31 26-31Z" fill="var(--flesh)" />
        <path d="M78 20c14 0 23 15 26 31 3 16 13 23 13 38 0 15-17 25-39 25s-39-10-39-25c0-15 10-22 13-38 3-16 12-31 26-31Z" fill="none" stroke="var(--flesh-edge)" strokeWidth="3" opacity=".6" />
        <circle cx="78" cy="84" r="20" fill="var(--pit)" />
        <ellipse cx="71" cy="77" rx="6" ry="4" fill="white" opacity=".22" />
      </g>
      <g transform="translate(16 0) rotate(9 166 82)">
        <path d="M166 16c18 0 29 18 32.5 37C202 72 213 80 213 96c0 18-20 29-47 29s-47-11-47-29c0-16 11-24 14.5-43C137 34 148 16 166 16Z" fill="var(--skin)" />
        <path d="M166 25c13 0 21.5 14 24.5 29 3 15 12 22 12 36 0 14-16 23.5-36.5 23.5S129.5 104 129.5 90c0-14 9-21 12-36 3-15 11.5-29 24.5-29Z" fill="var(--flesh)" />
        <ellipse cx="166" cy="88" rx="19" ry="20" fill="var(--flesh-edge)" opacity=".45" />
      </g>
    </svg>
  );
}

export function ModelBadge({ status }: { status: ModelStatus }) {
  const ready = status.state === 'ready';
  return (
    <Badge
      variant="outline"
      data-testid="model-chip"
      data-executor={ready ? status.executor : undefined}
      title={status.state === 'unavailable' ? status.detail : undefined}
      className={cn('min-w-0 max-w-[16rem] shrink justify-start overflow-hidden rounded-full bg-card/70 py-1 backdrop-blur', ready ? 'border-primary/40 text-primary' : 'text-muted-foreground')}
    >
      <span className={cn('size-1.5 rounded-full', ready ? 'bg-primary' : status.state === 'loading' ? 'bg-muted-foreground/50' : 'bg-pit')} aria-hidden="true" />
      <span className="truncate">{status.state === 'loading' ? 'Model: checking…' : ready ? `Model: ${status.modelId} ${status.version}` : 'Model: unavailable'}</span>
    </Badge>
  );
}

export function ModeBanner({ mode }: { mode: AppMode }) {
  return (
    <div role="note" data-testid="mode-banner" className="flex items-start gap-3 rounded-xl border border-warning-foreground/20 bg-warning px-4 py-3 text-sm text-warning-foreground">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>
        <strong className="font-semibold">{mode === 'simulation' ? 'Simulation mode.' : 'Evaluation mode.'}</strong>{' '}
        {mode === 'simulation'
          ? 'A hand-built synthetic fixture model. Outputs are simulated and are not ripeness assessments.'
          : 'Loads an unvalidated candidate model for testing. Outputs are not ripeness assessments.'}
      </p>
    </div>
  );
}

const STEPS = ['Capture', 'Crop', 'Analyse'] as const;

export function StepIndicator({ current }: { current: 0 | 1 | 2 | 3 }) {
  return (
    <ol aria-label="Progress" className="flex items-center gap-2 text-xs">
      {STEPS.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={label} aria-current={active ? 'step' : undefined} className="flex flex-1 items-center gap-2">
            <span
              className={cn(
                'grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold transition-colors',
                done && 'border-primary bg-primary text-primary-foreground',
                active && 'border-primary bg-secondary text-secondary-foreground',
                !done && !active && 'border-border bg-card text-muted-foreground',
              )}
            >
              {done ? <Check className="size-3.5" aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn('font-medium', active ? 'text-foreground' : 'text-muted-foreground')}>{label}</span>
            {i < STEPS.length - 1 && <span className={cn('h-px flex-1', done ? 'bg-primary/60' : 'bg-border')} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}
