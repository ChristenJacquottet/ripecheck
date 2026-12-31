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
            pathLength={1}
            className="check-cut"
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

/** GitHub's own mark. Lucide no longer ships brand icons, so it is drawn inline. */
export function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={cn("shrink-0", className)}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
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

/**
 * Mark and wordmark, set like the scanner's own header. Inside a .lockup-link the fruit tips and
 * the check is cut again on hover and focus (globals.css).
 */
export function Lockup({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <CheckPit className="lockup-mark size-9 text-lime" />
      <span className="font-display text-[1.375rem] font-semibold leading-none tracking-[-0.025em]">
        RipeCheck
      </span>
    </span>
  );
}
