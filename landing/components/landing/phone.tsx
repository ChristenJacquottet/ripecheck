import type { ReactNode } from "react";
import Device from "@/components/react-bits/device";
import { cn } from "@/lib/utils";

/** Share of the Device body that is screen, from its own frame and bezel sizes. */
const SCREEN_SHARE = 0.922;

function StatusBar() {
  return (
    <div className="absolute inset-x-0 top-0 flex h-[3.375rem] items-center justify-between pl-10 pr-8 pt-1.5 text-white">
      <span className="text-[0.9375rem] font-semibold tabular-nums">9:41</span>
      <span className="flex items-center gap-1.5">
        <svg width="17" height="11" viewBox="0 0 18 12" fill="currentColor">
          <rect y="8" width="3" height="4" rx="1" />
          <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
          <rect x="10" y="3" width="3" height="9" rx="1" />
          <rect x="15" width="3" height="12" rx="1" />
        </svg>
        <svg width="25" height="12" viewBox="0 0 27 13" fill="none">
          <rect x="0.5" y="0.5" width="22" height="12" rx="3.6" stroke="currentColor" strokeOpacity="0.45" />
          <rect x="2" y="2" width="19" height="9" rx="2.2" fill="currentColor" />
          <path d="M24.5 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2Z" fill="currentColor" fillOpacity="0.5" />
        </svg>
      </span>
    </div>
  );
}

/**
 * React Bits Pro Device around a live screen. The screen is laid out at iPhone width (393px) and
 * scaled by --s, which each breakpoint sets, so it renders on the server without measuring.
 * Device handles the pointer tilt, the drag, the idle sway and reduced motion itself.
 */
export function Phone({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  return (
    <div role="img" aria-label={label} className={cn("inline-flex", className)}>
      <Device
        width={`calc(393px * var(--s) / ${SCREEN_SHARE})`}
        finish="black"
        screenColor="#0B100B"
        shadowColor="#0B3D22"
        rotateX={5}
        rotateY={-20}
        rotateZ={3}
        tilt={12}
        float={0.9}
        reflection={0.7}
      >
        <div
          aria-hidden="true"
          className="absolute left-0 top-0 h-[calc(100%/var(--s))] w-[393px] origin-top-left scale-[var(--s)] overflow-hidden"
        >
          {children}
          <StatusBar />
        </div>
      </Device>
    </div>
  );
}
