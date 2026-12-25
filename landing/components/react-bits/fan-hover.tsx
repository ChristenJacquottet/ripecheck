"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export interface FanHoverItem {
  label: string;
  cards: readonly (string | ReactElement)[];
  count?: number;
  detail?: string;
  href?: string;
  footer?: ReactNode;
}

export interface FanHoverProps {
  items?: readonly FanHoverItem[];
  spread?: number;
  lift?: number;
  stagger?: number;
  layers?: number;
  layerStep?: number;
  layerColor?: string;
  aspectRatio?: number;
  borderRadius?: number;
  gap?: number;
  dimOpacity?: number;
  blur?: number;
  animateIn?: boolean;
  onActiveChange?: (index: number | null) => void;
  ariaLabel?: string;
  className?: string;
}

// No remote demo media: callers always pass their own local decks.
const collections: FanHoverItem[] = [];

const spring = { type: "spring", stiffness: 260, damping: 24, mass: 0.9 } as const;
const ease = [0.22, 1, 0.36, 1] as const;
const format = (n: number) => Math.round(n).toLocaleString("en-US");
const motionQuery = "(prefers-reduced-motion: reduce)";
const subscribe = (notify: () => void) => {
  const query = window.matchMedia(motionQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const reduced = () => window.matchMedia(motionQuery).matches;
const server = () => false;

function Count({ value, animate }: { value: number; animate: boolean }) {
  const id = useId().replace(/:/g, "");
  const digits = useRef<HTMLSpanElement>(null);
  const lens = useRef<SVGFEGaussianBlurElement>(null);

  useEffect(() => {
    const node = digits.current;
    const filter = lens.current;
    if (!node || !filter) return;
    node.textContent = format(value);
    if (!animate || !window.IntersectionObserver) {
      return;
    }
    let start = 0;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1600));
      node.textContent = format(value * (1 - (1 - t) ** 4));
      filter.setAttribute("stdDeviation", `0,${10 * (1 - t) ** 3}`);
      if (t < 1) frame = requestAnimationFrame(tick);
      else node.style.filter = "none";
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      start = performance.now();
      node.style.filter = `url(#${id})`;
      frame = requestAnimationFrame(tick);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      node.style.filter = "none";
    };
  }, [animate, value, id]);

  return (
    <span className="relative inline-grid text-[40px] leading-none font-semibold tracking-[-0.045em] tabular-nums">
      <svg aria-hidden className="absolute size-0">
        <filter id={id} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur ref={lens} in="SourceGraphic" stdDeviation="0,0" />
        </filter>
      </svg>
      <span className="invisible col-start-1 row-start-1">{format(value)}</span>
      <span ref={digits} className="col-start-1 row-start-1">
        {format(value)}
      </span>
    </span>
  );
}

export function FanHover({
  items = collections,
  spread = 27,
  lift = 10,
  stagger = 0.025,
  layers = 6,
  layerStep = 5,
  layerColor = "color-mix(in oklab, currentColor 9%, transparent)",
  aspectRatio = 1.6,
  borderRadius = 12,
  gap = 24,
  dimOpacity = 0.4,
  blur = 3,
  animateIn = true,
  onActiveChange,
  ariaLabel = "Collections",
  className,
}: FanHoverProps) {
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef(false);
  const lastActive = useRef<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const reduce = useSyncExternalStore(subscribe, reduced, server);
  const enter = animateIn && !reduce;
  const depth = Math.max(0, Math.min(16, Math.round(layers)));
  const step = Math.max(0, layerStep);
  const ratio = Math.max(0.5, aspectRatio);
  const angle = Math.max(-60, Math.min(60, spread));
  const radians = (Math.abs(angle) * 14 * Math.PI) / (27 * 180);
  const inset = (Math.sin(radians) * 1.9) / ratio + 0.025;
  const spacing = Math.max(0, gap);
  const gaps = Math.max(0, items.length - 1) * spacing;
  const columns = items.length + 2 * inset;
  const scroll = items.length > 1 && width > 0 && width < columns * 150 + gaps;
  const cardWidth = Math.min(300, width / (1 + 2 * inset));
  const current = active !== null && active < items.length ? active : null;

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [items.length]);

  useEffect(() => {
    if (lastActive.current === current) return;
    lastActive.current = current;
    onActiveChange?.(current);
  }, [current, onActiveChange]);

  if (!items.length) return null;

  return (
    <div
      ref={root}
      className={cn("relative mx-auto w-full min-w-0", className)}
      style={{ maxWidth: columns * 300 + gaps }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setActive(null);
      }}
    >
      <ul
        aria-label={ariaLabel}
        className={cn(
          "m-0 box-border list-none items-stretch pt-9 pb-5",
          scroll
            ? "flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            : "grid",
        )}
        style={{
          gap: spacing,
          paddingInline: scroll ? inset * cardWidth : `calc((100% - ${gaps}px) * ${inset / columns})`,
          gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`,
        }}
      >
        {items.map((item, index) => {
          const open = current === index;
          const dim = current !== null && !open;
          const close = () => setActive((previous) => (previous === index ? null : previous));
          const controls = {
            "aria-label": [item.label, item.count == null ? null : format(item.count), item.detail]
              .filter(Boolean)
              .join(", "),
            className:
              "absolute inset-0 block cursor-pointer rounded-[16px] border-0 bg-transparent p-0 text-inherit outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current",
            onPointerDown: (event: React.PointerEvent) => {
              touch.current = event.pointerType !== "mouse";
            },
            onPointerEnter: (event: React.PointerEvent) => {
              if (event.pointerType === "mouse" && window.matchMedia("(any-hover: hover)").matches)
                setActive(index);
            },
            onPointerLeave: (event: React.PointerEvent) => {
              if (event.pointerType === "mouse") close();
            },
            onFocus: (event: React.FocusEvent) => {
              if (event.currentTarget.matches(":focus-visible")) setActive(index);
            },
            onBlur: close,
            onClick: (event: MouseEvent) => {
              if (item.href) {
                if (!touch.current || !event.detail || open) return;
                event.preventDefault();
              }
              setActive(open ? null : index);
            },
          };

          return (
            <motion.li
              key={`${item.label}-${index}`}
              className="relative min-w-0 shrink-0 snap-center"
              style={{ width: scroll ? cardWidth : undefined, zIndex: open ? 1 : 0 }}
              initial={enter ? { opacity: 0, y: 28, filter: "blur(8px)" } : false}
              whileInView={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
              viewport={{ once: true }}
              transition={enter ? { duration: 0.9, delay: index * 0.08, ease } : { duration: 0 }}
            >
              <div
                inert
                aria-hidden="true"
                className="pointer-events-none select-none transition-[opacity,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                style={{
                  paddingTop: depth * step,
                  opacity: dim ? dimOpacity : 1,
                  filter: dim && blur > 0 ? `blur(${blur}px)` : undefined,
                }}
              >
                <div className="relative" style={{ aspectRatio: ratio, borderRadius }}>
                  {Array.from({ length: depth }, (_, i) => depth - i).map((d) => (
                    <motion.div
                      key={d}
                      initial={false}
                      animate={{
                        y: -d * step * (open ? 0.6 : 1),
                        opacity: (1 - d / (depth + 1)) ** 1.6 * (open ? 0.6 : 1),
                      }}
                      transition={reduce ? { duration: 0 } : spring}
                      style={{ backgroundColor: layerColor, scale: 1 - d * 0.03, transformOrigin: "50% 0%" }}
                      className="absolute inset-0 rounded-[inherit] ring-1 ring-current/10 ring-inset"
                    />
                  ))}
                  {item.cards.map((card, i) => {
                    const turn =
                      item.cards.length === 1 ? 0 : angle * (13 / 27 - i / (item.cards.length - 1));
                    const order = item.cards.length - i - 1;
                    return (
                      <motion.div
                        key={i}
                        initial={false}
                        animate={
                          open
                            ? { rotate: turn, y: -lift - Math.abs(turn) * 0.3, opacity: 1 }
                            : { rotate: 0, y: 0, opacity: i === 0 ? 1 : 0 }
                        }
                        transition={
                          reduce
                            ? { duration: 0 }
                            : {
                                ...spring,
                                delay: open ? order * Math.max(0, stagger) : 0,
                                opacity: open ? { duration: 0.12 } : { duration: 0.18, delay: 0.32 },
                              }
                        }
                        style={{
                          zIndex: order,
                          transformOrigin: "50% 190%",
                          boxShadow: open
                            ? "0 18px 36px -14px rgb(0 0 0 / 40%)"
                            : i === 0
                              ? "0 10px 24px -14px rgb(0 0 0 / 35%)"
                              : "none",
                        }}
                        className="absolute inset-0 overflow-hidden rounded-[inherit] bg-current/5 transition-shadow duration-300 motion-reduce:transition-none"
                      >
                        {typeof card === "string" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={card}
                            alt=""
                            draggable={false}
                            loading="lazy"
                            className="block size-full object-cover"
                          />
                        ) : (
                          card
                        )}
                        <div className="absolute inset-0 rounded-[inherit] ring-1 ring-current/10 ring-inset" />
                      </motion.div>
                    );
                  })}
                </div>
                {item.footer !== undefined ? (
                  item.footer
                ) : (
                  <div className="mt-7 flex flex-col items-start text-left">
                    {item.count != null && <Count value={item.count} animate={enter} />}
                    <div
                      className="flex items-center gap-1.5 text-[15px] font-medium tracking-tight"
                      style={{ marginTop: item.count == null ? 0 : 12 }}
                    >
                      {item.label}
                      <svg
                        aria-hidden
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.7"
                        className="size-[15px] shrink-0 transition-[opacity,transform] duration-300 motion-reduce:transition-none"
                        style={{ opacity: open ? 0.6 : 0, transform: open ? "none" : "translateX(-4px)" }}
                      >
                        <path d="m6 3.5 4.5 4.5L6 12.5" />
                      </svg>
                    </div>
                    {item.detail && (
                      <div className="mt-1 text-[13px] tracking-tight opacity-60">{item.detail}</div>
                    )}
                  </div>
                )}
              </div>
              {item.href ? (
                <a {...controls} href={item.href} />
              ) : (
                <button {...controls} type="button" aria-pressed={open} />
              )}
            </motion.li>
          );
        })}
      </ul>
    </div>
  );
}

export default FanHover;
