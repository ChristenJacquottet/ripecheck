"use client";

import { useId, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, Crop, ShieldCheck, SunDim } from "lucide-react";
import { EditorialLabel } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";
import { HOW_IT_WORKS, REFUSAL_COPY } from "@/lib/facts";
import { cn } from "@/lib/utils";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const cardBase = "sticker w-full max-w-[380px] p-5";

function Corners() {
  const corners = [
    "left-0 top-0 rounded-tl-[14px] border-b-0 border-r-0",
    "right-0 top-0 rounded-tr-[14px] border-b-0 border-l-0",
    "bottom-0 left-0 rounded-bl-[14px] border-r-0 border-t-0",
    "bottom-0 right-0 rounded-br-[14px] border-l-0 border-t-0",
  ];
  return (
    <>
      {corners.map((corner) => (
        <span
          key={corner}
          aria-hidden="true"
          className={cn("absolute z-10 size-[30px] border-[5px] border-white [filter:drop-shadow(1.5px_1.5px_0_#0B3D22)]", corner)}
        />
      ))}
    </>
  );
}

/** 01 Frame it: the square guide over an editorial stage photo. */
function FrameCard() {
  return (
    <div className={cardBase}>
      <p className="flex items-center gap-2 text-[14px] font-bold text-moss">
        <Crop className="size-4" strokeWidth={2.4} aria-hidden="true" />
        Square guide
      </p>
      <div className="relative mt-4 grid aspect-[4/3] place-items-center overflow-hidden rounded-[14px] border-2 border-skin bg-paper">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/editorial/stage-breaking.jpg"
          alt=""
          width={1024}
          height={1024}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover mix-blend-multiply"
        />
        <div className="relative aspect-square h-[84%]">
          <Corners />
        </div>
        <span className="absolute inset-x-2 bottom-2 flex justify-center">
          <EditorialLabel className="whitespace-normal text-center text-[10px]" />
        </span>
      </div>
      <p className="mt-4 text-[15px] font-semibold leading-snug">
        Only the pixels inside the square are looked at, on this device.
      </p>
    </div>
  );
}

/** 02 Quick photo check: the app's own drawn dim sample gets a retake nudge. */
function CheckCard() {
  return (
    <div className={cardBase}>
      <p className="flex items-center gap-2 text-[14px] font-bold text-moss">
        <SunDim className="size-4" strokeWidth={2.4} aria-hidden="true" />
        Photo check
      </p>
      <div className="relative mt-4 grid aspect-[4/3] place-items-center overflow-hidden rounded-[14px] border-2 border-skin bg-[#3A3326]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/samples/dim-off-centre.png"
          alt=""
          width={480}
          height={640}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="relative size-[62%]">
          <Corners />
        </div>
        <span className="micro absolute left-2 top-2 text-[10px]">Drawn sample from the app</span>
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-2 border-skin bg-chili px-3.5 py-2 text-[14px] font-bold text-skin shadow-[3px_3px_0_#0B3D22]">
          {HOW_IT_WORKS[1].hint}
        </span>
      </div>
      <ul className="mt-4 grid gap-1.5 text-[14.5px] font-semibold">
        {["Too bright \u2014 avoid glare", "Hold still"].map((hint) => (
          <li key={hint} className="flex items-center gap-2">
            <span className="grid size-5 place-items-center rounded-full border-2 border-skin bg-chili text-[11px]">
              !
            </span>
            {hint}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 03 An honest answer: the three possible outcomes, with today's highlighted. */
function AnswerCard() {
  const answers = [
    { text: "A labelled estimate", note: "needs a passed model", on: false, dashed: true },
    { text: "\u201cHard to tell\u201d", note: "when unsure", on: false, dashed: false },
    { text: `\u201c${REFUSAL_COPY.headline}\u201d`, note: "today", on: true, dashed: false },
  ];
  return (
    <div className={cardBase}>
      <p className="flex items-center gap-2 text-[14px] font-bold text-moss">
        <ShieldCheck className="size-4" strokeWidth={2.4} aria-hidden="true" />
        Possible answers
      </p>
      <ul className="mt-4 grid gap-2.5">
        {answers.map((answer) => (
          <li
            key={answer.text}
            className={cn(
              "flex items-center justify-between gap-3 rounded-[12px] border-2 border-skin px-3 py-2.5 text-[15px] font-bold",
              answer.dashed && "border-dashed",
              answer.on ? "-rotate-1 bg-sun shadow-[4px_4px_0_#0B3D22]" : "bg-white opacity-60",
            )}
          >
            <span className="flex items-center gap-2">
              {answer.on ? <Check className="size-4 shrink-0" strokeWidth={3} aria-hidden="true" /> : null}
              {answer.text}
            </span>
            <span className="shrink-0 rounded-full border-[1.5px] border-skin bg-crema px-2 py-0.5 text-[12px]">
              {answer.note}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[14px] leading-snug text-moss">{REFUSAL_COPY.body}</p>
    </div>
  );
}

const cards = [FrameCard, CheckCard, AnswerCard];

function Stage({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[24px] border-2 border-skin bg-[radial-gradient(110%_80%_at_50%_45%,#FFF7B8_0%,#FFF27A_40%,#C8E66A_100%)] shadow-[6px_6px_0_#0B3D22]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Adapted from React Bits Pro features-19: a sticky visual panel whose sticker card changes
 * as the three steps scroll past. Local assets only; no remote images.
 */
export default function Features19() {
  const id = useId();
  const reduce = useReducedMotion();
  const [active, setActive] = useState(0);

  return (
    <section
      id="how"
      aria-labelledby={`${id}-heading`}
      className="slant-r relative w-full bg-[linear-gradient(90deg,#7CC576_0%,#C8E66A_30%,#FFF27A_50%,#C8E66A_70%,#7CC576_100%)] pb-[calc(var(--slant)+6rem)] pt-[calc(var(--slant)+5rem)] lg:overflow-clip"
    >
      <div className={CONTAINER}>
        <motion.div
          initial={{ opacity: 0, y: reduce ? 0 : 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.6, ease: EASE }}
          className="max-w-3xl"
        >
          <span className="eyebrow">Quick, and all on your phone</span>
          <h2 id={`${id}-heading`} className="mt-5 text-balance text-[clamp(2.6rem,6vw,5rem)]">
            How it checks in seconds
          </h2>
          <p className="mt-4 max-w-2xl text-pretty text-[clamp(1.05rem,1.6vw,1.3rem)] leading-snug">
            Three steps, all on your device. If it can&apos;t see properly, it asks. If it can&apos;t
            know, it says so.
          </p>
        </motion.div>

        <div className="mt-12 sm:mt-16 lg:grid lg:grid-cols-12 lg:gap-10">
          <ol className="space-y-16 lg:col-span-5 lg:space-y-0">
            {HOW_IT_WORKS.map((step, index) => {
              const Card = cards[index];
              const current = index === active;
              return (
                <motion.li
                  key={step.number}
                  initial={{ opacity: 0, y: reduce ? 0 : 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-80px" }}
                  transition={{ duration: 0.6, ease: EASE }}
                  className="relative lg:min-h-[340px] lg:border-l-2 lg:border-skin/25 lg:pl-8 lg:last:min-h-[520px]"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute -left-[2px] inset-y-0 hidden w-[4px] rounded-full bg-skin transition-opacity duration-500 lg:block",
                      current ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <motion.div
                    onViewportEnter={() => setActive(index)}
                    viewport={{ margin: "-45% 0px -55% 0px" }}
                    className="lg:min-h-[340px]"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-display text-[22px] font-extrabold tabular-nums">{step.number}</span>
                      <span className="inline-flex rounded-full border-2 border-skin bg-lime px-3 py-1.5 text-[14px] font-extrabold">
                        {step.kicker}
                      </span>
                    </div>
                    <h3
                      className={cn(
                        "mt-4 text-[clamp(1.9rem,3vw,2.6rem)] transition-opacity duration-500",
                        current ? "opacity-100" : "lg:opacity-55",
                      )}
                    >
                      {step.title}
                    </h3>
                    <p
                      className={cn(
                        "mt-3 max-w-md text-pretty text-[17px] leading-relaxed transition-opacity duration-500",
                        current ? "opacity-100" : "lg:opacity-60",
                      )}
                    >
                      {step.body}
                    </p>
                  </motion.div>
                  <Stage className="mt-8 flex min-h-[380px] items-center justify-center p-5 sm:min-h-[440px] lg:hidden">
                    <div className="relative flex w-full justify-center">
                      <Card />
                    </div>
                  </Stage>
                </motion.li>
              );
            })}
          </ol>

          <div className="hidden lg:col-span-7 lg:col-start-6 lg:block">
            <div className="sticky top-28">
              <Stage className="h-[540px]">
                <div className="absolute inset-0">
                  {cards.map((Card, index) => {
                    const shown = index === active;
                    return (
                      <motion.div
                        key={index}
                        aria-hidden={!shown}
                        initial={false}
                        animate={
                          shown
                            ? { opacity: 1, y: 0, scale: 1, rotate: 0 }
                            : {
                                opacity: 0,
                                y: reduce ? 0 : index < active ? -16 : 16,
                                scale: reduce ? 1 : 0.98,
                                rotate: reduce ? 0 : index % 2 ? 2 : -2,
                              }
                        }
                        transition={{ duration: reduce ? 0 : 0.55, ease: EASE }}
                        className={cn(
                          "absolute inset-0 flex items-center justify-center p-8",
                          !shown && "pointer-events-none",
                        )}
                      >
                        <Card />
                      </motion.div>
                    );
                  })}
                </div>
              </Stage>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
