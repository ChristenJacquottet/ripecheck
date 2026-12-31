"use client";

import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Check, ChevronsLeftRight, X } from "lucide-react";
import { CheckPit, UnearnedPit } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { EVIDENCE, GATE, RECALL_GATE, TEST_SET } from "@/lib/facts";
import { cn } from "@/lib/utils";

/** Whole thousandths, so 0.687 against 0.687 is never a floating-point question. */
const toMilli = (value: number) => Math.round(value * 1000);
const LOW = toMilli(RECALL_GATE.ciLow);
const MEAN = toMilli(RECALL_GATE.mean);
const HIGH = toMilli(RECALL_GATE.ciHigh);
const REAL_BAR = toMilli(RECALL_GATE.threshold);
const MIN = 680;
const MAX = 720;
const TICKS = [680, 690, 700, 710, 720] as const;

const show = (milli: number) => (milli / 1000).toFixed(3);

/** A native slider's thumb stops half its width short of each end, so the drawing does too.
    --thumb is set on .gate-plot in globals.css, where the slider itself reads it. */
const at = (milli: number) => `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${(milli - MIN) / (MAX - MIN)})`;
const span = (from: number, to: number) => `calc((100% - var(--thumb)) * ${(to - from) / (MAX - MIN)})`;

/** Room a label keeps from the post, so the bar never runs through a word. */
const CLEAR = "0.625rem";
/** Starts a label at a mark, or just right of the bar if the bar is in the way. */
const rightOf = (mark: number, nudge: string, bar: number) => ({ left: `max(${at(mark)} - ${nudge}, ${at(bar)} + ${CLEAR})` });
/** Ends a label at a mark, or just left of the bar if the bar is in the way. */
const leftOf = (mark: number, nudge: string, bar: number) => ({
  right: `calc(100% - min(${at(mark)} + ${nudge}, ${at(bar)} - ${CLEAR}))`,
});

const OTHER_MISSES = GATE.failedCount - 1;

/** One of the three numbers. The key beside its name is the same mark the plot uses. */
function Reading({
  mark,
  name,
  value,
  pass,
  note,
}: {
  mark: ReactNode;
  name: string;
  value: string;
  /** Left out for the bar itself, which is neither. */
  pass?: boolean;
  note: string;
}) {
  return (
    <div className="flex flex-col px-2.5 max-[24rem]:px-1.5 first:pl-0 last:pr-0 sm:px-6">
      <dt className="flex items-center gap-1.5 whitespace-nowrap text-[0.9375rem] font-medium leading-tight max-[24rem]:gap-1 max-[24rem]:text-[0.8125rem] sm:gap-2 sm:text-[1.0625rem]">
        {mark}
        {name}
      </dt>
      <dd className="mt-1.5 font-display text-[min(1.875rem,7.4vw)] font-semibold leading-none tracking-[-0.035em] sm:max-lg:text-[2.75rem] lg:text-[clamp(1.875rem,min(4.6vw,6.2svh),3.5rem)]">
        {value}
      </dd>
      <dd
        className={cn(
          "mt-2 flex items-center gap-1 whitespace-nowrap text-[0.9375rem] font-medium leading-tight max-[24rem]:text-[0.8125rem] sm:text-[1rem]",
          pass === undefined ? "text-moss" : pass ? "text-market" : "text-fail",
        )}
      >
        {pass === undefined ? null : pass ? (
          <Check aria-hidden="true" strokeWidth={3} className="size-4 shrink-0" />
        ) : (
          <X aria-hidden="true" strokeWidth={3} className="size-4 shrink-0" />
        )}
        {note}
      </dd>
    </div>
  );
}

const DOT = "block shrink-0 rounded-full border-skin";

/** The release rule as something to handle: drag the bar across the model's real result. */
export function GateBar() {
  const id = useId();
  const reduce = useReducedMotion();
  const [bar, setBar] = useState(REAL_BAR);
  const passed = LOW >= bar;
  const moved = bar !== REAL_BAR;
  const short = Math.max(0, bar - LOW);

  return (
    <section
      id="bar"
      aria-labelledby="bar-title"
      className="fit on-skin bg-skin text-paper max-lg:pb-[calc(var(--slant)+4rem)] max-lg:pt-8 lg:pb-[calc(var(--slant)+var(--fit-pad)*0.75)] lg:pt-[calc(var(--fit-pad)*0.75)]"
    >
      <div className={CONTAINER}>
        <div className="grid items-end gap-x-16 gap-y-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <h2 id="bar-title" className="text-[min(2.5rem,9.1vw)] lg:text-[clamp(2.5rem,min(4.6vw,6.6svh),3.75rem)]">
            <span className="block">The average passed.</span> <span className="block">The model didn&rsquo;t.</span>
          </h2>
          <p className="max-w-[36rem] text-[1.125rem] leading-[1.5] text-mint">
            v1 averaged {show(MEAN)}. On just {TEST_SET.fruit} avocados, its true score could plausibly be as low
            as {show(LOW)}, and the gate reads that low end. Drag the bar to see how small a nudge flips the verdict.
          </p>
        </div>

        <div
          className="sticker mt-8 overflow-hidden text-skin lg:mt-[clamp(1rem,3.4svh,2.5rem)]"
          style={{ "--focus": "var(--color-market)" } as CSSProperties}
        >
          <div className="grid lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="p-5 sm:p-8 lg:py-[clamp(1rem,3.2svh,2rem)]">
              <dl className="grid grid-cols-3 divide-x divide-rule">
                <Reading
                  mark={<span aria-hidden="true" className={cn(DOT, "size-3 border-2 bg-card")} />}
                  name="Average"
                  value={show(MEAN)}
                  pass={MEAN >= bar}
                  note={MEAN >= bar ? "Clears" : "Misses"}
                />
                <Reading
                  mark={<span aria-hidden="true" className={cn(DOT, "size-3 border-2", passed ? "bg-market" : "bg-chili")} />}
                  name="Low end"
                  value={show(LOW)}
                  pass={passed}
                  note={passed ? "Clears" : "Misses"}
                />
                <Reading
                  mark={<span aria-hidden="true" className="h-4 w-1 shrink-0 rounded-full bg-skin" />}
                  name="The bar"
                  value={show(bar)}
                  note={moved ? "Moved" : "Set first"}
                />
              </dl>

              <div className="gate-plot relative mt-6 h-[12.5rem] select-none lg:mt-[clamp(0.75rem,2.6svh,1.75rem)]">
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
                  {/* The field. Everything right of the bar is good enough to ship. */}
                  <span className="absolute inset-x-0 top-6 h-[6.75rem] overflow-hidden rounded-xl bg-well">
                    <span className="gate-move absolute inset-y-0 right-0 bg-lime/55" style={{ left: at(bar) }} />
                  </span>
                  <span
                    className={cn(
                      "absolute right-3.5 top-[6.05rem] text-[0.875rem] font-medium max-[22rem]:hidden",
                      // Gone before the bar reaches it: sooner on a phone, where the scale is tighter.
                      bar > 709 ? "invisible" : bar > 703 && "max-sm:invisible",
                    )}
                  >
                    Good enough
                  </span>

                  {/* v1's result: the 95% interval, the part that falls short, the average, the low end. */}
                  <span
                    className="absolute top-[4.9rem] h-2.5 -translate-y-1/2 rounded-full bg-skin"
                    style={{ left: at(LOW), width: span(LOW, HIGH) }}
                  />
                  <span
                    className={cn("gate-move absolute top-[4.9rem] h-2.5 -translate-y-1/2 bg-chili", bar >= HIGH && "rounded-r-full")}
                    style={{ left: at(LOW), width: span(LOW, Math.min(bar, HIGH)), visibility: short > 0 ? "visible" : "hidden" }}
                  />
                  <span
                    className={cn(DOT, "absolute top-[4.9rem] size-5 -translate-x-1/2 -translate-y-1/2 border-[3px] bg-card")}
                    style={{ left: at(MEAN) }}
                  />
                  <span
                    className={cn(
                      DOT,
                      "absolute top-[4.9rem] size-7 -translate-x-1/2 -translate-y-1/2 border-[3px] transition-colors duration-150",
                      passed ? "bg-market" : "bg-chili",
                    )}
                    style={{ left: at(LOW) }}
                  />
                  {/* Each name sits on the side of its mark that the bar is not on. */}
                  <span
                    className="absolute top-[2.35rem] whitespace-nowrap text-[0.9375rem] font-semibold leading-tight max-[24rem]:text-[0.8125rem]"
                    style={passed ? rightOf(LOW, "0.5rem", bar) : leftOf(LOW, "0.75rem", bar)}
                  >
                    Low end
                  </span>
                  <span
                    className={cn(
                      "absolute top-[2.35rem] z-[1] whitespace-nowrap text-[0.9375rem] font-medium leading-tight max-[24rem]:text-[0.8125rem]",
                      bar > MEAN && "bg-well",
                    )}
                    style={bar <= MEAN ? rightOf(MEAN, "0.25rem", bar) : leftOf(MEAN, "0.5rem", bar)}
                  >
                    Average
                  </span>
                  <span
                    className={cn(
                      "gate-move absolute top-[6rem] z-[1] whitespace-nowrap text-[0.9375rem] font-semibold tabular-nums leading-tight text-fail max-[24rem]:text-[0.8125rem]",
                      // Backed by the field it sits on, so the dashed line stops at the words.
                      bar - MIN > 12 ? "bg-well" : "bg-[color-mix(in_srgb,var(--color-lime)_55%,var(--color-well))]",
                      short === 0 && "invisible",
                    )}
                    style={
                      bar - MIN > 12
                        ? { right: `calc(100% - ${at(bar)} + ${CLEAR})` }
                        : { left: `calc(${at(bar)} + ${CLEAR})` } // no room between the bar and the edge
                    }
                  >
                    {show(short)} short
                  </span>

                  {/* The real bar stays marked after the drawn one has moved. */}
                  <span
                    className={cn("absolute top-6 h-[6.75rem] -translate-x-1/2 border-l-2 border-dashed border-skin/70", !moved && "invisible")}
                    style={{ left: at(REAL_BAR) }}
                  />
                  {TICKS.map((tick) => (
                    <span
                      key={tick}
                      className={cn(
                        "absolute bottom-0 -translate-x-1/2 text-[0.875rem] tabular-nums",
                        tick === REAL_BAR ? "font-semibold text-skin" : "text-moss",
                      )}
                      style={{ left: at(tick) }}
                    >
                      {(tick / 1000).toFixed(2)}
                    </span>
                  ))}
                </div>

                {/* The bar itself: a post with a handle, pressed in while it is held. */}
                <div
                  aria-hidden="true"
                  className="gate-move gate-post absolute top-3 flex w-12 -translate-x-1/2 flex-col items-center"
                  style={{ left: at(bar) }}
                >
                  <span className="size-3 rounded-full bg-skin" />
                  <span className="-mt-1 h-[6.6rem] w-1.5 bg-skin" />
                  <span className="knob -mt-1 grid size-12 shrink-0 place-items-center rounded-full border-[3px] border-skin bg-lime">
                    <ChevronsLeftRight strokeWidth={2.6} className="size-5" />
                  </span>
                </div>
              </div>
            </div>

            {/* The verdict fills its own panel, so a flip is felt and not just read. */}
            <div
              className={cn(
                "flex border-skin p-5 transition-colors duration-200 motion-reduce:transition-none max-lg:border-t-2 sm:p-8 lg:border-l-2 lg:p-6",
                passed ? "bg-lime" : "bg-[#ffe1d6]",
              )}
            >
              <div className="flex w-full items-center gap-4 lg:flex-col lg:items-start lg:justify-between lg:gap-3">
                {/* Only the verdict is announced, and only when it flips. */}
                <div role="status" className="max-lg:shrink-0">
                  <motion.div
                    key={passed ? "passed" : "refused"}
                    initial={reduce ? false : { rotate: -4, scale: 0.92 }}
                    animate={{ rotate: 0, scale: 1 }}
                    transition={{ type: "spring", stiffness: 520, damping: 20 }}
                    className="origin-left max-lg:w-[7.5rem]"
                  >
                    {passed ? (
                      <CheckPit className="-ml-2.5 size-20 text-market lg:-ml-5 lg:size-[clamp(6rem,19svh,10rem)]" />
                    ) : (
                      <UnearnedPit className="-ml-2.5 size-20 text-fail lg:-ml-5 lg:size-[clamp(6rem,19svh,10rem)]" />
                    )}
                    <p className="mt-1 font-display text-[1.75rem] font-semibold leading-none tracking-[-0.03em] lg:text-[2.75rem]">
                      {passed ? "Passed" : "Refused"}
                    </p>
                  </motion.div>
                </div>
                <div className="min-w-0">
                  <p id={`${id}-note`} className="text-[1rem] leading-[1.4] max-lg:min-h-[4.25rem] lg:min-h-[4.5rem] lg:text-[1.0625rem]">
                    {passed
                      ? `${show(LOW)} ${LOW === bar ? "just meets" : "clears"} ${show(bar)}, but only because you moved the bar.`
                      : moved
                        ? `${show(LOW)} is below ${show(bar)}. ${MEAN >= bar ? "The average still clears it, which is the trap." : "So is the average."}`
                        : `${show(LOW)} is below ${show(bar)}. We set the bar before the test, so v1 stays in the lab.`}
                  </p>
                  {moved ? (
                    <button
                      type="button"
                      onClick={() => setBar(REAL_BAR)}
                      className="link inline-flex min-h-11 cursor-pointer items-center text-left font-semibold"
                    >
                      Put it back to {RECALL_GATE.threshold.toFixed(2)}
                    </button>
                  ) : (
                    <p className="flex min-h-11 items-center font-semibold">Go on, drag it.</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-8 border-t-2 border-skin px-5 pb-2.5 pt-3.5 text-[0.9375rem] leading-[1.45] text-moss sm:px-8 lg:py-2">
            <p>
              Strict macro recall, 95% interval, {TEST_SET.photos} studio photos. v1 missed {OTHER_MISSES} other tests
              too, so moving this bar would not release it.
            </p>
            <Link href={EVIDENCE.gate} className="link inline-flex min-h-11 items-center text-market lg:min-h-8">
              See the evidence
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
