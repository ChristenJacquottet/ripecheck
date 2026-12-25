"use client";

import { useEffect, useRef, useState } from "react";
import { Lightbulb, ScanSearch } from "lucide-react";
import BendingMarquee from "@/components/react-bits/bending-marquee";
import FanHover, { type FanHoverItem } from "@/components/react-bits/fan-hover";
import ClickStack from "@/components/react-bits/click-stack";
import { EditorialLabel } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";
import {
  EDITORIAL_LABEL,
  KITCHEN_TIP_LABEL,
  STAGE_GUIDE,
  type StageGuideItem,
} from "@/lib/facts";
import { cn } from "@/lib/utils";

const MARQUEE_ITEMS = ["Firm", "Breaking", "Ripe", "Overripe", "Pixels stay on your phone"];

/** Slanted dark-skin band that bends away at the edges; freezes in place for reduced motion. */
export function StageMarquee() {
  return (
    <div aria-hidden="true" className="relative z-20 h-0 overflow-x-clip overflow-y-visible">
      <div className="absolute -left-[6vw] -right-[6vw] top-[calc(var(--slant)*-1-3rem)] h-[78px] -rotate-[2.2deg] sm:top-[calc(var(--slant)*-1-3.75rem)] sm:h-[100px]">
        <BendingMarquee
          items={MARQUEE_ITEMS}
          separator="●"
          bandColor="#0B3D22"
          color="#FFFBEA"
          markColor="#C6F432"
          fontSize={40}
          fontWeight={800}
          letterSpacing={-0.5}
          lineHeight={1.1}
          bandPadding={24}
          itemGap={30}
          panelWidth={860}
          panelHeight={100}
          bend={26}
          depth={-90}
          perspective={1100}
          shading={0.22}
          speed={30}
          markSway={10}
          draggable={false}
          pauseOnHover={false}
          className="font-display"
        />
      </div>
    </div>
  );
}

/** Editorial stage photo set on the studio paper so the cutout blends into the sticker. */
function StagePhoto({ stage, compact = false }: { stage: StageGuideItem; compact?: boolean }) {
  return (
    <div className="relative h-full w-full bg-paper">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={stage.image}
        alt=""
        width={1024}
        height={1024}
        loading="lazy"
        decoding="async"
        draggable={false}
        className="absolute inset-0 h-full w-full scale-[1.12] object-cover mix-blend-multiply"
      />
      <span
        className={cn(
          "absolute left-3 top-3 inline-flex items-center gap-2 rounded-full border-2 border-skin bg-white font-display font-extrabold tracking-[-0.02em]",
          compact ? "px-3 py-1 text-[17px]" : "px-3 py-1.5 text-[18px]",
        )}
      >
        <span className="size-3 rounded-full border-2 border-skin" style={{ background: stage.dot }} />
        {stage.name}
      </span>
      <span className="absolute inset-x-2.5 bottom-2.5 flex justify-center">
        <EditorialLabel className="whitespace-normal text-center text-[10px] leading-tight" />
      </span>
    </div>
  );
}

function TipBackCard({ stage }: { stage: StageGuideItem }) {
  return (
    <div className="flex h-full w-full flex-col justify-between bg-sun p-3.5">
      <Lightbulb className="size-6" strokeWidth={2.4} aria-hidden="true" />
      <span className="font-display text-[17px] font-extrabold leading-tight">Kitchen tip</span>
      <span className="sr-only">{stage.tip}</span>
    </div>
  );
}

function ScanBackCard() {
  return (
    <div className="flex h-full w-full flex-col justify-between bg-market p-3.5 text-white">
      <ScanSearch className="size-6" strokeWidth={2.4} aria-hidden="true" />
      <span className="font-display text-[17px] font-extrabold leading-tight">Run it →</span>
    </div>
  );
}

/** Readable caption under each fanned deck: name, kitchen tip, and the sample call to action. */
function DeckFooter({ stage }: { stage: StageGuideItem }) {
  return (
    <div className="mt-5 text-left">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[28px] font-extrabold leading-none tracking-[-0.03em]">{stage.name}</span>
        <span className="size-7 shrink-0 rounded-full border-2 border-skin" style={{ background: stage.dot }} />
      </div>
      <div className="mt-3 rounded-[12px] border-[1.5px] border-dashed border-skin bg-white px-3 py-2.5">
        <p className="text-[15px] font-semibold leading-snug">{stage.tip}</p>
        <p className="mt-1 text-[11.5px] leading-snug text-moss">{KITCHEN_TIP_LABEL}</p>
      </div>
      <span className="pill pill-sm mt-4 w-full">
        Run this sample <span className="arrow" aria-hidden="true">→</span>
      </span>
    </div>
  );
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Phones and tablets: a tap-through ClickStack plus a live detail card for the front stage. */
function StageStack() {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [index, setIndex] = useState(0);
  const cardWidth = Math.round(Math.max(200, Math.min(300, width - 56)));
  const cardHeight = Math.round(cardWidth * 1.1);
  const stage = STAGE_GUIDE[((index % STAGE_GUIDE.length) + STAGE_GUIDE.length) % STAGE_GUIDE.length];

  return (
    <div className="mx-auto mt-10 grid max-w-[560px] gap-8 lg:hidden">
      <div ref={ref} className="squish w-full" style={{ height: cardHeight + 64 }}>
        {width > 0 ? (
          <ClickStack
            items={STAGE_GUIDE.map((item) => (
              <StagePhoto key={item.id} stage={item} compact />
            ))}
            cardWidth={cardWidth}
            cardHeight={cardHeight}
            spreadX={12}
            spreadY={-14}
            visibleCount={4}
            depthScale={0.05}
            depthShade={0.04}
            rotation={3}
            borderRadius={22}
            cardPadding={2}
            cardColor="#0B3D22"
            panelColor="#FFFDF5"
            shadowBlur={16}
            shadowOpacity={0.18}
            exitBlur={4}
            theme="light"
            onChange={setIndex}
            ariaLabel="Four ripeness stages. Tap, or press Enter, to bring the next stage to the front."
          />
        ) : null}
      </div>

      <div
        className="sticker relative p-5"
        style={{ background: `linear-gradient(160deg, ${stage.tint} 0%, #ffffff 70%)` }}
        aria-live="polite"
      >
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[30px] font-extrabold leading-none tracking-[-0.03em]">{stage.name}</p>
          <span className="text-[13px] font-bold text-moss">Tap the stack for the next stage</span>
        </div>
        <div className="mt-4 rounded-[12px] border-[1.5px] border-dashed border-skin bg-white px-3.5 py-3">
          <p className="text-[16px] font-semibold leading-snug">{stage.tip}</p>
          <p className="mt-1 text-[12px] leading-snug text-moss">{KITCHEN_TIP_LABEL}</p>
        </div>
        <p className="mt-3 text-[15px] leading-snug">
          <strong className="font-bold">RipeCheck looks at:</strong> {stage.looksAt}
        </p>
        <a href={stage.sampleUrl} rel="noreferrer" className="pill pill-sm mt-4 w-full">
          Run this sample <span className="arrow" aria-hidden="true">→</span>
        </a>
      </div>
    </div>
  );
}

const DECKS: FanHoverItem[] = STAGE_GUIDE.map((stage) => ({
  label: stage.name,
  detail: `Run the ${stage.name} sample in the web scanner`,
  href: stage.sampleUrl,
  cards: [
    <StagePhoto key="photo" stage={stage} />,
    <TipBackCard key="tip" stage={stage} />,
    <ScanBackCard key="scan" />,
  ],
  footer: <DeckFooter stage={stage} />,
}));

/** "Meet the four stages": FanHover decks on desktop, ClickStack on touch-sized screens. */
export function StageGuide() {
  return (
    <section
      id="stages"
      aria-labelledby="stages-title"
      className="slant-l relative bg-crema pb-[calc(var(--slant)+6rem)] pt-[calc(var(--slant)+6.5rem)] sm:pt-[calc(var(--slant)+7rem)]"
    >
      <div className={CONTAINER}>
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="eyebrow">Sample avocados</span>
            <h2 id="stages-title" className="mt-5 text-[clamp(2.6rem,6vw,5rem)]">
              Meet the four stages
            </h2>
            <p className="mt-4 max-w-[42ch] text-[clamp(1.05rem,1.6vw,1.3rem)] leading-snug text-moss">
              From firm to overripe. Pick a stage, read the kitchen tip, then send that drawn sample
              through the real scanner and watch it answer honestly.
            </p>
          </div>
          <p className="hidden text-[15px] font-semibold text-moss lg:block">Hover a deck to fan it · click to run it</p>
        </div>

        <ul className="sr-only">
          {STAGE_GUIDE.map((stage) => (
            <li key={stage.id}>
              {stage.name}: {stage.tip} ({KITCHEN_TIP_LABEL}.) RipeCheck looks at: {stage.looksAt}
            </li>
          ))}
        </ul>

        <div className="mt-8 hidden lg:block">
          <FanHover
            items={DECKS}
            spread={22}
            lift={14}
            layers={3}
            layerStep={6}
            layerColor="#C8E66A"
            aspectRatio={0.8}
            borderRadius={20}
            gap={28}
            dimOpacity={0.45}
            blur={2}
            ariaLabel="Four ripeness stages: open a drawn sample in the web scanner"
            className="fan-squish"
          />
        </div>

        <StageStack />

        <p className="mx-auto mt-12 max-w-[60ch] text-center text-[14px] leading-snug text-moss">
          Stage photos: {EDITORIAL_LABEL.toLowerCase()}. Tips: {KITCHEN_TIP_LABEL.toLowerCase()}.
          Every sample run ends in &ldquo;No ripeness model yet&rdquo; today.
        </p>
      </div>
    </section>
  );
}
