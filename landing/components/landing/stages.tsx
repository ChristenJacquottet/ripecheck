import { ShieldOff } from "lucide-react";
import { StageSlider } from "@/components/landing/stage-slider";
import { CONTAINER } from "@/lib/layout";
import { EDITORIAL_LABEL, KITCHEN_TIP_LABEL, REFUSAL_COPY, STAGE_GUIDE } from "@/lib/facts";

/** The page's one interactive idea: the avocado changes, the honest answer does not. */
export function Stages() {
  return (
    <section
      id="stages"
      aria-labelledby="stages-title"
      className="fit bg-paper pb-[calc(var(--slant)+4rem)] pt-16 lg:pb-[calc(var(--slant)+var(--fit-pad))]"
    >
      <div className={CONTAINER}>
        <StageSlider
          stages={STAGE_GUIDE}
          photoLabel={EDITORIAL_LABEL}
          tipLabel={KITCHEN_TIP_LABEL}
          intro={
            <>
              <h2 id="stages-title" className="text-[clamp(2.5rem,min(4.6vw,7.4svh),3.75rem)]">
                Four stages, one honest answer
              </h2>
              <p className="mt-4 max-w-[34rem] text-[1.125rem] leading-[1.5] text-moss">
                Slide from firm to overripe. The avocado changes. The answer doesn&rsquo;t, because
                no ripeness model has passed our tests yet.
              </p>
            </>
          }
          answer={
            <div className="sticker mt-5 flex items-center gap-4 px-5 py-4">
              <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-lime/45">
                <ShieldOff className="size-5" />
              </span>
              <p>
                <span className="block text-[0.9375rem] text-moss">What RipeCheck says today</span>
                <span className="font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] sm:text-[1.5rem]">
                  {REFUSAL_COPY.headline}
                </span>
              </p>
            </div>
          }
        />
      </div>
    </section>
  );
}
