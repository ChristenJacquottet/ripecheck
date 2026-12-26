import { useId } from "react";
import { cn } from "@/lib/utils";

const FRUIT =
  "M32.86 17.83A18.33 18.33 0 0 1 67.14 17.83L79.71 50.95A31.78 31.78 0 1 1 20.29 50.95Z";
const CHECK = "M11.94 42.49L40.22 70.78L84.96 4.45";

/** Check-Pit: the exact constructed mark from references/logo/03-check-pit.svg. */
export function CheckPit({ className }: { className?: string }) {
  const maskId = useId();
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={cn("shrink-0", className)}>
      <g fill="currentColor">
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <path fill="#fff" d={FRUIT} />
          <path
            d={CHECK}
            fill="none"
            stroke="#000"
            strokeWidth="7"
            strokeLinejoin="miter"
            strokeMiterlimit={10}
          />
        </mask>
        <path mask={`url(#${maskId})`} d={FRUIT} />
      </g>
    </svg>
  );
}

/**
 * A check that was not earned: the same fruit, uncut and dashed. Used only as a "failed"
 * marker beside the word, never as the brand mark.
 */
export function UnearnedPit({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={cn("shrink-0", className)}>
      <path
        d={FRUIT}
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
        strokeDasharray="9 7"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The mark's fruit before the cut: a plain silhouette for "an avocado goes here". */
export function WholeFruit({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={cn("shrink-0", className)}>
      <path d={FRUIT} fill="currentColor" />
    </svg>
  );
}

/** App icon tile, in the proportions of app/icon.svg and the iOS icon. */
export function AppIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center rounded-[22%] bg-market text-lime", className)}
    >
      <CheckPit className="size-[66%]" />
    </span>
  );
}

/** Mark and wordmark, set like the scanner's own header. */
export function Lockup({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <CheckPit className="size-9 text-lime" />
      <span className="font-display text-[1.375rem] font-semibold leading-none tracking-[-0.025em]">
        RipeCheck
      </span>
    </span>
  );
}
