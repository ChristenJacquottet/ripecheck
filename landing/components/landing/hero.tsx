import { QrHandoff, ScanButton } from "@/components/landing/actions";
import { Phone } from "@/components/landing/phone";
import { CameraScreen } from "@/components/landing/screens";
import { CONTAINER } from "@/lib/layout";
import { CAMERA_SCREEN, HERO_PHONE_CAPTION, RECALL_GATE } from "@/lib/facts";
import { cn } from "@/lib/utils";

/**
 * Opens on the header's own green, so the two read as one surface, and mirrors the closing
 * section. The phone steps up in size with the height of the window, never past it.
 */
export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="fit on-skin overflow-hidden border-b-[10px] border-lime bg-market text-paper max-lg:py-10"
    >
      <div className={cn(CONTAINER, "grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_auto]")}>
        <div>
          <h1 id="hero-title">
            <span className="-ml-[0.05em] block text-[clamp(4rem,min(11.5vw,17svh),9.25rem)] leading-[0.92] tracking-[-0.045em]">
              Ripe yet?
            </span>{" "}
            <span className="mt-4 block max-w-[15ch] text-[clamp(1.875rem,min(4.1vw,6.4svh),3.25rem)] leading-[1.06]">
              We&rsquo;ll only say when we actually know.
            </span>
          </h1>
          <p className="mt-5 max-w-[36rem] text-[1.125rem] leading-[1.5]">
            RipeCheck is an avocado camera that runs entirely on your phone, and we refuse to ship a
            model that guesses. v1 missed our {RECALL_GATE.threshold.toFixed(2)} release bar, so v2 goes
            after real phone photos next. The camera, <span className="whitespace-nowrap">auto-framing</span> and photo check are live.
          </p>
          <div className="mt-7 flex flex-col gap-x-7 gap-y-3 sm:flex-row sm:items-center">
            <ScanButton className="btn-lime" />
            <a href="#stages" className="link inline-flex min-h-11 items-center justify-center text-[1.0625rem]">
              See all four stages
            </a>
          </div>
          <QrHandoff className="mt-7" />
        </div>

        <figure className="flex flex-col items-center lg:pr-6 xl:pr-16">
          <Phone
            label={`The RipeCheck web scanner with an avocado framed in its camera view. ${CAMERA_SCREEN.status}. ${CAMERA_SCREEN.chip}.`}
            className="[--s:0.66] min-[390px]:[--s:0.72] lg:[--s:0.53] lg:tall-0:[--s:0.56] lg:tall-1:[--s:0.63] lg:tall-2:[--s:0.7] lg:tall-3:[--s:0.78]"
          >
            <CameraScreen />
          </Phone>
          <figcaption className="mt-3 translate-y-4 max-w-[20rem] text-balance text-center text-[0.875rem] leading-snug">{HERO_PHONE_CAPTION.value}</figcaption>
        </figure>
      </div>
    </section>
  );
}
