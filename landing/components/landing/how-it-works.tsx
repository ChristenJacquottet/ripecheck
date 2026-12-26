"use client";

import { useRef, useState, type ReactNode } from "react";
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { Check } from "lucide-react";
import { WholeFruit } from "@/components/landing/mark";
import { Brackets } from "@/components/landing/screens";
import { CONTAINER } from "@/lib/layout";
import { HOW_IT_WORKS, REFUSAL_COPY } from "@/lib/facts";
import { cn } from "@/lib/utils";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface CardProps {
  /** True while this card is the one on show, so its small animation replays each time. */
  shown: boolean;
}

function Viewfinder({ children }: { children: ReactNode }) {
  return (
    <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-2xl bg-chrome">{children}</div>
  );
}

/** Step 1: the square guide closes in on the fruit and locks. */
function FrameCard({ shown }: CardProps) {
  const reduce = useReducedMotion();
  return (
    <Viewfinder>
      <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(60%_70%_at_50%_50%,#31552f_0%,transparent_100%)]" />
      <span className="relative grid aspect-square h-[82%] place-items-center">
        <motion.span
          className="absolute inset-0"
          initial={false}
          animate={{ scale: shown || reduce ? 1 : 1.18 }}
          transition={{ duration: reduce ? 0 : 0.8, delay: shown ? 0.2 : 0, ease: EASE }}
        >
          <Brackets />
        </motion.span>
        <WholeFruit className="size-[84%] text-lime" />
      </span>
    </Viewfinder>
  );
}

/** Step 2: the same view with the light gone, and the scanner's own words for it. */
function CheckCard({ shown }: CardProps) {
  const reduce = useReducedMotion();
  const [first, ...others] = HOW_IT_WORKS[1].hints;
  return (
    <>
      <Viewfinder>
        <span className="relative grid aspect-square h-[82%] place-items-center opacity-25">
          <Brackets className="border-white" />
          <WholeFruit className="size-[84%] text-leaf" />
        </span>
        <motion.span
          initial={false}
          animate={{ y: shown || reduce ? 0 : 12, opacity: shown || reduce ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : 0.45, delay: shown ? 0.3 : 0, ease: EASE }}
          className="absolute inset-x-0 bottom-5 mx-auto w-fit whitespace-nowrap rounded-full border-2 border-skin bg-chili px-4 py-2 text-[0.9375rem] font-semibold"
        >
          {first}
        </motion.span>
      </Viewfinder>
      <ul className="mt-4 flex flex-wrap gap-2">
        {others.map((hint) => (
          <li key={hint} className="rounded-full border-2 border-skin px-3.5 py-1.5 text-[0.9375rem] font-medium">
            {hint}
          </li>
        ))}
      </ul>
    </>
  );
}

const ANSWERS = [
  { text: "A labelled estimate", note: "Needs a model that passes" },
  { text: "Hard to tell", note: "When that model is unsure" },
  { text: REFUSAL_COPY.headline, note: "Today, every time" },
] as const;

/** Step 3: every answer the scanner can give. Only the last one is possible today. */
function AnswerCard({ shown }: CardProps) {
  const reduce = useReducedMotion();
  return (
    <ul className="grid gap-3">
      {ANSWERS.map((answer, index) => {
        const today = index === ANSWERS.length - 1;
        return (
          <motion.li
            key={answer.text}
            initial={false}
            animate={{ rotate: today && shown && !reduce ? -1.5 : 0 }}
            transition={{ duration: reduce ? 0 : 0.5, delay: 0.25, ease: EASE }}
            className={cn(
              "flex items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3.5",
              today ? "border-skin bg-sun shadow-[4px_4px_0_var(--color-skin)]" : "border-dashed border-moss text-moss",
            )}
          >
            <span>
              <span className="block font-display text-[1.25rem] font-semibold leading-tight tracking-[-0.02em]">
                {answer.text}
              </span>
              <span className="text-[0.9375rem]">{answer.note}</span>
            </span>
            {today ? <Check aria-hidden="true" strokeWidth={3} className="size-5 shrink-0" /> : null}
          </motion.li>
        );
      })}
    </ul>
  );
}

const CARDS = [FrameCard, CheckCard, AnswerCard];

function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[1.75rem] border-2 border-skin bg-[radial-gradient(110%_80%_at_50%_45%,#fff7b8_0%,#fff27a_40%,#c8e66a_100%)] shadow-[6px_6px_0_var(--color-skin)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Three real steps in one window. On a laptop the section holds still while scrolling moves
 * through the steps and swaps the card (after React Bits Pro features-19). On phones and very
 * short windows each step simply carries its own panel.
 */
export function HowItWorks() {
  const reduce = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const { scrollYProgress } = useScroll({ target: track, offset: ["start start", "end end"] });

  useMotionValueEvent(scrollYProgress, "change", (progress) => {
    setActive(Math.min(CARDS.length - 1, Math.max(0, Math.floor(progress * CARDS.length))));
  });

  return (
    <section
      aria-labelledby="how-title"
      className="slant-r glow pb-[calc(var(--slant)+4rem)] pt-[calc(var(--slant)+4rem)] pin:pb-[var(--slant)] pin:pt-[var(--slant)]"
    >
      <div ref={track} id="how" className="pin:h-[calc(200svh-4rem)]">
        <div data-pin className="pin:sticky pin:top-16 pin:flex pin:h-[calc(100svh-4rem)] pin:items-center">
          <div className={cn(CONTAINER, "pin:grid pin:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] pin:items-center pin:gap-16")}>
            <div>
              <h2 id="how-title" className="text-[clamp(2.75rem,min(5.4vw,9svh),4.5rem)] tracking-[-0.035em]">
                How it checks
              </h2>
              <p className="mt-3 max-w-[30rem] text-[1.125rem] leading-[1.45]">
                Three steps, all on your device. If it can&rsquo;t see properly, it asks. If it
                can&rsquo;t know, it says so.
              </p>

              <ol className="mt-10 grid gap-12 pin:mt-[clamp(1.25rem,4svh,2.5rem)] pin:gap-0">
                {HOW_IT_WORKS.map((step, index) => {
                  const Card = CARDS[index];
                  return (
                    <li key={step.title} className="relative pin:py-[clamp(0.5rem,1.7svh,1.25rem)] pin:pl-20">
                      <span aria-hidden="true" className="absolute inset-y-0 left-0 hidden w-1 bg-skin/20 pin:block">
                        <motion.span
                          className="absolute inset-0 origin-top bg-skin"
                          initial={false}
                          animate={{ scaleY: index <= active ? 1 : 0 }}
                          transition={{ duration: reduce ? 0 : 0.5, ease: EASE }}
                        />
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-11 place-items-center rounded-full border-2 border-skin bg-skin font-display text-[1.25rem] font-semibold text-paper transition-colors duration-300 pin:absolute pin:left-6",
                          index !== active && "pin:bg-transparent pin:text-skin",
                        )}
                      >
                        {index + 1}
                      </span>
                      <h3 className="mt-4 text-[clamp(1.75rem,min(2.4vw,4svh),2.125rem)] pin:mt-0">{step.title}</h3>
                      <p className="mt-2 max-w-[27rem] text-[1.0625rem] leading-[1.5] pin:mt-1">{step.body}</p>
                      <Panel className="mt-6 grid place-items-center p-5 sm:p-10 pin:hidden">
                        <div className="sticker w-full max-w-[25rem] p-5">
                          <Card shown />
                        </div>
                      </Panel>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div aria-hidden="true" className="hidden pin:block">
              <Panel className="h-[min(35rem,calc(100svh-9rem))]">
                {CARDS.map((Card, index) => {
                  const shown = index === active;
                  return (
                    <motion.div
                      key={HOW_IT_WORKS[index].title}
                      data-card
                      initial={false}
                      animate={
                        shown
                          ? { opacity: 1, y: 0, rotate: 0 }
                          : {
                              opacity: 0,
                              y: reduce ? 0 : index < active ? -28 : 28,
                              rotate: reduce ? 0 : index < active ? -3 : 3,
                            }
                      }
                      transition={{ duration: reduce ? 0 : 0.55, ease: EASE }}
                      className={cn("absolute inset-0 grid place-items-center p-8", !shown && "pointer-events-none")}
                    >
                      <div className="sticker w-full max-w-[28rem] p-5">
                        <Card shown={shown} />
                      </div>
                    </motion.div>
                  );
                })}
              </Panel>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
