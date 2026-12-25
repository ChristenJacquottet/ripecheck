import { ArrowDown } from "lucide-react";
import { EditorialLabel, IphoneChip, QrHandoffCard, ScanPill } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";
import { cn } from "@/lib/utils";

/**
 * Adapted from React Bits Pro cta-13, restyled for Sunlit Market: a leaf-to-sun closing panel
 * with the editorial avocado duo, the scan pill, and the desktop QR handoff.
 */
export default function CTA13() {
  return (
    <section
      id="try"
      aria-labelledby="close-title"
      className="slant-r relative bg-[linear-gradient(90deg,#7CC576_0%,#FFF27A_40%,#FFF27A_60%,#7CC576_100%)] pb-[calc(var(--slant)+6rem)] pt-[calc(var(--slant)+5.5rem)]"
    >
      <div className={cn(CONTAINER, "grid items-center gap-12 lg:grid-cols-[1.15fr_0.85fr]")}>
        <div className="text-center lg:text-left">
          <h2 id="close-title" className="text-[clamp(3rem,6.4vw,6.25rem)] leading-[0.92]">
            Go meet <span className="inline-block -rotate-3">an avocado.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-[38ch] text-[clamp(1.1rem,1.6vw,1.3rem)] leading-snug lg:mx-0">
            Open the scanner, point it at the fruit bowl, and see exactly how an honest camera
            behaves.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3.5 sm:flex-row sm:flex-wrap lg:justify-start">
            <ScanPill className="w-full sm:w-auto" />
            <a href="#stages" className="pill pill-ghost w-full sm:w-auto">
              Meet the four stages
              <ArrowDown className="arrow size-4" strokeWidth={2.6} aria-hidden="true" />
            </a>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-5 lg:justify-start">
            <QrHandoffCard
              className="rotate-[2.5deg]"
              title="Scan to open on your phone"
              body="Same scanner, right in your phone's browser."
            />
            <IphoneChip />
          </div>
        </div>

        <figure className="sticker mx-auto w-full max-w-[400px] rotate-3 p-3">
          <div className="overflow-hidden rounded-[14px] bg-[#FFFBEA]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/editorial/hero-avocado-duo.jpg"
              alt="A whole ripe Hass avocado beside a freshly halved one with a glossy pit."
              width={1024}
              height={1024}
              loading="lazy"
              decoding="async"
              className="block aspect-square w-full object-cover mix-blend-multiply"
            />
          </div>
          <figcaption className="mt-3 flex justify-center">
            <EditorialLabel className="whitespace-normal text-center" />
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
