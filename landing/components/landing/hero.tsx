"use client";

import { ArrowDown } from "lucide-react";
import StaggeredText from "@/components/react-bits/staggered-text";
import { Phone } from "@/components/landing/phone";
import { EditorialLabel, IphoneChip, QrHandoffCard, ScanPill } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";
import { HERO_PHONE_CAPTION, REFUSAL_COPY } from "@/lib/facts";
import { cn } from "@/lib/utils";

const HEADLINE = "Ripe yet? We'll only say when we actually know.";

/** Redrawn RipeCheck scanner screen: sunlit viewfinder over a drawn sample, honest status chips. */
function HeroScreen() {
  return (
    <div className="absolute inset-0 flex flex-col items-center bg-[radial-gradient(120%_70%_at_50%_42%,#FFF7B8_0%,#FFF27A_35%,#C8E66A_72%,#7CC576_100%)]">
      <div className="flex w-full items-center justify-between px-6 pt-[66px]">
        <span className="font-display text-[24px] font-extrabold tracking-[-0.02em]">RipeCheck</span>
        <span className="inline-flex items-center gap-2 rounded-full border-2 border-skin bg-white px-3 py-1.5 text-[15px] font-bold">
          <span className="size-2.5 rounded-full border-2 border-skin bg-chili" />
          {REFUSAL_COPY.statusNoModel}
        </span>
      </div>

      <div className="relative mt-14 grid size-[292px] place-items-center">
        {(["left-0 top-0 rounded-tl-[22px] border-b-0 border-r-0", "right-0 top-0 rounded-tr-[22px] border-b-0 border-l-0", "bottom-0 left-0 rounded-bl-[22px] border-r-0 border-t-0", "bottom-0 right-0 rounded-br-[22px] border-l-0 border-t-0"] as const).map(
          (corner) => (
            <span
              key={corner}
              className={cn(
                "absolute z-10 size-[56px] border-[7px] border-white [filter:drop-shadow(2px_2px_0_#0B3D22)]",
                corner,
              )}
            />
          ),
        )}
        <div className="size-[232px] overflow-hidden rounded-[26px] border-[3px] border-skin bg-[#E9E4D2]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/samples/ripe.png" alt="" width={480} height={640} className="h-full w-full object-cover" />
        </div>
        <span className="scan-line absolute inset-x-[22px] z-10 h-[4px] rounded-full bg-white shadow-[0_0_0_2px_#0B3D22,0_0_22px_6px_rgba(255,255,255,0.8)]" />
        <span className="micro absolute -bottom-11 left-1/2 -translate-x-1/2 whitespace-nowrap text-[14px]">
          Drawn sample, not a photo
        </span>
      </div>

      <p className="mt-[84px] max-w-[300px] rounded-full bg-skin px-5 py-3 text-center text-[16px] font-bold leading-tight text-crema">
        {REFUSAL_COPY.liveChipNoModel}
      </p>
      <span className="mb-[38px] mt-auto block size-[86px] rounded-full border-[3px] border-skin bg-white shadow-[inset_0_0_0_6px_#fff,inset_0_0_0_10px_#0B3D22]" />
    </div>
  );
}

/**
 * Sunlit Market hero: leaf to sun gradient, a StaggeredText headline, the React Bits Device
 * scanner with its research-preview sticker, an editorial avocado highlight, and the QR handoff.
 */
export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="relative overflow-hidden bg-[linear-gradient(90deg,#7CC576_0%,#FFF27A_38%,#FFF27A_62%,#7CC576_100%)] pb-[calc(var(--slant)+7.5rem)] pt-28 sm:pt-32 lg:pt-36"
    >
      <div className={cn(CONTAINER, "relative grid items-center gap-14 lg:grid-cols-[1.08fr_0.92fr] lg:gap-8")}>
        <div className="relative z-10 min-w-0">
          <span className="eyebrow">
            <span aria-hidden="true" className="size-2.5 rounded-full border-2 border-skin bg-dragonfruit" />
            Research preview · runs on your phone
          </span>

          <h1 id="hero-title" className="mt-7">
            <span className="sr-only">{HEADLINE}</span>
            <span aria-hidden="true" className="block">
              <StaggeredText
                as="span"
                text="Ripe yet?"
                segmentBy="chars"
                delay={35}
                duration={0.6}
                direction="bottom"
                blur={false}
                respectReducedMotion={true}
                className="text-[clamp(3.5rem,8.6vw,7.6rem)] leading-[0.95]"
              />
              <span className="hero-tilt mt-[0.4em] block max-w-[16ch] text-[clamp(1.85rem,3.9vw,3.45rem)] leading-[1.08]">
                <StaggeredText
                  as="span"
                  text="We'll only say when we actually know."
                  segmentBy="words"
                  delay={70}
                  duration={0.6}
                  direction="bottom"
                  blur={false}
                  respectReducedMotion={true}
                  className="[&>span:nth-child(n+5)]:[background:linear-gradient(transparent_58%,#fff_58%,#fff_92%,transparent_92%)]"
                />
              </span>
            </span>
          </h1>

          <p className="mt-8 max-w-[34rem] text-[clamp(1.05rem,1.5vw,1.25rem)] leading-[1.55]">
            Point your phone at an avocado. Everything runs on your phone and no photo is ever
            uploaded. RipeCheck is a research preview, so today it shows you how it checks and
            tells you plainly when it can&apos;t answer.
          </p>

          <div className="mt-8 flex flex-col gap-3.5 sm:flex-row sm:flex-wrap">
            <ScanPill className="w-full sm:w-auto" />
            <a href="#stages" className="pill pill-ghost w-full sm:w-auto">
              Meet the four stages
              <ArrowDown className="arrow size-4" strokeWidth={2.6} aria-hidden="true" />
            </a>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-5">
            <QrHandoffCard className="-rotate-3" />
            <IphoneChip />
          </div>
        </div>

        <div className="relative mx-auto flex w-full max-w-[540px] flex-col items-center pb-4 pt-6 lg:min-h-[680px] lg:justify-center">
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-[30%] h-[64px] w-[380px] -translate-x-1/2 rotate-[30deg] rounded-full border-2 border-skin bg-zing shadow-[4px_4px_0_#0B3D22] sm:h-[86px] sm:w-[520px]"
          />
          <span
            aria-hidden="true"
            className="absolute left-[56%] top-[42%] h-[44px] w-[360px] -translate-x-1/2 -rotate-[107deg] rounded-full border-2 border-skin bg-dragonfruit shadow-[4px_4px_0_#0B3D22] sm:h-[54px] sm:w-[470px]"
          />
          <span
            aria-hidden="true"
            className="absolute right-[2%] top-[2%] size-[78px] rounded-full border-2 border-skin bg-sun shadow-[4px_4px_0_#0B3D22] sm:size-[116px]"
          />

          <div className="relative z-10">
            <span className="absolute -right-5 -top-4 z-20 -rotate-4 whitespace-nowrap rounded-[14px] border-2 border-skin bg-dragonfruit px-4 py-2.5 font-display text-[16px] font-extrabold leading-none text-white shadow-[4px_4px_0_#0B3D22] sm:-right-9 sm:text-[18px]">
              Research preview
            </span>
            <Phone
              width="clamp(220px, 58vw, 288px)"
              label={`RipeCheck scanner screen: corner-bracket reticle over a drawn ripe avocado sample, with the chip ${REFUSAL_COPY.liveChipNoModel}.`}
              rotateY={-14}
              rotateX={4}
              rotateZ={2}
              float={0.8}
              tilt={8}
              interactive
            >
              <HeroScreen />
            </Phone>
          </div>

          <figure className="sticker relative z-20 mt-6 w-[220px] -rotate-6 p-2 sm:absolute sm:bottom-10 sm:left-0 sm:mt-0 sm:w-[180px] lg:-left-14 lg:bottom-24 lg:w-[190px] xl:-left-20 xl:w-[210px]">
            <div className="overflow-hidden rounded-[13px] bg-[#FFFBEA]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/editorial/hero-avocado-duo.jpg"
                alt="A whole ripe Hass avocado beside a freshly halved one showing golden-lime flesh and a glossy pit."
                width={1024}
                height={1024}
                fetchPriority="high"
                className="block aspect-square w-full object-cover mix-blend-multiply"
              />
            </div>
            <figcaption className="mt-2 flex">
              <EditorialLabel className="whitespace-normal text-[10.5px]" />
            </figcaption>
          </figure>

          <p className="relative z-20 mt-6 max-w-[300px] rounded-xl border-[1.5px] border-skin bg-white/80 px-3 py-2 text-center text-[13px] font-semibold leading-snug sm:mt-8">
            {HERO_PHONE_CAPTION.value}
          </p>
        </div>
      </div>
    </section>
  );
}
