"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

export type ClickStackTheme = "auto" | "light" | "dark";

export type ClickStackEase = string | ((progress: number) => number);

export interface ClickStackProps {
  items?: ReactNode[];
  cardWidth?: number;
  cardHeight?: number;
  spreadX?: number;
  spreadY?: number;
  duration?: number;
  ease?: ClickStackEase;
  stagger?: number;
  borderRadius?: number;
  cardPadding?: number;
  shadowBlur?: number;
  shadowOpacity?: number;
  cardColor?: string;
  panelColor?: string;
  visibleCount?: number;
  depthScale?: number;
  depthOpacity?: number;
  depthShade?: number;
  rotation?: number;
  exitScale?: number;
  exitBlur?: number;
  hoverLift?: number;
  theme?: ClickStackTheme;
  interactive?: boolean;
  onChange?: (index: number) => void;
  ariaLabel?: string;
  className?: string;
  cardClassName?: string;
  style?: CSSProperties;
  opacity?: number;
}

type Ease = (progress: number) => number;

type Scheme = "light" | "dark";

interface Surface {
  scheme: Scheme;
  page: string;
  ink: string;
}

interface Settings {
  total: number;
  visible: number;
  spreadX: number;
  spreadY: number;
  depthScale: number;
  depthOpacity: number;
  depthShade: number;
  rotation: number;
  exitScale: number;
  exitBlur: number;
  hoverLift: number;
  duration: number;
  stagger: number;
  ease: Ease;
  instant: boolean;
}

interface Step {
  start: number;
  dir: 1 | -1;
  lags: number[];
  transit: number;
  end: number;
}

interface Pose {
  x: number;
  y: number;
  scale: number;
  turn: number;
  alpha: number;
  shade: number;
  blur: number;
  depth: number;
}

interface Spring {
  x: number;
  v: number;
  goal: number;
}

const BUILTIN_LABELS = ["01", "02", "03", "04", "05", "06"];

const PALETTES: Record<Scheme, { page: string; ink: string }> = {
  light: { page: "#FFFFFF", ink: "#0A0A0A" },
  dark: { page: "#0A0A0A", ink: "#FAFAFA" },
};

const EXIT_SPLIT = 0.3;
const ENTER_SPLIT = 0.8;
const RETURN_SPAN = 0.6;
const EXIT_DEPTH = 1.25;
const MAX_QUEUE = 4;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const wrap = (value: number, size: number) => ((value % size) + size) % size;

const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const subscribeToMotion = (notify: () => void) => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};

const readMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const family = (easeOut: Ease) => ({
  in: (p: number) => 1 - easeOut(1 - p),
  out: easeOut,
  inout: (p: number) =>
    p < 0.5 ? (1 - easeOut(1 - p * 2)) / 2 : 0.5 + easeOut((p - 0.5) * 2) / 2,
});

const powerOut = (power: number): Ease => (p) => 1 - Math.pow(1 - p, power);

const elasticOut = (amplitude = 1, period = 0.3): Ease => {
  const a = Math.max(1, amplitude);
  const raw = period / Math.min(1, amplitude);
  const shift = (raw / (Math.PI * 2)) * (Math.asin(1 / a) || 0);
  const freq = (Math.PI * 2) / raw;
  return (p) =>
    p === 1 ? 1 : a * Math.pow(2, -10 * p) * Math.sin((p - shift) * freq) + 1;
};

const backOut = (overshoot = 1.70158): Ease => (p) => {
  if (!p) return 0;
  const q = p - 1;
  return q * q * ((overshoot + 1) * q + overshoot) + 1;
};

const bounceOut: Ease = (p) => {
  const n = 7.5625;
  const c = 2.75;
  if (p < 1 / c) return n * p * p;
  if (p < 2 / c) return n * Math.pow(p - 1.5 / c, 2) + 0.75;
  if (p < 2.5 / c) return n * Math.pow(p - 2.25 / c, 2) + 0.9375;
  return n * Math.pow(p - 2.625 / c, 2) + 0.984375;
};

const expoIn: Ease = (p) =>
  Math.pow(2, 10 * (p - 1)) * p + p * p * p * p * p * p * (1 - p);

const FAMILIES: Record<string, (args: number[]) => ReturnType<typeof family>> = {
  power1: () => family(powerOut(2)),
  power2: () => family(powerOut(3)),
  power3: () => family(powerOut(4)),
  power4: () => family(powerOut(5)),
  quad: () => family(powerOut(2)),
  cubic: () => family(powerOut(3)),
  quart: () => family(powerOut(4)),
  quint: () => family(powerOut(5)),
  strong: () => family(powerOut(5)),
  sine: () => family((p) => (p === 1 ? 1 : Math.sin((p * Math.PI) / 2))),
  expo: () => family((p) => 1 - expoIn(1 - p)),
  circ: () => family((p) => Math.sqrt(1 - (p - 1) * (p - 1))),
  back: (args) => family(backOut(args[0])),
  elastic: (args) => ({
    ...family(elasticOut(args[0], args[1] ?? 0.3)),
    inout: family(elasticOut(args[0], args[1] ?? 0.45)).inout,
  }),
  bounce: () => family(bounceOut),
};

const parseEase = (value: ClickStackEase | undefined): Ease => {
  if (typeof value === "function") return value;
  const source = (value ?? "").trim().toLowerCase();
  if (!source || source === "none" || source.startsWith("linear") || source.startsWith("power0")) {
    return (p) => p;
  }
  const open = source.indexOf("(");
  const head = open === -1 ? source : source.slice(0, open);
  const args =
    open === -1
      ? []
      : source
          .slice(open + 1, source.lastIndexOf(")") === -1 ? undefined : source.lastIndexOf(")"))
          .split(",")
          .map((part) => Number(part.trim()))
          .filter((part) => Number.isFinite(part));
  if (head === "steps") {
    const count = Math.max(1, Math.round(args[0] ?? 1));
    return (p) => (p >= 1 ? 1 : Math.floor(p * count) / count);
  }
  const [name, kind = "out"] = head.split(".");
  const build = FAMILIES[name];
  if (!build) return powerOut(4);
  const curves = build(args);
  const type = kind.replace("ease", "");
  if (type === "in") return curves.in;
  if (type === "inout") return curves.inout;
  return curves.out;
};

let colorContext: CanvasRenderingContext2D | null = null;

const toRgba = (value: string): [number, number, number, number] | null => {
  const direct = value.match(
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/i,
  );
  if (direct) {
    const alpha =
      direct[4] === undefined
        ? 1
        : direct[4].endsWith("%")
          ? parseFloat(direct[4]) / 100
          : Number(direct[4]);
    return [Number(direct[1]), Number(direct[2]), Number(direct[3]), alpha];
  }
  if (!colorContext) {
    colorContext = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
  }
  if (!colorContext) return null;
  colorContext.clearRect(0, 0, 1, 1);
  colorContext.fillStyle = "rgba(0, 0, 0, 0)";
  colorContext.fillStyle = value;
  colorContext.fillRect(0, 0, 1, 1);
  const pixel = colorContext.getImageData(0, 0, 1, 1).data;
  return [pixel[0], pixel[1], pixel[2], pixel[3] / 255];
};

const readSurface = (element: HTMLElement, theme: ClickStackTheme): Surface => {
  const view = element.ownerDocument.defaultView ?? window;
  const ink = view.getComputedStyle(element).color;
  const rgb = toRgba(ink);
  const scheme: Scheme =
    theme !== "auto"
      ? theme
      : rgb && (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 > 0.5
        ? "dark"
        : "light";
  if (theme !== "auto") return { scheme, ...PALETTES[scheme] };
  let page: string | null = null;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const background = view.getComputedStyle(node).backgroundColor;
    const rgba = toRgba(background);
    if (rgba && rgba[3] > 0.98) {
      page = background;
      break;
    }
  }
  return { scheme, page: page ?? PALETTES[scheme].page, ink };
};

const pose = (settings: Settings, depth: number, alpha: number, blur = 0): Pose => {
  const ahead = Math.min(depth, 0);
  const behind = Math.max(depth, 0);
  const scale =
    depth < 0
      ? 1 - ahead * (settings.exitScale - 1)
      : Math.max(0.05, 1 - behind * settings.depthScale);
  const fade = clamp(1 - behind * settings.depthOpacity, 0, 1);
  const reveal = clamp(settings.visible - behind, 0, 1);
  return {
    x: depth * settings.spreadX,
    y: depth * settings.spreadY,
    scale,
    turn: depth * settings.rotation,
    alpha: alpha * fade * reveal,
    shade: clamp(Math.min(behind, settings.visible) * settings.depthShade, 0, 0.9),
    blur: blur * settings.exitBlur,
    depth,
  };
};

const restPose = (settings: Settings, rank: number) => pose(settings, rank, 1);

const transformOf = (value: Pose) =>
  `translate(${value.x.toFixed(2)}px, ${value.y.toFixed(2)}px) rotate(${value.turn.toFixed(3)}deg) scale(${value.scale.toFixed(4)})`;

class StackEngine {
  cards: (HTMLDivElement | null)[] = [];
  shades: (HTMLDivElement | null)[] = [];
  view: Window | null = null;
  settings: Settings | null = null;
  base = 0;
  steps: Step[] = [];
  hover: Spring = { x: 0, v: 0, goal: 0 };
  press: Spring = { x: 0, v: 0, goal: 0 };
  frame = 0;
  last = 0;
  moving = false;
  cache: string[] = [];
  onFront: ((index: number) => void) | null = null;

  get target() {
    return this.steps.reduce((sum, step) => sum + step.dir, this.base);
  }

  now() {
    return (this.view ?? window).performance.now();
  }

  reset() {
    this.base = 0;
    this.steps = [];
    this.cache = [];
  }

  move(dir: 1 | -1) {
    const settings = this.settings;
    if (!settings || settings.total < 2) return;
    const queued = this.steps.filter((step) => step.dir === dir).length;
    if (queued >= MAX_QUEUE) return;
    const from = this.target;
    const total = settings.total;
    if (settings.instant || settings.duration <= 0) {
      this.base = from + dir;
      this.steps = [];
      this.render(this.now());
      this.onFront?.(wrap(this.base, total));
      return;
    }
    const lags: number[] = [];
    let transit = 0;
    let longest = 0;
    for (let index = 0; index < total; index += 1) {
      const rank = wrap(index - from, total);
      const isTransit = dir > 0 ? rank === 0 : rank === total - 1;
      if (isTransit) transit = index;
      const order = rank;
      const lag = isTransit
        ? 0
        : settings.stagger * clamp(order, 0, settings.visible);
      lags.push(lag);
      longest = Math.max(longest, lag);
    }
    const start = this.now();
    this.steps.push({
      start,
      dir,
      lags,
      transit,
      end: start + (longest + settings.duration) * 1000,
    });
    this.onFront?.(wrap(from + dir, total));
    this.wake();
  }

  setHover(value: number) {
    this.hover.goal = value;
    this.wake();
  }

  setPress(value: number) {
    this.press.goal = value;
    this.wake();
  }

  wake() {
    if (this.frame || !this.view) return;
    this.last = this.now();
    this.frame = this.view.requestAnimationFrame(this.tick);
  }

  stop() {
    if (this.frame && this.view) this.view.cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  tick = (time: number) => {
    this.frame = 0;
    const now = Math.max(time, this.last);
    const dt = Math.min(0.064, (now - this.last) / 1000);
    this.last = now;
    const settled = this.integrate(dt);
    this.steps = this.steps.filter((step) => {
      if (now < step.end) return true;
      this.base += step.dir;
      return false;
    });
    this.render(now);
    if (this.steps.length || !settled) {
      this.setMoving(true);
      this.frame = (this.view ?? window).requestAnimationFrame(this.tick);
    } else {
      this.setMoving(false);
    }
  };

  integrate(dt: number) {
    const instant = !this.settings || this.settings.instant;
    let settled = true;
    for (const [spring, omega] of [
      [this.hover, 16],
      [this.press, 26],
    ] as const) {
      if (instant) {
        spring.x = spring.goal;
        spring.v = 0;
        continue;
      }
      let remaining = dt;
      while (remaining > 0) {
        const h = Math.min(remaining, 1 / 240);
        const accel = omega * omega * (spring.goal - spring.x) - 2 * omega * spring.v;
        spring.v += accel * h;
        spring.x += spring.v * h;
        remaining -= h;
      }
      if (Math.abs(spring.goal - spring.x) < 0.0005 && Math.abs(spring.v) < 0.0005) {
        spring.x = spring.goal;
        spring.v = 0;
      } else {
        settled = false;
      }
    }
    return settled;
  }

  setMoving(value: boolean) {
    if (this.moving === value) return;
    this.moving = value;
    for (const card of this.cards) {
      if (card) card.style.willChange = value ? "transform, opacity" : "";
    }
  }

  poseFor(index: number, now: number): Pose {
    const settings = this.settings!;
    const total = settings.total;
    const ease = settings.ease;
    const duration = settings.duration * 1000;
    let offset = this.base;
    let transit = 0;
    for (const step of this.steps) {
      const progress = clamp((now - step.start - step.lags[index] * 1000) / duration, 0, 1);
      if (step.transit === index) {
        offset += step.dir * (step.dir > 0 ? progress : Math.min(1, progress / RETURN_SPAN));
        if (progress > 0 && progress < 1) transit = step.dir;
      } else {
        offset += step.dir * ease(progress);
      }
    }
    const cycle = wrap(index - offset, total);
    if (cycle > total - 1 && transit) {
      const q = total - cycle;
      if (transit > 0) {
        if (q < EXIT_SPLIT) {
          const p = q / EXIT_SPLIT;
          return pose(settings, -EXIT_DEPTH * (1 - (1 - p) * (1 - p)), Math.pow(1 - p, 2.2), Math.sqrt(p));
        }
        const p = (q - EXIT_SPLIT) / (1 - EXIT_SPLIT);
        return pose(settings, total - 1 + (1 - p) * (1 - p) * (1 - p), p);
      }
      if (q < ENTER_SPLIT) {
        const p = q / ENTER_SPLIT;
        return pose(settings, -EXIT_DEPTH * p * p, 1 - p * p * p * p, p * p * p);
      }
      const p = (q - ENTER_SPLIT) / (1 - ENTER_SPLIT);
      return pose(settings, total - p, p);
    }
    const depth = cycle > total - 0.5 ? cycle - total : cycle;
    return pose(settings, depth, 1);
  }

  render(now: number) {
    const settings = this.settings;
    if (!settings) return;
    const total = settings.total;
    const poses: Pose[] = [];
    for (let index = 0; index < total; index += 1) {
      const base = this.poseFor(index, now);
      const weight = clamp(1 - Math.abs(base.depth), 0, 1);
      const nudge = weight * (this.press.x * 0.08 - this.hover.x * settings.hoverLift);
      if (nudge !== 0) {
        const shifted = pose(settings, base.depth + nudge, 1);
        poses.push({ ...shifted, alpha: base.alpha, shade: base.shade, blur: base.blur, depth: base.depth });
      } else {
        poses.push(base);
      }
    }
    const order = poses
      .map((value, index) => ({ depth: value.depth, index }))
      .sort((a, b) => a.depth - b.depth);
    const layers: number[] = [];
    order.forEach((entry, position) => {
      layers[entry.index] = total - position;
    });
    for (let index = 0; index < total; index += 1) {
      const card = this.cards[index];
      if (!card) continue;
      const value = poses[index];
      const alpha = value.alpha < 0.002 ? 0 : Math.min(1, value.alpha);
      const blur = alpha === 0 || value.blur < 0.05 ? 0 : value.blur;
      const key = `${transformOf(value)}|${alpha.toFixed(3)}|${layers[index]}|${value.shade.toFixed(3)}|${blur.toFixed(2)}`;
      if (this.cache[index] === key) continue;
      this.cache[index] = key;
      card.style.transform = transformOf(value);
      card.style.opacity = alpha.toFixed(3);
      card.style.zIndex = String(layers[index]);
      card.style.visibility = alpha === 0 ? "hidden" : "visible";
      card.style.filter = blur ? `blur(${blur.toFixed(2)}px)` : "";
      card.setAttribute("aria-hidden", Math.abs(value.depth) < 0.5 && alpha > 0.5 ? "false" : "true");
      const shade = this.shades[index];
      if (shade) shade.style.opacity = value.shade.toFixed(3);
    }
  }

  destroy() {
    this.stop();
    this.cards = [];
    this.shades = [];
    this.onFront = null;
  }
}

const shadowFor = (scheme: Scheme, blur: number, opacity: number) => {
  if (blur <= 0 || opacity <= 0) return "none";
  const strength = scheme === "dark" ? Math.min(1, opacity * 2.2) : opacity;
  const alpha = (value: number) => clamp(value * strength, 0, 1).toFixed(3);
  return [
    `0 1px 2px rgba(0, 0, 0, ${alpha(0.3)})`,
    `0 ${Math.round(blur * 0.15)}px ${Math.round(blur * 0.5)}px rgba(0, 0, 0, ${alpha(0.4)})`,
    `0 ${Math.round(blur * 0.4)}px ${Math.round(blur)}px -${Math.round(blur * 0.1)}px rgba(0, 0, 0, ${alpha(0.8)})`,
  ].join(", ");
};

const ClickStack = ({
  items,
  cardWidth = 250,
  cardHeight = 300,
  spreadX = 20,
  spreadY = -20,
  duration = 0.55,
  ease = "power3.out",
  stagger = 0.03,
  borderRadius = 24,
  cardPadding = 6,
  shadowBlur = 30,
  shadowOpacity = 0.3,
  cardColor,
  panelColor,
  visibleCount = 5,
  depthScale = 0.08,
  depthOpacity = 0,
  depthShade = 0.06,
  rotation = 0,
  exitScale = 1.08,
  exitBlur = 8,
  hoverLift = 0.18,
  theme = "auto",
  interactive = true,
  onChange,
  ariaLabel = "Card stack",
  className,
  cardClassName,
  style,
  opacity = 1,
}: ClickStackProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const engineRef = useRef<StackEngine | null>(null);
  const getEngine = () => {
    if (!engineRef.current) engineRef.current = new StackEngine();
    return engineRef.current;
  };
  const [surface, setSurface] = useState<Surface | null>(null);
  const reduced = useSyncExternalStore(subscribeToMotion, readMotion, () => false);

  const builtin = !items;
  const content: ReactNode[] = items ?? BUILTIN_LABELS;
  const total = content.length;
  const visible = clamp(Math.round(visibleCount), 1, Math.max(1, total));
  const padding = clamp(cardPadding, 0, Math.min(cardWidth, cardHeight) / 4);
  const innerRadius = Math.max(0, borderRadius - padding);
  const easeKey = typeof ease === "function" ? ease : String(ease);

  const scheme: Scheme = surface?.scheme ?? (theme === "dark" ? "dark" : "light");

  const settings: Settings = {
    total,
    visible,
    spreadX,
    spreadY,
    depthScale: clamp(depthScale, 0, 0.9),
    depthOpacity: clamp(depthOpacity, 0, 1),
    depthShade: clamp(depthShade, 0, 1) * (scheme === "dark" ? 1 : 0.2),
    rotation,
    exitScale: Math.max(0.2, exitScale),
    exitBlur: reduced ? 0 : Math.max(0, exitBlur),
    hoverLift: interactive && !reduced ? clamp(hoverLift, 0, 1) : 0,
    duration: Math.max(0, duration),
    stagger: Math.max(0, stagger),
    ease: parseEase(easeKey),
    instant: reduced,
  };

  const page =
    surface?.page ??
    (theme === "auto" ? `light-dark(${PALETTES.light.page}, ${PALETTES.dark.page})` : PALETTES[scheme].page);
  const ink = surface?.ink ?? (theme === "auto" ? "currentColor" : PALETTES[scheme].ink);
  const frame = cardColor ?? `color-mix(in oklab, ${page}, ${ink} ${scheme === "dark" ? 11 : 4}%)`;
  const panel = panelColor ?? (scheme === "dark" ? `color-mix(in oklab, ${page}, ${ink} 7%)` : page);
  const hairline = scheme === "dark" || padding === 0 ? "none" : "0 1px 2px rgba(0, 0, 0, 0.05)";
  const shadow = shadowFor(scheme, shadowBlur, shadowOpacity);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let rank = 0; rank < visible; rank += 1) {
    const value = restPose(settings, rank);
    const halfW = (cardWidth * value.scale) / 2;
    const halfH = (cardHeight * value.scale) / 2;
    const angle = (Math.abs(value.turn) * Math.PI) / 180;
    const spanX = halfW * Math.cos(angle) + halfH * Math.sin(angle);
    const spanY = halfW * Math.sin(angle) + halfH * Math.cos(angle);
    minX = Math.min(minX, value.x - spanX);
    maxX = Math.max(maxX, value.x + spanX);
    minY = Math.min(minY, value.y - spanY);
    maxY = Math.max(maxY, value.y + spanY);
  }
  const centerX = Number.isFinite(minX) ? -(minX + maxX) / 2 : 0;
  const centerY = Number.isFinite(minY) ? -(minY + maxY) / 2 : 0;

  useIsoLayoutEffect(() => {
    getEngine().reset();
  }, [total]);

  useIsoLayoutEffect(() => {
    const engine = getEngine();
    engine.view = rootRef.current?.ownerDocument.defaultView ?? window;
    engine.settings = settings;
    engine.onFront = (index) => {
      if (liveRef.current) liveRef.current.textContent = `Card ${index + 1} of ${total}`;
      onChange?.(index);
    };
    engine.cache = [];
    engine.render(engine.now());
  });

  useEffect(() => () => engineRef.current?.destroy(), []);

  useIsoLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const view = root.ownerDocument.defaultView ?? window;
    let timer = 0;
    const read = () => {
      const next = readSurface(root, theme);
      setSurface((current) =>
        current &&
        current.scheme === next.scheme &&
        current.page === next.page &&
        current.ink === next.ink
          ? current
          : next,
      );
    };
    const reread = () => {
      read();
      view.clearTimeout(timer);
      timer = view.setTimeout(read, 360);
    };
    read();
    const observer = new MutationObserver(reread);
    const options = { attributes: true, attributeFilter: ["class", "style", "data-theme"] };
    observer.observe(root.ownerDocument.documentElement, options);
    if (root.ownerDocument.body) observer.observe(root.ownerDocument.body, options);
    const media = view.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", reread);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", reread);
      view.clearTimeout(timer);
    };
  }, [theme]);

  const advance = (dir: 1 | -1) => {
    if (interactive) getEngine().move(dir);
  };

  const onPointerEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (interactive && event.pointerType !== "touch") getEngine().setHover(1);
  };

  const onPointerLeave = () => {
    getEngine().setHover(0);
    getEngine().setPress(0);
  };

  const showRing = (value: boolean) => {
    const root = rootRef.current;
    if (root) root.dataset.ring = value ? "true" : "false";
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    showRing(false);
    if (interactive && event.button === 0) getEngine().setPress(1);
  };

  const onPointerUp = () => getEngine().setPress(0);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!interactive || event.altKey || event.ctrlKey || event.metaKey) return;
    const forward = ["Enter", " ", "ArrowRight", "ArrowDown", "PageDown"];
    const backward = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
    if (forward.includes(event.key) || backward.includes(event.key)) showRing(true);
    if (forward.includes(event.key)) {
      event.preventDefault();
      advance(event.shiftKey && (event.key === "Enter" || event.key === " ") ? -1 : 1);
    } else if (backward.includes(event.key)) {
      event.preventDefault();
      advance(-1);
    }
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-roledescription="card stack"
      aria-label={ariaLabel}
      tabIndex={interactive ? 0 : -1}
      onClick={(event) => advance(event.shiftKey ? -1 : 1)}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        if (event.target === event.currentTarget) showRing(event.currentTarget.matches(":focus-visible"));
      }}
      onBlur={() => showRing(false)}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={cn(
        "group relative flex h-full w-full touch-manipulation select-none items-center justify-center overflow-hidden outline-none [-webkit-tap-highlight-color:transparent]",
        interactive && "cursor-pointer",
        className,
      )}
      style={{ opacity, ...style }}
    >
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 h-0 w-0"
        style={{ transform: `translate(${centerX.toFixed(2)}px, ${centerY.toFixed(2)}px)` }}
      >
        {content.map((item, index) => {
          const rest = restPose(settings, index);
          const alpha = rest.alpha < 0.002 ? 0 : rest.alpha;
          return (
            <div
              key={index}
              ref={(node) => {
                getEngine().cards[index] = node;
              }}
              aria-hidden={index === 0 ? "false" : "true"}
              className={cn("absolute left-0 top-0", cardClassName)}
              style={{
                width: cardWidth,
                height: cardHeight,
                marginLeft: -cardWidth / 2,
                marginTop: -cardHeight / 2,
                borderRadius,
                padding,
                background: frame,
                boxShadow: shadow,
                transform: transformOf(rest),
                opacity: alpha,
                zIndex: total - index,
                visibility: alpha === 0 ? "hidden" : "visible",
              }}
            >
              <div
                className="relative h-full w-full overflow-hidden"
                style={{ borderRadius: innerRadius, boxShadow: hairline, background: builtin ? panel : undefined }}
              >
                {builtin ? (
                  <div
                    className="flex h-full w-full items-center justify-center font-semibold tabular-nums leading-none tracking-[-0.05em]"
                    style={{ color: ink, fontSize: Math.round(Math.min(cardWidth, cardHeight) * 0.26) }}
                  >
                    {item}
                  </div>
                ) : (
                  item
                )}
              </div>
              <div
                ref={(node) => {
                  getEngine().shades[index] = node;
                }}
                className="pointer-events-none absolute inset-0"
                style={{ borderRadius, background: "#000", opacity: rest.shade }}
              />
            </div>
          );
        })}
        <div
          className="absolute left-0 top-0 opacity-0 transition-opacity duration-150 group-data-[ring=true]:opacity-100"
          style={{
            width: cardWidth + 12,
            height: cardHeight + 12,
            marginLeft: -cardWidth / 2 - 6,
            marginTop: -cardHeight / 2 - 6,
            borderRadius: borderRadius + 6,
            boxShadow: `0 0 0 2px ${ink}`,
            zIndex: total + 1,
          }}
        />
      </div>
      <span
        ref={liveRef}
        aria-live="polite"
        className="pointer-events-none absolute h-px w-px overflow-hidden whitespace-nowrap opacity-0 [clip:rect(0_0_0_0)]"
      />
    </div>
  );
};

export { ClickStack };
export default ClickStack;
