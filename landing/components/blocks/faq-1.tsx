"use client";

import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { FAQ_ITEMS } from "@/lib/facts";
import { CONTAINER, EDIT } from "@/lib/layout";

/**
 * Adapted from React Bits Pro faq-1, restyled for Sunlit Market:
 * sticky title on the left, five plain-language sticker accordions on the right.
 */
export default function FAQ1() {
  const id = useId();
  const reduced = useReducedMotion();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section
      id="questions"
      aria-labelledby={`${id}-heading`}
      className="slant-r relative bg-sun pb-[calc(var(--slant)+6rem)] pt-[calc(var(--slant)+5rem)]"
    >
      <div className={cn(CONTAINER, "grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12")}>
        <div className="lg:sticky lg:top-28 lg:col-span-4 lg:self-start">
          <span className="eyebrow">Questions</span>
          <h2 id={`${id}-heading`} className="mt-5 text-balance text-[clamp(2.5rem,5vw,4.25rem)]">
            Straight answers.
          </h2>
          <p className="mt-4 max-w-[30ch] text-[18px] leading-snug">
            What works today, what doesn&apos;t yet, and what happens to your photos.
          </p>
        </div>

        <ol className="space-y-3.5 lg:col-span-8">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = openIndex === index;
            const panelId = `${id}-panel-${index}`;
            const buttonId = `${id}-button-${index}`;
            return (
              <li
                key={item.q}
                className={cn(
                  "overflow-hidden rounded-[20px] border-2 border-skin bg-white transition-shadow duration-300",
                  isOpen ? "shadow-[6px_6px_0_#0B3D22]" : "shadow-[3px_3px_0_#0B3D22]",
                )}
              >
                <h3 className="font-sans text-[17px] font-bold tracking-[-0.01em] sm:text-[19px]">
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex(isOpen ? null : index)}
                    className="flex min-h-16 w-full cursor-pointer items-center gap-4 px-5 py-3 text-left leading-snug"
                  >
                    <span className="flex-1">{item.q}</span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-full border-2 border-skin transition-transform duration-300",
                        isOpen ? "rotate-45 bg-market text-white" : "bg-lime",
                      )}
                    >
                      <Plus strokeWidth={2.8} className="size-4" />
                    </span>
                  </button>
                </h3>

                <AnimatePresence initial={false}>
                  {isOpen ? (
                    <motion.div
                      id={panelId}
                      role="region"
                      aria-labelledby={buttonId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: reduced ? 0 : 0.28, ease: EDIT }}
                      className="overflow-hidden"
                    >
                      <div className="px-5 pb-5">
                        <p className="max-w-[60ch] text-pretty text-[16.5px] leading-relaxed text-moss">{item.a}</p>
                        {item.status === "PLANNED" ? (
                          <span className="chip-dashed mt-3 text-[13px]">Planned · no TestFlight build yet</span>
                        ) : null}
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
