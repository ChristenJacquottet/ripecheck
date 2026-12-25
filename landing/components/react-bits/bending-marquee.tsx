"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";

import { cn } from "@/lib/utils";

export interface BendingMarqueeProps {
  as?: "div" | "span" | "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  theme?: "auto" | "light" | "dark";
  shading?: number;
  markColor?: string;
  paused?: boolean;
  draggable?: boolean;
  lineHeight?: number;
  align?: "left" | "center" | "right";
  items?: string[];
  separator?: string;
  panelWidth?: number;
  panelHeight?: number;
  bend?: number;
  depth?: number;
  perspective?: number;
  speed?: number;
  direction?: "left" | "right";
  rows?: number;
  rowGap?: number;
  itemGap?: number;
  bandPadding?: number;
  fontSize?: number;
  fontWeight?: number;
  letterSpacing?: number;
  color?: string;
  bandColor?: string;
  markSway?: number;
  pauseOnHover?: boolean;
  pauseDamping?: number;
  fit?: boolean;
  maxScale?: number;
  className?: string;
  style?: CSSProperties;
}

const isDark = (root: HTMLElement, theme: "auto" | "dark" | "light") => {
  if (theme !== "auto") return theme === "dark";
  const ctx = root.ownerDocument.createElement("canvas").getContext("2d");
  if (!ctx) return false;
  ctx.fillStyle = getComputedStyle(root).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 127.5;
};

const DEFAULT_ITEMS = [
  "designed in the open",
  "shipped every week",
  "built for the web",
];

const SEAM = 1;
const RAD = Math.PI / 180;

interface Facet {
  id: string;
  width: number;
  tilt: number;
  origin: string;
  nudge: CSSProperties;
  offset: number;
}

const wrap = (value: number, span: number) =>
  span > 0 ? ((value % span) + span) % span : 0;

const buildFacets = (width: number, reach: number, bend: number): Facet[] => [
  {
    id: "west",
    width: reach + SEAM,
    tilt: bend,
    origin: "right center",
    nudge: { marginRight: -SEAM },
    offset: -reach,
  },
  {
    id: "core",
    width,
    tilt: 0,
    origin: "center",
    nudge: {},
    offset: 0,
  },
  {
    id: "east",
    width: reach + SEAM,
    tilt: -bend,
    origin: "left center",
    nudge: { marginLeft: -SEAM },
    offset: width - SEAM,
  },
];

interface SequenceProps {
  items: string[];
  separator: string;
  gap: number;
  sway: number;
  spin: string;
}

const Sequence = ({ items, separator, gap, sway, spin }: SequenceProps) => (
  <span className="flex shrink-0 items-center" style={{ gap }}>
    {items.map((phrase, index) => (
      <span
        key={`${phrase}-${index}`}
        className="flex shrink-0 items-center whitespace-nowrap"
        style={{ gap }}
      >
        <span
          className="inline-block"
          style={
            sway > 0
              ? {
                  color: "var(--bm-mark, inherit)",
                  animation: `${spin} 1.6s ease-in-out infinite alternate`,
                  animationPlayState: "var(--bm-state, paused)",
                  animationDelay: `${index * -0.4}s`,
                }
              : { color: "var(--bm-mark, inherit)" }
          }
        >
          {separator}
        </span>
        <span>{phrase}</span>
      </span>
    ))}
  </span>
);

export const BendingMarquee = ({
  as: Tag = "div",
  theme = "auto",
  shading = 0.16,
  markColor,
  paused = false,
  draggable = true,
  lineHeight = 1.5,
  align = "center",
  items = DEFAULT_ITEMS,
  separator = "✳\uFE0E",
  panelWidth = 420,
  panelHeight = 520,
  bend = 50,
  depth = -200,
  perspective = 800,
  speed = 22,
  direction = "left",
  rows = 1,
  rowGap = 22,
  itemGap = 26,
  bandPadding = 18,
  fontSize = 34,
  fontWeight = 600,
  letterSpacing = 1,
  color,
  bandColor,
  markSway = 14,
  pauseOnHover = true,
  pauseDamping = 0.7,
  fit = true,
  maxScale = 1,
  className,
  style,
}: BendingMarqueeProps) => {
  const shell = useRef<HTMLElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const stage = useRef<HTMLSpanElement>(null);
  const distance = useRef(0);
  const [dark, setDark] = useState(theme === "dark");
  const [unit, setUnit] = useState(0);
  const [box, setBox] = useState({ width: 0, height: 0 });

  const token = useId().replace(/[^a-zA-Z0-9]/g, "");
  const swayName = `bmSway${token}`;

  const strip = items.length > 0 ? items : DEFAULT_ITEMS;
  const bands = Math.max(Math.round(rows), 1);

  useEffect(() => {
    const node = probe.current;
    if (!node) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width === 0) return;
      setUnit(rect.width + itemGap);
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, [itemGap, Tag]);

  useEffect(() => {
    const node = shell.current;
    if (!node) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setBox({ width: rect.width, height: rect.height });
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, [Tag]);

  const scale = useMemo(() => {
    if (!fit || box.height === 0) return maxScale;
    const next = Math.min(maxScale, box.height / panelHeight);
    return Number.isFinite(next) && next > 0 ? next : maxScale;
  }, [fit, maxScale, box.height, panelHeight]);

  const reach = useMemo(() => {
    const edge = box.width > 0 ? box.width / 2 : panelWidth;
    const mean = bend * RAD;
    const across = Math.cos(mean);
    const toward = Math.sin(mean);
    const eye = perspective - depth;
    const hinge = panelWidth / 2;

    let span = panelWidth;
    const divisor = scale * perspective * across + edge * toward;
    if (divisor > 0) {
      span = (edge * eye - scale * perspective * hinge) / divisor;
    }
    if (toward > 0) span = Math.min(span, (eye * 0.82) / toward);

    return Math.min(Math.max(span * 1.12, panelWidth * 0.5, 120), 6000);
  }, [box.width, panelWidth, bend, perspective, depth, scale]);

  const facets = useMemo(
    () => buildFacets(panelWidth, reach, bend),
    [panelWidth, reach, bend],
  );

  useEffect(() => {
    const node = shell.current;
    if (!node) return;
    const update = () => setDark(isDark(node, theme));
    update();
    if (theme !== "auto") return;
    const observer = new MutationObserver(update);
    for (let el: HTMLElement | null = node; el; el = el.parentElement) {
      observer.observe(el, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, [theme, Tag]);

  useEffect(() => {
    const node = shell.current;
    const scene = stage.current;
    if (!node || !scene || unit <= 0) return;
    const strips = Array.from(scene.querySelectorAll<HTMLElement>("[data-strip]"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let hover = node.matches(":hover") && window.matchMedia("(hover: hover)").matches;
    let drag: { id: number; x: number; band: number } | null = null;
    let pull = 0;
    let rate = 0;
    let previous = 0;
    let frame = 0;
    const frozen = () => paused || reduced.matches || speed <= 0;
    const multiplier = (band: number) => ((direction === "left") !== (band % 2 === 1) ? 1 : -1) / (1 + band * 0.14);
    const paint = () => {
      const anchor = align === "center" ? 0 : (align === "left" ? 1 : -1) * panelWidth / 2;
      strips.forEach((strip, i) => {
        const offset = facets[Math.floor(i / bands)].offset;
        const x = wrap(offset + anchor + distance.current * multiplier(i % bands), unit);
        strip.style.transform = `translate3d(${-x}px,0,0)`;
      });
    };
    const step = (now: number) => {
      frame = 0;
      const dt = previous ? Math.min((now - previous) / 1000, 0.05) : 1 / 60;
      previous = now;
      const goal = frozen() || drag || (pauseOnHover && hover) ? 0 : 1;
      rate += (goal - rate) * (pauseDamping <= 0 || frozen() || drag ? 1 : 1 - Math.exp(-5 * dt / pauseDamping));
      if (Math.abs(rate - goal) < 0.004) rate = goal;
      const advance = pull * (reduced.matches ? 1 : 1 - Math.exp(-dt * 22));
      pull -= advance;
      if (Math.abs(pull) < 0.025) pull = 0;
      distance.current += advance + (rate > 0 ? (rate * unit * dt) / speed : 0);
      paint();
      if (visible && (rate || pull)) frame = requestAnimationFrame(step);
      else previous = 0;
    };
    const wake = () => {
      const running = visible && !frozen() && !drag && !(pauseOnHover && hover);
      scene.style.setProperty("--bm-state", running ? "running" : "paused");
      if (visible && !frame) frame = requestAnimationFrame(step);
    };
    const enter = (event: PointerEvent) => {
      hover = event.pointerType !== "touch";
      wake();
    };
    const leave = () => {
      hover = false;
      wake();
    };
    const down = (event: PointerEvent) => {
      if (!draggable || event.button !== 0 || !event.isPrimary) return;
      const band = (event.target as Element).closest<HTMLElement>("[data-band]");
      if (!band) return;
      drag = { id: event.pointerId, x: event.clientX, band: Number(band.dataset.band) };
      node.setPointerCapture(event.pointerId);
      wake();
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      const projection = scale * perspective / Math.max(1, perspective - depth);
      pull += (drag.x - event.clientX) / (Math.max(0.1, projection) * multiplier(drag.band));
      drag.x = event.clientX;
      wake();
    };
    const up = (event: PointerEvent) => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      wake();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) {
        cancelAnimationFrame(frame);
        frame = previous = 0;
      }
      wake();
    });
    observer.observe(node);
    reduced.addEventListener("change", wake);
    node.addEventListener("pointerenter", enter);
    node.addEventListener("pointerleave", leave);
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("lostpointercapture", up);
    paint();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", wake);
      node.removeEventListener("pointerenter", enter);
      node.removeEventListener("pointerleave", leave);
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("lostpointercapture", up);
    };
  }, [Tag, unit, facets, bands, direction, panelWidth, align, pauseOnHover, pauseDamping, draggable, paused, speed, scale, perspective, depth]);

  const keyframes = `@keyframes ${swayName}{from{transform:rotate(${-markSway}deg)}to{transform:rotate(${markSway}deg)}}`;

  return (
    <Tag
      ref={shell as RefObject<HTMLDivElement>}
      className={cn("relative flex h-full w-full items-center justify-center overflow-hidden", className)}
      style={{ perspective: `${perspective}px`, lineHeight, ...style }}
    >
      <span className="sr-only">{strip.join(" " + separator + " ")}</span>
      <style>{keyframes}</style>

      <span
        ref={probe}
        className="pointer-events-none absolute flex items-center opacity-0"
        style={{
          left: -99999,
          top: 0,
          gap: itemGap,
          fontSize,
          fontWeight,
          letterSpacing,
        }}
        aria-hidden
      >
        <Sequence
          items={strip}
          separator={separator}
          gap={itemGap}
          sway={0}
          spin={swayName}
        />
      </span>

      <span
        ref={stage}
        aria-hidden="true"
        className="flex"
        style={{
          transformStyle: "preserve-3d",
          transform: `scale(${scale})`,
          "--bm-mark": markColor,
        } as CSSProperties}
      >
        {facets.map((facet) => (
          <span
            key={facet.id}
            className="relative shrink-0 overflow-hidden"
            style={{
              width: facet.width,
              height: panelHeight,
              transformOrigin: facet.origin,
              transform: `translateZ(${depth}px) rotateY(${facet.tilt}deg)`,
              ...facet.nudge,
            }}
          >
            <span
              className="flex h-full w-full flex-col justify-center"
              style={{ gap: rowGap }}
            >
              {Array.from({ length: bands }).map((_, band) => {
                const copies = unit > 0 ? Math.ceil(facet.width / unit) + 2 : 3;

                return (
                  <span
                    key={band}
                    data-band={band}
                    className="relative w-full overflow-hidden"
                    style={{
                      paddingTop: bandPadding,
                      paddingBottom: bandPadding,
                      cursor: draggable ? "grab" : undefined,
                      userSelect: "none",
                      WebkitUserSelect: "none",
                      touchAction: draggable ? "pan-y" : undefined,
                      backgroundColor: bandColor ?? (dark ? "#fafafa" : "#111111"),
                      color: color ?? (dark ? "#0a0a0a" : "#ffffff"),
                      fontSize,
                      fontWeight,
                      letterSpacing,
                    }}
                  >
                    <span
                      className="flex w-max items-center"
                      data-strip=""
                      style={{ gap: itemGap, paddingLeft: itemGap, willChange: "transform" }}
                    >
                      {Array.from({ length: copies }).map((__, copy) => (
                        <Sequence
                          key={copy}
                          items={strip}
                          separator={separator}
                          gap={itemGap}
                          sway={markSway}
                          spin={swayName}
                        />
                      ))}
                    </span>
                    {facet.tilt !== 0 && shading > 0 && (
                      <span
                        style={{
                          position: "absolute",
                          inset: 0,
                          pointerEvents: "none",
                          opacity: Math.min(1, shading) * Math.abs(Math.sin(facet.tilt * RAD)),
                          background: `linear-gradient(to ${facet.id === "west" ? "left" : "right"}, ${dark ? "#000" : "#fff"}, transparent 90%)`,
                        }}
                      />
                    )}
                  </span>
                );
              })}
            </span>
          </span>
        ))}
      </span>
    </Tag>
  );
};

export default BendingMarquee;
