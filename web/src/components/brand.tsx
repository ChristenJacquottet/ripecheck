import { useId } from 'react';
import { FlaskConical } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ModelStatus } from '@/app/useRipeCheck';
import type { AppMode } from '@/inference/outcome';

/** Check-Pit brand mark (constructed on a 100-unit grid; inherits fill via currentColor). */
export function AvocadoMark({ className }: { className?: string }) {
  const maskId = useId();
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <g fill="currentColor">
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <path fill="#fff" d="M32.86 17.83A18.33 18.33 0 0 1 67.14 17.83L79.71 50.95A31.78 31.78 0 1 1 20.29 50.95Z" />
          <path d="M11.94 42.49L40.22 70.78L84.96 4.45" fill="none" stroke="#000" strokeWidth="7" strokeLinejoin="miter" strokeMiterlimit={10} />
        </mask>
        <path mask={`url(#${maskId})`} d="M32.86 17.83A18.33 18.33 0 0 1 67.14 17.83L79.71 50.95A31.78 31.78 0 1 1 20.29 50.95Z" />
      </g>
    </svg>
  );
}

/**
 * Compact status pill for the top instrument bar: shows `No model`, `Simulated`,
 * `Unvalidated`, `On-device`, or `Checking…` while exposing model id and worker executor
 * in data attributes and tooltip.
 */
export function ModelBadge({ status, mode = 'local', tone = 'dark' }: { status: ModelStatus; mode?: AppMode; tone?: 'dark' | 'light' }) {
  const ready = status.state === 'ready';
  const label =
    status.state === 'loading'
      ? 'Checking…'
      : !ready
        ? 'No model'
        : mode === 'simulation'
          ? 'Simulated'
          : mode === 'evaluation'
            ? 'Unvalidated'
            : 'On-device';

  const title =
    status.state === 'unavailable'
      ? status.detail
      : ready
        ? `${status.modelId} ${status.version} (${status.executor})`
        : 'Checking for an installed model';

  const dotClass = ready
    ? mode === 'local'
      ? 'bg-reticle-lock'
      : 'bg-amber-300'
    : status.state === 'loading'
      ? 'bg-white/40'
      : 'bg-amber-400/90';

  return (
    <span
      data-testid="model-chip"
      data-status={status.state}
      data-executor={ready ? status.executor : undefined}
      data-model={ready ? `${status.modelId}@${status.version}` : undefined}
      title={title}
      className={cn(
        'inline-flex min-w-0 max-w-[10.5rem] shrink items-center gap-1.5 truncate rounded-full border px-2.5 py-1 text-xs font-medium tracking-wide',
        tone === 'dark'
          ? ready && mode !== 'local'
            ? 'border-amber-300/40 bg-amber-400/15 text-amber-100'
            : 'border-white/15 bg-white/10 text-white/90'
          : ready && mode !== 'local'
            ? 'border-warning-foreground/25 bg-warning text-warning-foreground'
            : 'border-border bg-card text-foreground',
      )}
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** Slim provenance strip shown whenever the app runs outside normal local mode. */
export function ModeBanner({ mode }: { mode: AppMode }) {
  return (
    <div
      role="note"
      data-testid="mode-banner"
      className="flex items-center gap-2 border-y border-amber-300/25 bg-warning px-4 py-2 text-xs text-warning-foreground"
    >
      <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 leading-snug">
        <strong className="font-semibold">{mode === 'simulation' ? 'Simulation mode.' : 'Evaluation mode.'}</strong>{' '}
        {mode === 'simulation'
          ? 'Synthetic test model — outputs are simulated, not ripeness assessments.'
          : 'Unvalidated candidate model — outputs are not ripeness assessments.'}
      </p>
    </div>
  );
}
