"use client";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Plus } from "lucide-react";
import { CONTAINER } from "@/lib/layout";
import { FAQ_ITEMS } from "@/lib/facts";
import { cn } from "@/lib/utils";

/**
 * Five plain answers as cards that spring open one at a time (after React Bits Pro faq-1).
 * Closed answers stay in the HTML, inert, so nothing depends on opening them to exist.
 */
export function Questions() {
  const id = useId();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section
      id="questions"
      aria-labelledby="questions-title"
      className="fit slant-r bg-sun pb-20 pt-[calc(var(--slant)+4rem)] lg:pb-[var(--fit-pad)] lg:pt-[calc(var(--slant)+var(--fit-pad))]"
    >
      <div className={cn(CONTAINER, "grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]")}>
        <div>
          <h2 id="questions-title" className="text-[clamp(2.5rem,min(5vw,8svh),4rem)]">
            Straight answers
          </h2>
          <p className="mt-4 text-[1.125rem] leading-[1.45]">What works today and what comes next.</p>
        </div>
        <ul className="grid gap-3.5 lg:gap-3">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = open === index;
            return (
              <li
                key={item.q}
                className={cn(
                  "overflow-hidden rounded-[1.25rem] border-2 border-skin bg-card transition-shadow duration-300",
                  isOpen ? "shadow-[6px_6px_0_var(--color-skin)]" : "shadow-[3px_3px_0_var(--color-skin)]",
                )}
              >
                <h3 className="font-sans text-[1.125rem] tracking-[-0.01em] sm:text-[1.1875rem]">
                  <button
                    id={`${id}-q${index}`}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`${id}-a${index}`}
                    onClick={() => setOpen(isOpen ? null : index)}
                    className="flex min-h-16 w-full cursor-pointer items-center justify-between gap-4 px-5 py-2.5 lg:min-h-14 text-left leading-snug focus-visible:-outline-offset-4"
                  >
                    {item.q}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-full border-2 border-skin transition duration-300 motion-reduce:transition-none",
                        isOpen ? "rotate-45 bg-market text-paper" : "bg-lime",
                      )}
                    >
                      <Plus strokeWidth={2.8} className="size-4" />
                    </span>
                  </button>
                </h3>
                <motion.div
                  id={`${id}-a${index}`}
                  role="region"
                  aria-labelledby={`${id}-q${index}`}
                  inert={!isOpen}
                  initial={false}
                  animate={{ height: isOpen ? "auto" : 0, opacity: isOpen ? 1 : 0 }}
                  transition={{ duration: reduce ? 0 : 0.34, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <p className="max-w-[42rem] px-5 pb-5 text-[1.0625rem] leading-[1.6] text-moss">{item.a}</p>
                </motion.div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
