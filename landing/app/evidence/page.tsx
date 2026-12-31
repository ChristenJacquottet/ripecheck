import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LightingLegend, LightingTrack, MissChart } from "@/components/evidence/charts";
import { CheckPit, UnearnedPit } from "@/components/landing/mark";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import {
  BRAND,
  CHECKED_BENTO,
  DATASET,
  EVIDENCE,
  EXPLORATORY_NOTE,
  GATE,
  GATE_LOOKS,
  GATE_MISSES,
  LIGHTING_FULL_TABLE,
  LIGHTING_META,
  REPO_URL,
  V2_PLAN,
  WEB_SCANNER_CSP_DIRECTIVES,
  repoFile,
  type GateCriterion,
  type GateLook,
} from "@/lib/facts";
import { CONTAINER } from "@/lib/layout";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: `${BRAND.name} evidence: the release gate, why v1 was refused, and what v2 has to do`,
  description:
    "The engineering record behind RipeCheck: both test looks, the three criteria v1 missed, the lighting study, browser and Python parity, the security policy and the dataset. Every number links to its source.",
};

const SECTIONS = [
  { id: "gate", label: "Why v1 was refused" },
  { id: "criteria", label: "Every criterion" },
  { id: "next", label: "Road to v2" },
  { id: "lighting", label: "Lighting" },
  { id: "parity", label: "Parity" },
  { id: "privacy", label: "Privacy" },
  { id: "data", label: "Dataset" },
  { id: "licence", label: "Licence" },
] as const;

const [LOOK_1, LOOK_2] = GATE_LOOKS;
const passedIn = (look: GateLook) => look.criteria.filter((item) => item.pass).length;
const [, TEST_SPLIT] = DATASET.splits;
const count = (value: number) => value.toLocaleString("en-US");

const TH = "py-3 pr-4 text-left align-bottom text-[0.9375rem] font-medium text-moss last:pr-0";
const TD = "py-3 pr-4 align-middle text-[1rem] last:pr-0";

function Code({ children }: { children: ReactNode }) {
  return <code className="break-words font-mono text-[0.9em] text-skin">{children}</code>;
}

function Report({ path, children }: { path: string; children: ReactNode }) {
  return (
    <a href={repoFile(path)} rel="noreferrer" className="link text-market">
      {children}
    </a>
  );
}

/** One finding: the claim, then its limits beside it, then the record at full width. */
function Finding({ id, title, intro, children }: { id: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t border-rule py-12 first:border-t-0 lg:py-16">
      <div className="grid gap-x-16 gap-y-4 lg:grid-cols-2">
        <h2 id={`${id}-title`} className="max-w-[18ch] text-[clamp(2rem,3.4vw,2.75rem)]">
          {title}
        </h2>
        <div className="max-w-[38rem] space-y-3 text-[1.0625rem] leading-[1.55] text-moss lg:pt-1">{intro}</div>
      </div>
      <div className="mt-8 min-w-0 lg:mt-10">{children}</div>
    </section>
  );
}

function Source({ children }: { children: ReactNode }) {
  return <p className="mt-5 max-w-[52rem] text-[0.9375rem] leading-relaxed text-moss">{children}</p>;
}

/** One figure in the summary strip. */
function Kpi({ label, value, note, children, className }: { label: string; value: string; note: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col border-t border-paper/25 pb-6 pt-4 lg:border-l lg:border-t-0 lg:py-1 lg:pl-6", className)}>
      <dt className="text-[1rem] font-medium text-mint">{label}</dt>
      <dd className="mt-1.5 font-display text-[clamp(2.5rem,4vw,3.25rem)] font-semibold leading-none tracking-[-0.035em]">{value}</dd>
      {children}
      <dd className="mt-2.5 text-[0.9375rem] leading-snug text-mint">{note}</dd>
    </div>
  );
}

/** One small mark per criterion: a cut fruit for a pass, a dashed one for a miss. */
function Marks({ look }: { look: GateLook }) {
  const sorted = [...look.criteria].sort((a, b) => Number(b.pass) - Number(a.pass));
  return (
    <dd aria-hidden="true" className="-ml-0.5 mt-2.5 flex">
      {sorted.map((item) =>
        item.pass ? (
          <CheckPit key={item.id} className="min-w-0 max-w-[1.25rem] flex-1 shrink text-lime" />
        ) : (
          <UnearnedPit key={item.id} className="min-w-0 max-w-[1.25rem] flex-1 shrink text-paper" />
        ),
      )}
    </dd>
  );
}

/** One criterion in one look: the value and whether it passed, in shape, colour and words. */
function Outcome({ item }: { item?: GateCriterion }) {
  if (!item) return <span className="text-[0.9375rem] text-moss">Not a rule yet</span>;
  return (
    <span className={cn("flex items-center gap-1.5 font-medium tabular-nums", item.pass ? "text-skin" : "text-fail")}>
      {item.pass ? <CheckPit className="size-6 text-market" /> : <UnearnedPit className="size-6" />}
      {item.result}
      <span className="sr-only">{item.pass ? ", passed" : ", missed"}</span>
    </span>
  );
}

/** Look 2 holds every rule look 1 had, plus one, so its list is the full set of rows. */
const ROWS = LOOK_2.criteria.map((second) => ({
  id: second.id,
  name: second.id === "baseline" ? "Δ strict macro recall vs simple baseline (CI95 low)" : second.criterion,
  gate: second.gate,
  pass: second.pass,
  first: LOOK_1.criteria.find((item) => item.id === second.id),
  second,
}));
const GROUPS = [
  { name: "Missed", rows: ROWS.filter((row) => !row.pass) },
  { name: "Passed", rows: ROWS.filter((row) => row.pass) },
] as const;

function Interval({ value, ci }: { value: number; ci: readonly [number, number] }) {
  return (
    <>
      {value.toFixed(3)}
      <span className="block text-[0.875rem] text-moss">
        {ci[0].toFixed(3)}–{ci[1].toFixed(3)}
      </span>
    </>
  );
}

const PARITY = [
  {
    value: CHECKED_BENTO.parity.value,
    label: "Same answer, browser and Python",
    note: `On ${CHECKED_BENTO.parity.photos} studio photos, with ${CHECKED_BENTO.parity.statusMismatches} status mismatches. Largest probability difference ${CHECKED_BENTO.parity.maxProbDiff.replace("-", "-\u2060")}. ${CHECKED_BENTO.parity.caveat}`,
  },
  {
    value: CHECKED_BENTO.goldenVectors.value,
    label: "Largest preprocessing difference",
    note: "TypeScript against Python, on shared golden vectors.",
  },
  {
    value: "9.6e-7",
    label: "Largest difference through the worker",
    note: "On 68 synthetic images. This smoke run is expected to fail the gate, and does.",
  },
] as const;

const TESTS = [
  { label: "Web unit tests", value: CHECKED_BENTO.tests.unit },
  { label: "Chromium end to end", value: CHECKED_BENTO.tests.browser },
  { label: `WebKit end to end (${CHECKED_BENTO.tests.webkitSkipped} skipped)`, value: CHECKED_BENTO.tests.webkit },
  { label: "Python tests", value: CHECKED_BENTO.tests.python },
] as const;

/**
 * The engineering record behind the site, as a dashboard: the verdict and both looks first, then
 * why v1 was refused, then everything else. Numbers come from lib/facts.ts, which names the
 * committed report behind each one.
 */
export default function EvidencePage() {
  return (
    <>
      <SiteHeader current={EVIDENCE.overview} />
      <main id="main">
        <div className="on-skin bg-skin text-paper">
          <div className={cn(CONTAINER, "pb-8 pt-10 lg:pb-14 lg:pt-16")}>
            <div className="grid items-end gap-x-16 gap-y-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <h1 className="text-[min(2.75rem,9.4vw)] tracking-[-0.035em] sm:text-[clamp(2.75rem,4.6vw,4rem)]">
                <span className="block">We set the bar first.</span> <span className="block">Then we tested.</span>
              </h1>
              <p className="max-w-[36rem] text-[1.125rem] leading-[1.5] text-mint">
                This is the engineering record behind RipeCheck: every number, its source and its limits. All accuracy
                figures come from studio photos, and the reports are in the{" "}
                <a href={REPO_URL} rel="noreferrer" className="link text-paper">
                  public repository
                </a>
                .
              </p>
            </div>

            <dl className="mt-9 grid grid-cols-2 gap-x-6 lg:mt-14 lg:grid-cols-[1.45fr_1.15fr_1.2fr_1fr_1fr] lg:gap-x-5">
              <div className="col-span-2 flex items-center gap-3 border-t border-paper/25 py-5 lg:col-span-1 lg:border-t-0 lg:py-1">
                <UnearnedPit className="-ml-3 size-24 text-paper" />
                <div className="flex flex-col">
                  <dt className="text-[1rem] font-medium text-mint">v1 verdict</dt>
                  <dd className="mt-1.5 font-display text-[clamp(2.5rem,4vw,3.25rem)] font-semibold leading-none tracking-[-0.035em]">
                    Refused
                  </dd>
                  <dd className="mt-2.5 text-[0.9375rem] leading-snug text-mint">EfficientNet-B0, {GATE.date}</dd>
                </div>
              </div>
              {GATE_LOOKS.map((look) => (
                <Kpi key={look.id} label={`${look.name}: tests passed`} value={`${passedIn(look)}/${look.criteria.length}`} note={look.against}>
                  <Marks look={look} />
                </Kpi>
              ))}
              <Kpi label="Test photos" value={count(TEST_SPLIT.photos)} note={`studio shots of ${TEST_SPLIT.fruit} unseen avocados`} />
              <Kpi label="Phone photos" value="0" note="scored so far. Next up, for v2" />
            </dl>
          </div>
        </div>

        <div className={CONTAINER}>
          <nav aria-label="On this page" className="border-b border-rule py-3">
            <ul className="flex flex-wrap gap-x-6">
              {SECTIONS.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="link inline-flex min-h-11 items-center text-[1rem] text-market">
                    {section.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <Finding
            id="gate"
            title="Three misses, so v1 stays in the lab"
            intro={
              <p>
                A model ships only when it clears every criterion. v1 missed the same three in both looks. On each scale,
                green is where a result has to land and the orange dot is the figure the gate reads.
              </p>
            }
          >
            <ul className="grid gap-5 lg:grid-cols-3 lg:gap-6">
              {GATE_MISSES.map((miss) => (
                <li key={miss.id} className="sticker flex flex-col p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[1.5rem]">{miss.title}</h3>
                    <span className="inline-flex items-center gap-1 text-[1rem] font-semibold text-fail">
                      <UnearnedPit className="size-6" />
                      {miss.short}
                    </span>
                  </div>
                  <div className="mt-4 flex items-end justify-between gap-4">
                    <p>
                      <span className="block font-display text-[3.25rem] font-semibold leading-none tracking-[-0.035em]">
                        {miss.observed}
                      </span>
                      <span className="mt-1.5 block text-[0.9375rem] leading-snug text-moss">{miss.observedNote}</span>
                    </p>
                    <p className="shrink-0 text-right text-[0.9375rem] leading-snug text-moss">
                      Needs
                      <span className="block text-[1.0625rem] font-semibold text-skin">{miss.needs}</span>
                    </p>
                  </div>
                  <div className="mt-5">
                    <MissChart miss={miss} />
                  </div>
                  <p className="mt-4 text-[1rem] leading-[1.5]">{miss.body}</p>
                  <p className="mt-auto pt-3 text-[0.9375rem]">
                    <Report path={miss.report}>Open the report</Report>
                  </p>
                </li>
              ))}
            </ul>
          </Finding>

          <Finding
            id="criteria"
            title="Same model, tougher opponent"
            intro={
              <>
                <p>
                  Look 1 asked v1 to beat a colour histogram. Then we made the rule stricter: look 2 asked it to beat the
                  strongest simple model, chosen on development data only.
                </p>
                <p>
                  Both looks used the same {count(TEST_SPLIT.photos)} photos, so look 2 is not independent evidence. Two of
                  three allowed looks are spent.
                </p>
              </>
            }
          >
            {/* Under 640px each row restacks: criterion on its own line, figures below. Explicit roles
                keep the table semantics that a grid display would otherwise drop. */}
            <table role="table" className="w-full border-collapse max-sm:block">
              <caption className="sr-only">Every release criterion, what it needs, and v1&rsquo;s result in each test look</caption>
              <thead role="rowgroup" className="max-sm:block">
                <tr role="row" className="border-b-2 border-skin max-sm:grid max-sm:grid-cols-3">
                  <th role="columnheader" scope="col" className={cn(TH, "max-sm:sr-only")}>
                    Criterion
                  </th>
                  <th role="columnheader" scope="col" className={cn(TH, "sm:w-44")}>
                    Needs
                  </th>
                  {GATE_LOOKS.map((look) => (
                    <th key={look.id} role="columnheader" scope="col" className={cn(TH, "sm:w-40")}>
                      <span className="block text-[1.0625rem] font-semibold text-skin">{look.name}</span>
                      {passedIn(look)} of {look.criteria.length}<span className="max-[24rem]:sr-only"> passed</span>
                    </th>
                  ))}
                </tr>
              </thead>
              {GROUPS.map((group) => (
                <tbody key={group.name} role="rowgroup" className="max-sm:block">
                  <tr role="row" className="max-sm:block">
                    <th
                      role="rowheader"
                      scope="rowgroup"
                      colSpan={4}
                      className={cn(
                        "pb-1 pt-6 text-left font-display text-[1.25rem] font-semibold tracking-[-0.02em] max-sm:block",
                        group.name === "Missed" && "text-fail",
                      )}
                    >
                      {group.name}
                    </th>
                  </tr>
                  {group.rows.map((row) => (
                    <tr key={row.id} role="row" className="border-b border-rule max-sm:grid max-sm:grid-cols-3">
                      <th role="rowheader" scope="row" className={cn(TD, "text-left font-medium max-sm:col-span-3 max-sm:pb-0")}>
                        {row.name}
                      </th>
                      <td role="cell" className={cn(TD, "tabular-nums text-moss max-sm:self-center max-sm:text-[0.9375rem]")}>
                        {row.gate}
                      </td>
                      <td role="cell" className={cn(TD, "max-sm:self-center")}>
                        <Outcome item={row.first} />
                      </td>
                      <td role="cell" className={cn(TD, "max-sm:self-center")}>
                        <Outcome item={row.second} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
            <Source>
              From the <Report path={LOOK_1.report}>look 1</Report> and <Report path={LOOK_2.report}>look 2</Report>{" "}
              evaluation files. Strict accuracy 0.707 (95% interval 0.691–0.723), strict macro recall 0.703 (0.687–0.717).
              HGB is a gradient-boosted model on 89 colour and texture features. The reports still mark the thresholds as
              proposals (<Code>thresholds_are_proposals: {String(GATE.thresholdsAreProposals)}</Code>).
            </Source>
            <Source>{EXPLORATORY_NOTE.value}</Source>
          </Finding>

          <Finding
            id="next"
            title="What v2 has to do"
            intro={
              <p>
                v1 only ever saw studio photos. v2 has to earn its release on real phones, through the same gate. The
                capture tools are built, and the photos are next.
              </p>
            }
          >
            <ol className="grid gap-x-6 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
              {V2_PLAN.map((step) => {
                const built = step.state === "Built";
                return (
                  <li key={step.title} className={cn("border-t-4 pt-4", built ? "border-market" : "border-dashed border-moss/60")}>
                    <p className={cn("flex items-center gap-1.5 text-[1rem] font-semibold", built ? "text-market" : "text-moss")}>
                      {built ? <CheckPit className="-ml-1 size-7" /> : <UnearnedPit className="-ml-1 size-7" />}
                      {step.state}
                    </p>
                    <h3 className="mt-2 text-[1.5rem]">{step.title}</h3>
                    <p className="mt-2 text-[1rem] leading-[1.5] text-moss">{step.body}</p>
                  </li>
                );
              })}
            </ol>
          </Finding>

          <Finding
            id="lighting"
            title="Simulated store light breaks simple models"
            intro={
              <>
                <p>
                  The best simple model beats the neural network in the studio, then collapses when the same photos are
                  edited to look like a shop.
                </p>
                <p>
                  Most of that gap is training, not architecture. With the network&rsquo;s own augmentation, HGB loses 0.037
                  instead of 0.460, but its studio recall drops too.
                </p>
              </>
            }
          >
            <LightingLegend className="mb-4" />
            <table role="table" className="w-full border-collapse max-lg:block">
              <caption className="sr-only">Macro recall of five models on clean studio photos and under simulated store light</caption>
              <thead role="rowgroup" className="max-lg:sr-only">
                <tr role="row" className="border-b-2 border-skin">
                  <th role="columnheader" scope="col" className={TH}>
                    Model
                  </th>
                  <th role="columnheader" scope="col" aria-label="Chart" className={cn(TH, "w-[38%]")}>
                    <span aria-hidden="true" className="relative block h-[1.5em] font-normal tabular-nums">
                      {[0.25, 0.5, 0.75].map((tick) => (
                        <span key={tick} className="absolute -translate-x-1/2" style={{ left: `${((tick - 0.2) / 0.65) * 100}%` }}>
                          {tick.toFixed(2)}
                        </span>
                      ))}
                    </span>
                  </th>
                  <th role="columnheader" scope="col" className={cn(TH, "pl-6")}>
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
              <tbody role="rowgroup" className="divide-y divide-rule max-lg:block max-lg:border-t-2 max-lg:border-skin">
                {LIGHTING_FULL_TABLE.map((row) => (
                  <tr key={row.id} role="row" className="max-lg:grid max-lg:grid-cols-3 max-lg:py-3">
                    <th role="rowheader" scope="row" className={cn(TD, "text-left font-medium max-lg:col-span-3 max-lg:py-1")}>
                      {row.name}
                      <span className="block text-[0.9375rem] font-normal text-moss">{row.subtitle}</span>
                    </th>
                    <td role="cell" className={cn(TD, "max-lg:col-span-3 max-lg:py-1 max-lg:pr-0")}>
                      <LightingTrack row={row} />
                    </td>
                    <td role="cell" className={cn(TD, "whitespace-nowrap tabular-nums max-lg:py-1 lg:pl-6")}>
                      <span className="block text-[0.875rem] text-moss lg:hidden">Studio</span>
                      <Interval value={row.studio} ci={row.studioCi} />
                    </td>
                    <td role="cell" className={cn(TD, "whitespace-nowrap tabular-nums max-lg:py-1")}>
                      <span className="block text-[0.875rem] text-moss lg:hidden">Store light</span>
                      <Interval value={row.store} ci={row.storeCi} />
                    </td>
                    <td
                      role="cell"
                      className={cn(
                        TD,
                        "whitespace-nowrap text-right text-[1.0625rem] tabular-nums max-lg:py-1 lg:text-[1.25rem]",
                        row.studio - row.store > 0.4 ? "font-semibold text-fail" : "font-medium",
                      )}
                    >
                      <span className="block text-[0.875rem] font-normal text-moss lg:hidden">Change</span>
                      {row.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Source>
              {LIGHTING_META.caption.value} Small figures are 95% intervals. No test looks were spent. Pretraining and
              representation remain confounded. From <Report path="docs/RESEARCH.md">the research log</Report> and{" "}
              <Report path="docs/reports/2026-11-04-augmented-baselines-v1.json">the report</Report>.
            </Source>
          </Finding>

          <Finding
            id="parity"
            title="The browser matches training"
            intro={
              <p>
                Preprocessing (<Code>ripecheck-preprocess-v1</Code>) exists twice, in TypeScript and in Python. Both are
                checked against the same golden vectors in <Code>contracts/golden/</Code>.
              </p>
            }
          >
            <dl className="grid gap-x-6 gap-y-7 lg:grid-cols-3">
              {PARITY.map((item) => (
                <div key={item.label} className="flex flex-col border-t-2 border-skin pt-4">
                  <dt className="order-2 mt-3 text-[1.0625rem] font-semibold leading-snug">{item.label}</dt>
                  <dd className="order-1 font-display text-[3rem] font-semibold leading-none tracking-[-0.03em]">{item.value}</dd>
                  <dd className="order-3 mt-1.5 text-[1rem] leading-[1.5] text-moss">{item.note}</dd>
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
                  This policy ships in the web scanner&rsquo;s production build (<Code>web/vite.config.ts</Code>). It is not
                  a claim about this website.
                </p>
                <p>{CHECKED_BENTO.csp.note}</p>
              </>
            }
          >
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <pre
                tabIndex={0}
                aria-label="Content-Security-Policy of the web scanner"
                className="overflow-x-auto rounded-2xl bg-chrome p-5 font-mono text-[0.8125rem] leading-[1.8] text-white/75 sm:p-6 sm:text-[0.9375rem]"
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
              <div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-5">
                  {TESTS.map((item) => (
                    <div key={item.label} className="flex flex-col-reverse justify-end border-t-2 border-skin pt-3">
                      <dt className="mt-1 text-[0.9375rem] leading-snug text-moss">{item.label}</dt>
                      <dd className="font-display text-[2.5rem] font-semibold leading-none tracking-[-0.03em]">{item.value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-6 text-[1rem] leading-[1.55] text-moss">
                  Playwright also records every request across full upload, capture and sample journeys. Only same-origin
                  GETs with empty bodies occur, and a build without a model requests no model, ONNX or WASM file. From{" "}
                  <Report path="docs/VERIFICATION.md">the verification log</Report>.
                </p>
              </div>
            </div>
          </Finding>

          <Finding
            id="data"
            title="Where the numbers come from"
            intro={
              <p>
                {DATASET.authors},{" "}
                <a href={DATASET.url} rel="noreferrer" className="link text-market">
                  {DATASET.name}
                </a>
                , {DATASET.licence}. It holds {count(DATASET.photos)} photos of {DATASET.fruit} avocados, each photographed
                daily as it ripened.
              </p>
            }
          >
            <dl className="grid gap-1 sm:grid-cols-[9518fr_5192fr]">
              {DATASET.splits.map((split, index) => (
                <div key={split.id} className={cn("flex flex-col rounded-xl p-5", index === 0 ? "bg-well" : "bg-lime")}>
                  <dt className="text-[1rem] font-semibold">{split.label}</dt>
                  <dd className="mt-1 font-display text-[2.5rem] font-semibold leading-none tracking-[-0.03em]">{count(split.photos)}</dd>
                  <dd className="mt-2 text-[1rem] leading-snug">
                    photos of {split.fruit} avocados, {split.note}
                  </dd>
                </div>
              ))}
            </dl>
            <dl className="mt-8 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
              {DATASET.details.map((item) => (
                <div key={item.term} className="border-t-2 border-skin pt-3">
                  <dt className="text-[1.0625rem] font-semibold">{item.term}</dt>
                  <dd className="mt-1 text-[1rem] leading-[1.5] text-moss">{item.detail}.</dd>
                </div>
              ))}
            </dl>
          </Finding>

          <Finding
            id="licence"
            title="Code and dataset credits"
            intro={
              <>
                <p>{BRAND.licence.value}</p>
                <p>{BRAND.datasetCredit.value}</p>
              </>
            }
          >
            <p className="max-w-[52rem] text-[1.0625rem] leading-[1.6]">
              RipeCheck is a 2026 rebuild inspired by a March 2023 experiment. No 2023 code, model weights, images or metrics
              are reused. Sample avocados in the web scanner are drawn in code. The avocado pictures on the landing page are
              AI-generated or editorial studio renders: not real photos, and not evaluation data.
            </p>
          </Finding>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
