"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Device from "@/components/react-bits/device";
import { cn } from "@/lib/utils";

/** Screens are drawn at iPhone logical width and scaled to whatever width the device renders at. */
const SCREEN_W = 393;

function ScreenFit({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ scale: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width < 2 || height < 2) return;
      const scale = width / SCREEN_W;
      setBox({ scale, height: height / scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} aria-hidden="true" className="absolute inset-0 overflow-hidden bg-sun font-sans text-skin">
      {box ? (
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: SCREEN_W, height: box.height, transform: `scale(${box.scale})` }}
        >
          {children}
          <StatusBar />
          <span className="pointer-events-none absolute bottom-[8px] left-1/2 z-30 h-[5px] w-[138px] -translate-x-1/2 rounded-full bg-skin/45" />
        </div>
      ) : null}
    </div>
  );
}

/** Clean status bar: 9:41, signal, Wi-Fi, battery. */
function StatusBar() {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex h-[54px] items-center justify-between pl-[38px] pr-[26px] pt-[6px] text-skin">
      <span className="text-[15px] font-semibold tracking-[-0.01em] tabular-nums">9:41</span>
      <span className="flex items-center gap-[5px]">
        <svg width="16" height="11" viewBox="0 0 18 12" fill="currentColor">
          <rect x="0" y="8" width="3" height="4" rx="1" />
          <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
          <rect x="10" y="3" width="3" height="9" rx="1" />
          <rect x="15" y="0" width="3" height="12" rx="1" />
        </svg>
        <svg width="15" height="11" viewBox="0 0 17 12" fill="currentColor">
          <path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.1-1.2A10.3 10.3 0 0 0 8.5.6C5.7.6 3.2 1.7 1.4 3.5l1.1 1.2a8.6 8.6 0 0 1 6-2.4Z" />
          <path d="M8.5 6c1.3 0 2.5.5 3.4 1.3l1.1-1.2A6.7 6.7 0 0 0 8.5 4.3c-1.7 0-3.3.7-4.5 1.8l1.1 1.2A5 5 0 0 1 8.5 6Z" />
          <path d="M8.5 9.7c.6 0 1.1.2 1.5.6L8.5 11.9 7 10.3c.4-.4.9-.6 1.5-.6Z" />
        </svg>
        <svg width="24" height="12" viewBox="0 0 27 13" fill="none">
          <rect x="0.5" y="0.5" width="22" height="12" rx="3.6" stroke="currentColor" strokeOpacity="0.4" />
          <rect x="2" y="2" width="19" height="9" rx="2.2" fill="currentColor" />
          <path d="M24.5 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2Z" fill="currentColor" fillOpacity="0.45" />
        </svg>
      </span>
    </div>
  );
}

/**
 * RipeCheck's hardware phone frame: React Bits Device in deep skin-green metal,
 * holding redrawn app markup (never a screenshot of a real result).
 */
export function Phone({
  children,
  label,
  width,
  className,
  rotateX = 0,
  rotateY = 0,
  rotateZ = 0,
  float = 0,
  tilt = 0,
  interactive = false,
  shadow = 0.7,
}: {
  children: ReactNode;
  label: string;
  width: string;
  className?: string;
  rotateX?: number;
  rotateY?: number;
  rotateZ?: number;
  float?: number;
  tilt?: number;
  interactive?: boolean;
  shadow?: number;
}) {
  return (
    <div role="img" aria-label={label} className={cn("inline-flex", className)}>
      <Device
        width={width}
        finish="black"
        frameColor="#0B3D22"
        screenColor="#FFF27A"
        shadowColor="#0B3D22"
        rotateX={rotateX}
        rotateY={rotateY}
        rotateZ={rotateZ}
        float={float}
        drag={false}
        tilt={tilt}
        interactive={interactive}
        intro={false}
        shadow={shadow}
        reflection={0.45}
      >
        <ScreenFit>{children}</ScreenFit>
      </Device>
    </div>
  );
}
