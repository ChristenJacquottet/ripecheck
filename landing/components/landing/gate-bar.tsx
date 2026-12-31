"use client";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { ChevronsLeftRight } from "lucide-react";
import { CheckPit, UnearnedPit } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { EVIDENCE, GATE, RECALL_GATE } from "@/lib/facts";
import { cn } from "@/lib/utils";

/** Whole thousandths, so 0.687 against 0.687 is never a floating-point question. */
const toMilli = (value: number) => Math.round(value * 1000);
const LOW = toMilli(RECALL_GATE.ciLow);
const MEAN = toMilli(RECALL_GATE.mean);
const HIGH = toMilli(RECALL_GATE.ciHigh);
const REAL_BAR = toMilli(RECALL_GATE.threshold);
const MIN = 660;
const MAX = 740;
const TICKS = [660, 680, 700, 720, 740] as const;

const show = (milli: number) => (milli / 1000).toFixed(3);

/** A native slider's thumb stops half its width short of each end, so the drawing does too. */
const THUMB = "2.75rem";
const at = (milli: number) => `calc(${THUMB} / 2 + (100% - ${THUMB}) * ${(milli - MIN) / (MAX - MIN)})`;
const span = (from: number, to: number) => `calc((100% - ${THUMB}) * ${(to - from) / (MAX - MIN)})`;

const OTHER_MISSES = GATE.failedCount - 1;

/** The release rule as something to handle: drag the bar across the model's real result. */
export function GateBar() {
  const id = useId();
  const reduce = useReducedMotion();
  const [bar, setBar] = useState(REAL_BAR);
  const passed = LOW >= bar;
  const moved = bar !== REAL_BAR;
  const short = Math.max(0, Math.min(bar, HIGH) - LOW);

  return (
    <section
      id="bar"
      aria-labelledby="bar-title"
      className="fit on-skin bg-skin text-paper max-lg:pb-[calc(var(--slant)+4rem)] max-lg:pt-8 lg:pb-[calc(var(--slant)+var(--fit-pad))]"
    >
      <div className={cn(CONTAINER, "grid items-center gap-x-16 gap-y-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]")}>
        <div>
          <h2 id="bar-title" className="text-[clamp(2.5rem,min(4.6vw,7.4svh),3.75rem)]">
            The average passed. The model didn&rsquo;t.
          </h2>
          <p className="mt-5 max-w-[34rem] text-[1.125rem] leading-[1.5] text-mint">
            Before the test, we set the bar at {RECALL_GATE.threshold.toFixed(2)}. The model averaged{" "}
            {show(MEAN)}. But it saw only 201 avocados, so its true score could plausibly be as low as{" "}
            {show(LOW)}, and the low end is what has to clear the bar.
          </p>
          <p className="mt-4 max-w-[34rem] text-[1.125rem] leading-[1.5] text-mint">
            Drag the bar to see how small a nudge would have changed the answer. That is why it was
            fixed first.
          </p>
          <Link href={EVIDENCE.gate} className="link mt-4 inline-flex min-h-11 items-center text-[1.0625rem]">
            See where these numbers come from
          </Link>
        </div>

        <div className="sticker p-5 text-skin sm:p-6" style={{ "--focus": "var(--color-market)" } as React.CSSProperties}>
          {/* Only the verdict is announced, and only when it flips. */}
          <div role="status" className="min-h-[4.75rem]">
            <motion.div
              key={passed ? "passed" : "refused"}
              initial={reduce ? false : { rotate: -2, scale: 0.96 }}
              animate={{ rotate: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 520, damping: 24 }}
              className="flex origin-left items-center gap-3"
            >
              {passed ? (
                <CheckPit className="-ml-2 size-[4.75rem] text-market" />
              ) : (
                <UnearnedPit className="-ml-2 size-[4.75rem] text-fail" />
              )}
              <p>
                <span className="block font-display text-[clamp(2rem,4vw,2.75rem)] font-semibold leading-none tracking-[-0.03em]">
                  {passed ? "Passed" : "Refused"}
                  <span className="sr-only">: </span>
                </span>
                <span className={cn("mt-1.5 block text-[1.0625rem] font-medium", passed ? "text-market" : "text-fail")}>
                  {passed ? "Lower bound clears gate" : "Lower bound below gate"}
                </span>
              </p>
            </motion.div>
          </div>

          <div className="relative mt-4 h-[13.5rem] select-none">
            <input
              id={`${id}-bar`}
              type="range"
              className="gate-input peer z-10"
              min={MIN}
              max={MAX}
              step={1}
              value={bar}
              aria-label="Release bar"
              aria-valuetext={show(bar)}
              aria-describedby={`${id}-note`}
              onChange={(event) => setBar(Number(event.target.value))}
            />

            <div aria-hidden="true" className="contents">
              {/* Everything right of the bar is good enough. The whole result has to fit in it. */}
              <span
                className="absolute right-0 top-9 h-[7.75rem] rounded-r-lg bg-lime/35"
                style={{ left: at(bar) }}
              />
              {/* The model's result: 95% interval, the part that falls short, and the average. */}
              <span
                className="absolute top-[4.25rem] h-9 rounded-md border-2 border-skin bg-lime"
                style={{ left: at(LOW), width: span(LOW, HIGH) }}
              />
              <span
                className={cn("absolute top-[4.25rem] h-9 rounded-l-md border-2 border-skin bg-chili", bar < HIGH ? "border-r-0" : "rounded-r-md")}
                style={{ left: at(LOW), width: span(LOW, LOW + short), visibility: short > 0 ? "visible" : "hidden" }}
              />
              <span className="absolute top-[4.25rem] h-9 w-0.5 -translate-x-1/2 bg-skin" style={{ left: at(MEAN) }} />
              {/* The real bar stays marked after the drawn one has moved. */}
              <span
                className={cn("absolute top-[4.25rem] h-9 border-l-2 border-dashed border-skin", !moved && "invisible")}
                style={{ left: at(REAL_BAR) }}
              />
              {/* Each label sits on the side of its value that the bar is not on. */}
              <span
                className="absolute top-[2.75rem] whitespace-nowrap text-[0.875rem] leading-tight"
                style={passed ? { left: `calc(${at(LOW)} + 0.375rem)` } : { right: `calc(100% - ${at(LOW)})` }}
              >
                low end <strong className="font-semibold tabular-nums">{show(LOW)}</strong>
              </span>
              <span
                className="absolute top-[6.9rem] whitespace-nowrap text-[0.875rem] leading-tight"
                style={bar <= MEAN ? { left: `calc(${at(MEAN)} + 0.375rem)` } : { right: `calc(100% - ${at(MEAN)})` }}
              >
                average <strong className="font-semibold tabular-nums">{show(MEAN)}</strong>
              </span>

              {/* Scale */}
              <span className="absolute inset-x-0 top-[10.75rem] h-0.5 rounded-full bg-skin/25" />
              {TICKS.map((tick) => (
                <span
                  key={tick}
                  className="absolute bottom-0 -translate-x-1/2 text-[0.8125rem] tabular-nums text-moss"
                  style={{ left: at(tick) }}
                >
                  {(tick / 1000).toFixed(2)}
                </span>
              ))}
            </div>

            {/* The bar itself: flag, post and handle. */}
            <div
              aria-hidden="true"
              className="absolute inset-y-0 flex w-11 -translate-x-1/2 flex-col items-center rounded-lg peer-focus-visible:[&>.knob]:outline-3 peer-focus-visible:[&>.knob]:outline-offset-3 peer-focus-visible:[&>.knob]:outline-market"
              style={{ left: at(bar) }}
            >
              <span className="grid h-9 shrink-0 place-items-center rounded-lg bg-skin px-2.5 text-[1rem] font-semibold tabular-nums text-paper">
                {show(bar)}
              </span>
              <span className="h-[6.4rem] w-1 shrink-0 bg-skin" />
              <span className="knob grid size-11 shrink-0 place-items-center rounded-full border-[3px] border-skin bg-lime">
                <ChevronsLeftRight strokeWidth={2.6} className="size-5" />
              </span>
            </div>
          </div>

          <div id={`${id}-note`} className="mt-4 min-h-[4.5rem] text-[1rem] leading-[1.45] sm:min-h-[3rem]">
            {moved ? (
              passed ? (
                <p>
                  {show(LOW)} {LOW === bar ? "just meets" : "clears"} {show(bar)}, but only because you moved the bar.
                </p>
              ) : (
                <p>
                  {show(LOW)} is below {show(bar)}.{" "}
                  {MEAN >= bar ? "The average still clears it, which is the trap." : "So is the average."}
                </p>
              )
            ) : (
              <p>
                {show(LOW)} is below {show(bar)}. This is the real bar, set before the test.
              </p>
            )}
            <button
              type="button"
              onClick={() => setBar(REAL_BAR)}
              className={cn("link inline-flex min-h-11 cursor-pointer items-center text-market", !moved && "invisible")}
            >
              Put it back to {RECALL_GATE.threshold.toFixed(2)}
            </button>
          </div>
          <p className="mt-2 border-t border-rule pt-3 text-[0.875rem] leading-[1.45] text-moss">
            Strict macro recall with its 95% interval, on studio photos. It is one of{" "}
            {GATE.totalCount} tests. Moving this bar would not release the model: it missed{" "}
            {OTHER_MISSES} others.
          </p>
        </div>
      </div>
    </section>
  );
}
