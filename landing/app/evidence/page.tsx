import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CheckPit, UnearnedPit } from "@/components/landing/mark";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import {
  BRAND,
  CHECKED_BENTO,
  EVIDENCE,
  GATE,
  LIGHTING_FULL_TABLE,
  LIGHTING_META,
  PLATFORMS,
  REPO_URL,
  WEB_SCANNER_CSP_DIRECTIVES,
} from "@/lib/facts";
import { CONTAINER } from "@/lib/layout";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: `${BRAND.name} evidence: lighting, release gate, parity and privacy`,
  description:
    "Evaluation tables for RipeCheck: the lighting study, the release gate our best model failed, browser and Python parity, and the web scanner’s security policy.",
};

const SECTIONS = [
  { id: "gate", label: "Release gate" },
  { id: "lighting", label: "Lighting" },
  { id: "parity", label: "Parity" },
  { id: "privacy", label: "Privacy" },
  { id: "licence", label: "Licence" },
] as const;

const TH = "py-3 pr-4 text-left align-bottom text-[0.875rem] font-medium text-moss last:pr-0";
const TD = "py-3.5 pr-4 align-top text-[0.9375rem] last:pr-0 sm:text-[1rem]";

function Code({ children }: { children: ReactNode }) {
  return <code className="break-words font-mono text-[0.9em] text-skin">{children}</code>;
}

/** One finding: the claim and its limits on the left, the record on the right. */
function Finding({ id, title, intro, children }: { id: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid gap-x-16 gap-y-8 border-t border-rule py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:py-20"
    >
      <div>
        <h2 id={`${id}-title`} className="text-[clamp(1.875rem,3vw,2.5rem)]">
          {title}
        </h2>
        <div className="mt-4 max-w-[36rem] space-y-3 text-[1rem] leading-[1.6] text-moss">{intro}</div>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Source({ children }: { children: ReactNode }) {
  return <p className="mt-4 max-w-[44rem] text-[0.875rem] leading-relaxed text-moss">{children}</p>;
}

function Interval({ value, ci }: { value: number; ci: readonly [number, number] }) {
  return (
    <>
      {value.toFixed(3)}
      <span className="block text-[0.8125rem] text-moss">
        {ci[0].toFixed(3)}–{ci[1].toFixed(3)}
      </span>
    </>
  );
}

/**
 * On-site evidence record behind every claim on the landing page. Numbers come from
 * lib/facts.ts, which names the committed report behind each one.
 */
export default function EvidencePage() {
  const parity = [
    {
      value: CHECKED_BENTO.goldenVectors.value,
      label: "Largest preprocessing difference",
      note: "TypeScript against Python, on shared golden vectors.",
    },
    {
      value: CHECKED_BENTO.parity.value,
      label: "Same answer, browser and Python",
      note: `On ${CHECKED_BENTO.parity.photos} studio photos. Largest probability difference ${CHECKED_BENTO.parity.maxProbDiff}, ${CHECKED_BENTO.parity.statusMismatches} status mismatches. ${CHECKED_BENTO.parity.caveat}`,
    },
    {
      value: "9.6e-7",
      label: "Largest difference through the worker",
      note: "On 68 synthetic images. This smoke run is expected to fail the gate, and does.",
    },
  ];
  const tests = [
    { label: "Web unit tests", value: CHECKED_BENTO.tests.unit },
    { label: "Chromium end to end", value: CHECKED_BENTO.tests.browser },
    { label: `WebKit end to end (${CHECKED_BENTO.tests.webkitSkipped} skipped)`, value: CHECKED_BENTO.tests.webkit },
    { label: "Python tests", value: CHECKED_BENTO.tests.python },
  ];

  return (
    <>
      <SiteHeader current={EVIDENCE.overview} />
      <main id="main" className={CONTAINER}>
        <div className="pb-14 pt-12 lg:pb-20 lg:pt-20">
          <h1 className="max-w-[15ch] text-[clamp(2.75rem,6.8vw,5.5rem)] tracking-[-0.035em]">
            Every number, its source and its limits
          </h1>
          <p className="mt-6 max-w-[42rem] text-[1.1875rem] leading-[1.5]">
            All accuracy and lighting figures come from studio photographs taken with one Canon EOS
            60D in a lightbox, Hass avocados only. No phone photos have been scored yet.
            The reports named below are in the{" "}
            <a href={REPO_URL} rel="noreferrer" className="link text-market">
              public repository
            </a>
            .
          </p>
          <nav aria-label="On this page" className="mt-6">
            <ul className="flex flex-wrap gap-x-7">
              {SECTIONS.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="link inline-flex min-h-11 items-center text-[1.0625rem] text-market">
                    {section.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <Finding
          id="gate"
          title={`Release gate: ${GATE.failedCount} of ${GATE.totalCount} failed`}
          intro={
            <>
              <p>
                The candidate is <Code>hass-v1</Code>, an EfficientNet-B0 (<Code>ripecheck-stage@0.1.0</Code>, sha256{" "}
                <Code>{GATE.shaShort}</Code>). {GATE.cohortNote}
              </p>
              <ul className="space-y-1 text-skin">
                {GATE.ledger.map((item) => (
                  <li key={item.key} className="first-letter:uppercase">
                    {item.value}
                  </li>
                ))}
              </ul>
              <p>
                Next: a phone field set of {PLATFORMS.phoneFieldSet.value}, scanned daily on real
                phones with firmness and cut checks. It is planned. Only a full pass on real phone
                data may release a model.
              </p>
            </>
          }
        >
          <table className="w-full border-collapse">
            <caption className="sr-only">All ten release gate criteria with observed value, threshold and result</caption>
            <thead>
              <tr className="border-b border-skin">
                <th scope="col" className={TH}>
                  Criterion
                </th>
                <th scope="col" className={TH}>
                  Observed
                </th>
                <th scope="col" className={TH}>
                  Needs
                </th>
                <th scope="col" className={TH}>
                  Result
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {GATE.allCriteria.map((row) => (
                <tr key={row.criterion}>
                  <th scope="row" className={cn(TD, "text-left font-medium")}>
                    {row.criterion}
                  </th>
                  <td className={cn(TD, "whitespace-nowrap tabular-nums")}>{row.result}</td>
                  <td className={cn(TD, "whitespace-nowrap tabular-nums text-moss")}>{row.gate}</td>
                  <td className={cn(TD, "whitespace-nowrap font-medium", row.pass ? "text-market" : "text-fail")}>
                    <span className="inline-flex items-center gap-1">
                      {row.pass ? <CheckPit className="size-6" /> : <UnearnedPit className="size-6" />}
                      {row.pass ? "Pass" : "Fail"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Source>
            From <Code>docs/reports/2026-11-04-hass-v1-evaluation.json</Code>. Strict accuracy 0.707 (95% interval
            0.691–0.723), strict macro recall 0.703 (0.687–0.717). The gate thresholds are still proposals (
            <Code>thresholds_are_proposals: {String(GATE.thresholdsAreProposals)}</Code>).
          </Source>
        </Finding>

        <Finding
          id="lighting"
          title="Simulated store light breaks simple models"
          intro={
            <>
              <p>
                Development data only: 9,518 studio photos of 277 avocados, five-fold, grouped by
                fruit. No test looks were spent. Store light is simulated with a warm cast, −0.5 EV and
                JPEG quality 60, applied before cropping.
              </p>
              <p className="text-skin">
                Most of the gap is training, not architecture. Giving the simple HGB model the same
                augmentation as the CNN cuts its loss from −0.460 to −0.037, at the cost of lower clean
                recall. Pretraining and representation remain confounded, and edited studio photos are
                not phone evidence.
              </p>
            </>
          }
        >
          {/* Under 640px each row restacks: model on its own line, numbers below. Explicit roles keep
              the table semantics that a grid display would otherwise drop. */}
          <table role="table" className="w-full border-collapse max-sm:block">
            <caption className="sr-only">Macro recall of five models on clean studio photos and under simulated store light</caption>
            <thead role="rowgroup" className="max-sm:block">
              <tr role="row" className="border-b border-skin max-sm:grid max-sm:grid-cols-3">
                <th role="columnheader" scope="col" className={cn(TH, "max-sm:sr-only")}>
                  Model
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Studio
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Store light
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "text-right")}>
                  Change
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-rule max-sm:block">
              {LIGHTING_FULL_TABLE.map((row) => (
                <tr key={row.id} role="row" className="max-sm:grid max-sm:grid-cols-3">
                  <th role="rowheader" scope="row" className={cn(TD, "text-left font-medium max-sm:col-span-3 max-sm:pb-0")}>
                    {row.name}
                    <span className="block text-[0.875rem] font-normal text-moss">{row.subtitle}</span>
                  </th>
                  <td role="cell" className={cn(TD, "whitespace-nowrap tabular-nums max-sm:pt-2")}>
                    <Interval value={row.studio} ci={row.studioCi} />
                  </td>
                  <td role="cell" className={cn(TD, "whitespace-nowrap tabular-nums max-sm:pt-2")}>
                    <Interval value={row.store} ci={row.storeCi} />
                  </td>
                  <td
                    role="cell"
                    className={cn(
                      TD,
                      "whitespace-nowrap text-right tabular-nums max-sm:pt-2",
                      row.emphasised ? "font-semibold text-fail" : "text-moss",
                    )}
                  >
                    {row.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Source>
            {LIGHTING_META.caption.value} Small figures are 95% intervals. From <Code>docs/RESEARCH.md</Code> and{" "}
            <Code>docs/reports/2026-11-04-augmented-baselines-v1.json</Code>.
          </Source>
        </Finding>

        <Finding
          id="parity"
          title="The browser matches training"
          intro={
            <p>
              Preprocessing (<Code>ripecheck-preprocess-v1</Code>) exists twice, in TypeScript and in
              Python. Both are checked against the same golden vectors in <Code>contracts/golden/</Code>.
            </p>
          }
        >
          <dl className="divide-y divide-rule border-y border-rule">
            {parity.map((item) => (
              <div key={item.label} className="grid gap-x-8 gap-y-1 py-6 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dd className="font-display text-[2.25rem] font-semibold leading-none tracking-[-0.02em] sm:row-span-2">
                  {item.value}
                </dd>
                <dt className="text-[1.0625rem] font-medium">{item.label}</dt>
                <dd className="max-w-[38rem] text-[1rem] leading-[1.55] text-moss">{item.note}</dd>
              </div>
            ))}
          </dl>
        </Finding>

        <Finding
          id="privacy"
          title="The browser enforces privacy"
          intro={
            <>
              <p>
                This policy ships in the web scanner&rsquo;s production build (<Code>web/vite.config.ts</Code>). It is
                not a claim about this website.
              </p>
              <p>{CHECKED_BENTO.csp.note}</p>
            </>
          }
        >
          <pre
            tabIndex={0}
            aria-label="Content-Security-Policy of the web scanner"
            className="overflow-x-auto rounded-2xl bg-chrome p-5 font-mono text-[0.8125rem] leading-[1.8] sm:p-6 sm:text-[0.9375rem] text-white/75"
          >
            <code>
              {WEB_SCANNER_CSP_DIRECTIVES.map((directive, index) => (
                <span
                  key={directive}
                  className={cn("block", directive === CHECKED_BENTO.csp.highlight && "font-semibold text-lime")}
                >
                  {directive}
                  {index < WEB_SCANNER_CSP_DIRECTIVES.length - 1 ? ";" : ""}
                </span>
              ))}
            </code>
          </pre>
          <p className="mt-5 max-w-[44rem] text-[1rem] leading-[1.6] text-moss">
            Playwright also records every request across full upload, capture and sample journeys. Only
            same-origin GETs with empty bodies occur, and a build without a model requests no model,
            ONNX or WASM file.
          </p>
          <dl className="mt-8 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
            {tests.map((item) => (
              <div key={item.label} className="flex flex-col-reverse justify-end">
                <dt className="text-[0.9375rem] leading-snug text-moss">{item.label}</dt>
                <dd className="font-display text-[2.25rem] font-semibold leading-tight tracking-[-0.02em]">{item.value}</dd>
              </div>
            ))}
          </dl>
          <Source>
            From <Code>docs/VERIFICATION.md</Code>.
          </Source>
        </Finding>

        <Finding id="licence" title="Code and dataset credits" intro={<p>{BRAND.licence.value}</p>}>
          <div className="max-w-[44rem] space-y-4 text-[1.0625rem] leading-[1.6]">
            <p>
              RipeCheck is a 2026 rebuild inspired by a March 2023 experiment. No 2023 code, model
              weights, images or metrics are reused. Sample avocados in the web scanner are drawn in
              code. The avocado pictures on the landing page are AI-generated or editorial studio
              renders: not real photos, and not evaluation data.
            </p>
            <p>{BRAND.datasetCredit.value}</p>
          </div>
        </Finding>
      </main>
      <SiteFooter />
    </>
  );
}
