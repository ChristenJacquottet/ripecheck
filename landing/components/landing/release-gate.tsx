import Link from "next/link";
import { CheckPit, UnearnedPit } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { CASE_STUDY_URL, EVIDENCE, GATE } from "@/lib/facts";

const PASSED = GATE.allCriteria.filter((item) => item.pass);
const FAILED = GATE.allCriteria.filter((item) => !item.pass);

/**
 * Why there is no answer yet, as a score anyone can read: ten marks, seven of them earned, and
 * what the other three mean. The full table lives on /evidence.
 */
export function ReleaseGate() {
  return (
    <section id="gate" aria-labelledby="gate-title" className="fit on-skin bg-skin text-paper max-lg:pb-[calc(var(--slant)+4rem)] max-lg:pt-20 lg:pb-[calc(var(--slant)+var(--fit-pad))]">
      <div className={CONTAINER}>
        <h2 id="gate-title" className="text-[clamp(2.5rem,min(4.6vw,7.4svh),3.75rem)]">
          Our model passed {PASSED.length} of {GATE.totalCount} tests.
          <br /> It needs all {GATE.totalCount}.
        </h2>
        <p className="mt-4 max-w-[44rem] text-[1.125rem] leading-[1.45] text-mint">
          We trained a model to judge ripeness, then set it ten tests. Until it passes every one, the
          scanner won&rsquo;t use it, and won&rsquo;t guess.
        </p>

        <ul className="mt-10 grid grid-cols-5 gap-y-3 sm:grid-cols-10 lg:mt-[clamp(1rem,3.5svh,3rem)]">
          {[...PASSED, ...FAILED].map((item) => (
            <li key={item.criterion} className="grid place-items-center">
              {item.pass ? (
                <CheckPit className="size-full max-w-[min(6.75rem,10svh)] text-lime" />
              ) : (
                <UnearnedPit className="size-full max-w-[min(6.75rem,10svh)] text-paper" />
              )}
              <span className="sr-only">
                {item.plain}: {item.pass ? "passed" : "not passed yet"}
              </span>
            </li>
          ))}
        </ul>

        <h3 className="mt-10 text-[1.5rem] lg:mt-[clamp(0.75rem,2.75svh,2.5rem)]">What it still has to get right</h3>
        <ul className="mt-4 grid gap-4 md:grid-cols-3 lg:mt-3">
          {FAILED.map((item) => (
            <li key={item.criterion} className="rounded-[1.25rem] border-2 border-dashed border-paper/55 px-5 py-4 lg:py-3.5">
              <p className="text-[1.125rem] font-semibold leading-snug">{item.plain}</p>
              <p className="mt-1 text-[1rem] leading-[1.45] text-mint">{item.gap}</p>
            </li>
          ))}
        </ul>

        <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4 lg:mt-[clamp(1rem,2.75svh,2.25rem)]">
          <Link href={EVIDENCE.gate} className="btn btn-lime">
            See all ten tests
          </Link>
          {CASE_STUDY_URL ? (
            <a href={CASE_STUDY_URL} rel="noreferrer" className="link inline-flex min-h-11 items-center">
              Engineering case study
            </a>
          ) : null}
          <p className="text-[0.9375rem] text-mint">
            Tested on 5,192 studio photos of 201 avocados. No phone photos scored yet.
          </p>
        </div>
      </div>
    </section>
  );
}
