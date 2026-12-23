import { useId } from 'react';
import { cn } from '@/lib/utils';

export interface Choice<T extends string> {
  value: T;
  label: string;
}

/**
 * A row of chips backed by native radio inputs: arrow keys move the selection, Tab enters
 * and leaves the group once, and screen readers announce "n of m". Replaces hand-rolled
 * role="radio" buttons, which had no arrow-key support.
 */
export function ChoiceChips<T extends string>({
  legend,
  hint,
  options,
  value,
  onChange,
  disabled = false,
  columns,
  testId,
}: {
  legend: string;
  hint?: string;
  options: Choice<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Equal-width grid instead of wrapping chips. */
  columns?: number;
  testId?: string;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled} data-testid={testId}>
      <legend className="text-xs text-muted-foreground">
        {legend}
        {hint && <span className="block">{hint}</span>}
      </legend>
      <div className={cn(columns ? 'grid gap-2' : 'flex flex-wrap gap-1.5')} style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}>
        {options.map((o) => (
          <label key={o.value} className="relative">
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="peer sr-only" />
            <span
              className={cn(
                'flex min-h-10 cursor-pointer items-center justify-center rounded-full border px-3 text-xs font-medium transition-colors',
                'text-muted-foreground hover:bg-muted',
                'peer-checked:border-primary peer-checked:bg-secondary peer-checked:text-secondary-foreground',
                'peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background',
                'peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
                columns && 'rounded-xl',
              )}
            >
              {o.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
