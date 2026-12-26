"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Image from "next/image";
import type { StageGuideItem } from "@/lib/facts";
import { cn } from "@/lib/utils";

const SETTLE_MS = 280;

interface Props {
  stages: readonly StageGuideItem[];
  photoLabel: string;
  tipLabel: string;
  /** Section heading. On wide screens it shares a column with the stage details. */
  intro: ReactNode;
  /** The scanner's answer. It sits outside the stage panels because it never changes. */
  answer: ReactNode;
}

/**
 * One avocado, four stages. The renders share a camera position, so dragging the slider
 * blends one into the next. On release it settles on the nearest stage.
 */
export function StageSlider({ stages, photoLabel, tipLabel, intro, answer }: Props) {
  const last = stages.length - 1;
  const [value, setValue] = useState(0);
  const frame = useRef(0);
  /** The stage being headed for, so quick key presses add up instead of restarting mid-slide. */
  const aim = useRef(0);
  const active = Math.round(value);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const settleOn = (target: number) => {
    cancelAnimationFrame(frame.current);
    const to = Math.min(last, Math.max(0, target));
    aim.current = to;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(to);
      return;
    }
    const from = value;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / SETTLE_MS);
      setValue(from + (to - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const target = {
      ArrowRight: aim.current + 1,
      ArrowUp: aim.current + 1,
      PageUp: aim.current + 1,
      ArrowLeft: aim.current - 1,
      ArrowDown: aim.current - 1,
      PageDown: aim.current - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    settleOn(target);
  };

  return (
    <div className="grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-y-[clamp(1rem,3.5svh,2.5rem)]">
      <div className="lg:self-end">{intro}</div>

      <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
        <div className="relative mx-auto aspect-[5/4] w-full max-w-[42rem] lg:max-w-[min(42rem,66svh)]">
          <div className="on-paper absolute inset-0 overflow-hidden">
            {stages.map((stage, index) => (
              <Image
                key={stage.id}
                src={stage.image}
                alt={index === active ? stage.imageAlt : ""}
                aria-hidden={index !== active}
                fill
                sizes="(min-width: 1024px) 640px, 100vw"
                draggable={false}
                className="scale-[1.12] object-cover"
                style={{ opacity: index === 0 ? 1 : Math.min(1, Math.max(0, value - index + 1)) }}
              />
            ))}
          </div>
        </div>
        <p className="mt-1 text-center text-[0.875rem] text-moss">{photoLabel}</p>

        <div className="mx-auto mt-6 max-w-[38rem] lg:mt-3">
          <input
            type="range"
            className="ripeness"
            style={{ "--scale": `linear-gradient(90deg, ${stages.map((s) => s.skin).join(", ")})` } as React.CSSProperties}
            min={0}
            max={last}
            step={0.01}
            value={value}
            aria-label="Ripeness stage"
            aria-valuetext={stages[active].name}
            onChange={(event) => {
              cancelAnimationFrame(frame.current);
              const next = Number(event.target.value);
              aim.current = Math.round(next);
              setValue(next);
            }}
            onPointerUp={() => settleOn(aim.current)}
            onPointerCancel={() => settleOn(aim.current)}
            onBlur={() => settleOn(aim.current)}
            onKeyDown={onKeyDown}
          />
          {/* Pointer shortcut only: the slider already gives keyboards and screen readers every stage. */}
          <div aria-hidden="true" className="relative h-11">
            {stages.map((stage, index) => (
              <button
                key={stage.id}
                type="button"
                tabIndex={-1}
                onClick={() => settleOn(index)}
                style={index === 0 || index === last ? undefined : { left: `calc(1rem + (100% - 2rem) * ${index / last})` }}
                className={cn(
                  "absolute top-0 min-h-11 min-w-11 cursor-pointer text-[1rem] transition-colors duration-150",
                  index === 0 ? "left-0 text-left" : index === last ? "right-0 text-right" : "-translate-x-1/2",
                  index === active ? "font-semibold text-skin" : "text-moss hover:text-skin",
                )}
              >
                {stage.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="lg:self-start">
        {/* All four panels share one grid cell, so the layout never jumps between stages. */}
        <div className="grid">
          {stages.map((stage, index) => (
            <div key={stage.id} className={cn("col-start-1 row-start-1 flex flex-col", index !== active && "invisible")}>
              <h3 className="text-[clamp(2.25rem,min(3.2vw,5svh),2.75rem)]">{stage.name}</h3>
              <p className="mt-2 text-[1.125rem] leading-[1.5]">{stage.tip}</p>
              <p className="mt-1 text-[0.875rem] text-moss">{tipLabel}</p>
              <a
                href={stage.sampleUrl}
                rel="noreferrer"
                className="link mt-2 inline-flex min-h-11 items-center self-start text-[1.0625rem] text-market"
              >
                Run a drawn {stage.name.toLowerCase()} sample in the scanner
              </a>
            </div>
          ))}
        </div>
        {answer}
      </div>
    </div>
  );
}
