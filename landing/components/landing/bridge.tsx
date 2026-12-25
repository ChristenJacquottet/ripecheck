import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { CONTAINER } from "@/lib/layout";
import { CASE_STUDY_URL, EVIDENCE, LIGHTING_ROWS } from "@/lib/facts";
import { cn } from "@/lib/utils";

const STACK = ["PyTorch", "ONNX", "Core ML", "Web Workers"] as const;

/** The clean-trained colour-and-texture baseline: the single metric shown on the home page. */
const TEASER = LIGHTING_ROWS.find((row) => row.id === "hgb-clean") ?? LIGHTING_ROWS[2];

/**
 * The page's single dark band, for engineers and the curious. It carries the only metric on
 * the home page and hands off to /evidence (and an optional, fail-closed case study link).
 */
export function Bridge() {
  return (
    <section
      id="bridge"
      aria-labelledby="bridge-title"
      className="slant-l relative bg-skin pb-[calc(var(--slant)+6.5rem)] pt-[calc(var(--slant)+5.5rem)] text-crema"
    >
      <div className={cn(CONTAINER, "grid items-center gap-14 lg:grid-cols-[1.1fr_0.9fr]")}>
        <div>
          <h2 id="bridge-title" className="text-[clamp(2.6rem,6vw,5.25rem)] text-zing">
            Built like it matters.
          </h2>
          <p className="mt-6 max-w-[44ch] text-[clamp(1.05rem,1.6vw,1.3rem)] leading-relaxed text-mint">
            For engineers and the curious: the on-device pipeline, the release gate our best model
            failed, and why a simple colour-and-texture model fell apart under store-like light.
          </p>
          <ul aria-label="Stack" className="mt-7 flex flex-wrap gap-2.5">
            {STACK.map((item) => (
              <li
                key={item}
                className="rounded-full border-2 border-leaf px-3.5 py-2 text-[15px] font-bold leading-none text-crema"
              >
                {item}
              </li>
            ))}
          </ul>
          <div className="mt-9 flex flex-wrap items-center gap-4">
            <Link href={EVIDENCE.overview} className="pill pill-zing">
              Read the evidence
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </Link>
            <span className="font-mono text-[13px] text-mint">/evidence</span>
          </div>
        </div>

        <div className="-rotate-[1.5deg] rounded-[24px] border-2 border-zing bg-skin-2 p-7 shadow-[6px_6px_0_#C6F432] sm:p-8">
          <p
            className="flex flex-wrap items-baseline gap-x-3 font-display text-[clamp(2.5rem,4.4vw,3.6rem)] font-extrabold leading-none tracking-[-0.03em] text-sun"
            aria-label={`${TEASER.studio.toFixed(3)} on clean studio photos, ${TEASER.store.toFixed(3)} under simulated store-like light`}
          >
            <span>{TEASER.studio.toFixed(3)}</span>
            <span className="text-chili" aria-hidden="true">
              →
            </span>
            <span>{TEASER.store.toFixed(3)}</span>
          </p>
          <div className="mt-3 flex flex-col justify-between gap-1 text-[14.5px] font-semibold text-[#C9D9C6] sm:flex-row sm:gap-3">
            <span>Clean studio photos</span>
            <span>Simulated store-like light</span>
          </div>
          <p className="mt-5 text-[15.5px] leading-relaxed text-[#C9D9C6]">
            Macro recall of a simple colour-and-texture model, scored on studio photos with the
            lighting changed in software. Not phone evidence; the full table and its caveats live on{" "}
            <Link href={EVIDENCE.lighting} className="font-bold text-crema underline underline-offset-4">
              the evidence page
            </Link>
            .
          </p>
          {CASE_STUDY_URL ? (
            <a
              href={CASE_STUDY_URL}
              rel="noreferrer"
              className="mt-6 inline-flex items-center gap-2 rounded-full border-2 border-sun px-4 py-2.5 text-[15.5px] font-bold text-sun hover:bg-sun hover:text-skin"
            >
              Engineering case study
              <ArrowUpRight className="size-4" strokeWidth={2.6} aria-hidden="true" />
            </a>
          ) : (
            <span
              aria-disabled="true"
              title="Not published yet"
              className="mt-6 inline-flex items-center gap-2 rounded-full border-2 border-dashed border-sun px-4 py-2.5 text-[15.5px] font-bold text-sun"
            >
              Engineering case study · coming soon
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
