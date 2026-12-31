"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Lightbulb, MessageCircleQuestion, Move, type LucideIcon } from "lucide-react";
import { UnearnedPit, WholeFruit } from "@/components/landing/mark";
import { Brackets } from "@/components/landing/screens";
import { CONTAINER } from "@/lib/layout";
import { HOW_IT_WORKS } from "@/lib/facts";
import { cn } from "@/lib/utils";

const CHIP_TONE = {
  busy: "border-white/25 bg-chrome text-white",
  good: "border-skin bg-lime text-skin",
  warn: "border-skin bg-chili text-skin",
  hold: "border-skin bg-sun text-skin",
} as const;

/** What the scanner says, over its own picture. Announced, because pressing the picture changes it. */
function Chip({ tone, children }: { tone: keyof typeof CHIP_TONE; children: ReactNode }) {
  return (
    <span
      role="status"
      className={cn(
        "pointer-events-none absolute inset-x-2 bottom-2.5 mx-auto w-fit rounded-2xl border-2 px-2.5 py-1 text-balance text-center text-[0.8125rem] font-semibold leading-tight transition-colors duration-200 motion-reduce:transition-none lg:bottom-4 lg:rounded-full lg:px-4 lg:py-1.5 lg:text-[0.9375rem]",
        CHIP_TONE[tone],
      )}
    >
      {children}
    </span>
  );
}

/** The small sign that a picture can be pressed. The whole picture is the target. */
function Hint({ icon: Icon, on = false }: { icon: LucideIcon; on?: boolean }) {
  return (
    <span
      data-hint
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full border-2 transition-colors duration-200 motion-reduce:transition-none sm:right-3 sm:top-3 sm:size-9 lg:size-10",
        on ? "border-skin bg-lime text-skin" : "border-white/45 bg-chrome/70 text-white group-hover:border-lime group-hover:text-lime",
      )}
    >
      <Icon strokeWidth={2.4} className="size-3.5 sm:size-[1.125rem]" />
    </span>
  );
}

const SCENE = "group relative w-[8.5rem] shrink-0 overflow-hidden bg-chrome sm:w-64 lg:aspect-[4/3] lg:max-h-[33svh] lg:w-auto";
const PRESS = "absolute inset-0 z-10 size-full cursor-pointer focus-visible:-outline-offset-4";
/** Every fruit sits in the same square, lifted a little to leave room for the chip. */
const SQUARE = "relative grid aspect-square w-[48%] -translate-y-[1.375rem] place-items-center sm:w-[33%] sm:-translate-y-3 lg:h-[62%] lg:w-auto";
const SPOTS = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 0, y: 0 },
] as const;

/** Step 1: move the fruit and the square follows it, a beat behind, as auto-framing does. */
function FrameScene() {
  const reduce = useReducedMotion();
  const square = useRef<HTMLSpanElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const spot = useRef(0);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const [locked, setLocked] = useState(true);

  useEffect(() => () => clearTimeout(settle.current), []);

  /**
   * Position as a share of the room around the square, from -1 to 1. The room is measured, so the
   * brackets never end up behind the chip, the step number or the hint, whatever the picture's size.
   */
  const moveTo = (button: HTMLElement, x: number, y: number) => {
    const home = square.current?.getBoundingClientRect();
    const chip = button.parentElement?.querySelector("[role=status]")?.getBoundingClientRect();
    const hint = button.parentElement?.querySelector("[data-hint]")?.getBoundingClientRect();
    if (!home || !chip || !hint) return;
    const scene = button.getBoundingClientRect();
    const share = (value: number) => Math.min(1, Math.max(-1, value));
    const gap = 4;
    const up = Math.max(0, home.top - scene.top - gap);
    const down = Math.max(0, chip.top - home.bottom - gap);
    const dy = share(y) * (y < 0 ? up : down);
    // The number and the hint mirror each other in the top corners: beside them, stay between them.
    const beside = home.top + dy < hint.bottom + 1;
    const side = Math.max(0, (beside ? hint.left : scene.right) - home.right - gap);
    setAt({ x: share(x) * side, y: dy });
    setLocked(false);
    clearTimeout(settle.current);
    settle.current = setTimeout(() => setLocked(true), reduce ? 0 : 420);
  };

  const follow = (event: PointerEvent<HTMLButtonElement>) => {
    if (reduce || event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    moveTo(
      event.currentTarget,
      ((event.clientX - box.left) / box.width - 0.5) * 3,
      ((event.clientY - box.top) / box.height - 0.5) * 3,
    );
  };

  return (
    <div className={cn(SCENE, "grid place-items-center")}>
      <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(70%_70%_at_50%_45%,#31552f_0%,transparent_100%)]" />
      <span ref={square} aria-hidden="true" className={SQUARE}>
        <motion.span
          className="absolute inset-0"
          initial={false}
          animate={{ ...at, scale: locked ? 1 : 1.14 }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 170, damping: 17 }}
        >
          <Brackets
            className={cn("size-6 transition-colors duration-200 motion-reduce:transition-none lg:size-9", !locked && "border-white/60")}
          />
        </motion.span>
        <motion.span
          className="grid size-[80%]"
          initial={false}
          animate={at}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 32 }}
        >
          <WholeFruit className="size-full text-lime" />
        </motion.span>
      </span>
      <Chip tone={locked ? "good" : "busy"}>{locked ? HOW_IT_WORKS[0].chip : "Finding it…"}</Chip>
      <Hint icon={Move} />
      <button
        type="button"
        aria-label="Move the avocado"
        className={PRESS}
        onPointerMove={follow}
        onPointerLeave={(event) => {
          if (!reduce && event.pointerType === "mouse") moveTo(event.currentTarget, 0, 0);
        }}
        onClick={(event) => {
          // A mouse is already steering the fruit, so only taps and keys step through the spots.
          if (!reduce && event.detail > 0 && (event.nativeEvent as unknown as globalThis.PointerEvent).pointerType === "mouse") return;
          const next = SPOTS[spot.current % SPOTS.length];
          spot.current += 1;
          moveTo(event.currentTarget, next.x, next.y);
        }}
      />
    </div>
  );
}

/** Step 2: a light switch. In the dark the scanner asks for more light, in its own words. */
function LightScene() {
  const [lit, setLit] = useState(false);
  return (
    <div className={cn(SCENE, "grid place-items-center")}>
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0 bg-[radial-gradient(75%_75%_at_50%_40%,#fff7b8_0%,#a5b45c_45%,#31552f_100%)] transition-opacity duration-300 motion-reduce:transition-none",
          !lit && "opacity-0",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(SQUARE, "transition-opacity duration-300 motion-reduce:transition-none", !lit && "opacity-30")}
      >
        <Brackets className={cn("size-6 lg:size-9", lit ? "border-skin" : "border-white")} />
        <WholeFruit className={cn("size-[80%]", lit ? "text-market" : "text-leaf")} />
      </span>
      <Chip tone={lit ? "good" : "warn"}>{lit ? "Good light" : HOW_IT_WORKS[1].chip}</Chip>
      <Hint icon={Lightbulb} on={lit} />
      <button type="button" role="switch" aria-checked={lit} aria-label="Light" className={PRESS} onClick={() => setLit(!lit)} />
    </div>
  );
}

const REFUSALS = [HOW_IT_WORKS[2].chip, "Still not guessing", "Not until one passes"] as const;

/** Step 3: ask as often as you like. It shakes its head and the answer does not become a guess. */
function AnswerScene() {
  const reduce = useReducedMotion();
  const [asked, setAsked] = useState(0);
  return (
    <div className={cn(SCENE, "grid place-items-center bg-skin")}>
      <motion.span
        key={asked}
        aria-hidden="true"
        className={SQUARE}
        initial={false}
        animate={asked > 0 && !reduce ? { x: [0, -11, 10, -7, 5, 0], rotate: [0, -5, 5, -3, 2, 0] } : undefined}
        transition={{ duration: 0.5, ease: "easeOut" }}
      >
        <UnearnedPit className="absolute inset-0 size-full text-lime" />
        <span className="font-display text-[1.75rem] font-semibold leading-none text-lime sm:text-[2.25rem] lg:text-[3.25rem]">?</span>
      </motion.span>
      <Chip tone="hold">{REFUSALS[asked % REFUSALS.length]}</Chip>
      <Hint icon={MessageCircleQuestion} />
      <button type="button" aria-label="Ask if it is ripe" className={PRESS} onClick={() => setAsked(asked + 1)} />
    </div>
  );
}

const SCENES = [FrameScene, LightScene, AnswerScene];

/**
 * Three checks, all on screen at once: three rows that fit one phone screen, three columns on a
 * laptop. Each picture is a working miniature of what the scanner does at that step.
 */
export function HowItWorks() {
  return (
    <section
      id="how"
      aria-labelledby="how-title"
      className="fit slant-r glow pb-[calc(var(--slant)+3rem)] pt-[calc(var(--slant)+2rem)] lg:pb-[calc(var(--slant)+var(--fit-pad))] lg:pt-[calc(var(--slant)+var(--fit-pad))]"
    >
      <div className={CONTAINER}>
        <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-3">
          <h2 id="how-title" className="text-[clamp(2.75rem,min(5.4vw,9svh),4.5rem)] tracking-[-0.035em]">
            How it checks
          </h2>
          <p className="text-[1.125rem] font-medium leading-[1.45] lg:pb-2">
            All on your phone. Try each one.
          </p>
        </div>

        <ol className="mt-5 grid gap-4 lg:mt-[clamp(1.25rem,4svh,2.75rem)] lg:grid-cols-3 lg:gap-6">
          {HOW_IT_WORKS.map((step, index) => {
            const Scene = SCENES[index];
            return (
              <li key={step.title} className="sticker relative flex min-h-[9.25rem] overflow-hidden bg-skin lg:flex-col">
                <Scene />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1.5 top-1.5 z-10 grid size-7 place-items-center rounded-full bg-lime font-display text-[1rem] font-semibold leading-none sm:left-3 sm:top-3 sm:size-9 sm:text-[1.25rem] lg:size-10"
                >
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col justify-center border-skin bg-card p-4 max-lg:border-l-2 sm:p-6 lg:justify-start lg:border-t-2 lg:px-6 lg:pb-[clamp(1rem,3svh,1.75rem)] lg:pt-[clamp(0.875rem,2.5svh,1.375rem)]">
                  <h3 className="text-[1.3125rem] leading-[1.1] sm:text-[1.75rem] lg:text-[clamp(1.375rem,1.8vw,1.625rem)]">{step.title}</h3>
                  <p className="mt-1.5 text-[1rem] leading-[1.4] text-moss lg:text-[1.0625rem] lg:leading-[1.5]">{step.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
