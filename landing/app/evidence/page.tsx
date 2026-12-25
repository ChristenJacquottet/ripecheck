import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BRAND,
  CHECKED_BENTO,
  GATE,
  LIGHTING_FULL_TABLE,
  LIGHTING_META,
  PLATFORMS,
  WEB_SCANNER_CSP_DIRECTIVES,
  WEB_SCANNER_ROOT_URL,
} from "@/lib/facts";
import { Brand, PlannedChip } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";

export const metadata: Metadata = {
  title: `${BRAND.name} Evidence — Studies, Release Gate, Parity & Privacy`,
  description:
    "Verified evaluation tables for RipeCheck: lighting robustness studies, 10-criterion release gate failure receipt, browser-Python parity, and web scanner CSP.",
};

const SECTIONS = [
  { id: "lighting", label: "Lighting study" },
  { id: "gate", label: "Release gate" },
  { id: "parity", label: "Parity" },
  { id: "privacy", label: "Privacy & CSP" },
  { id: "licence", label: "Licence" },
] as const;

/**
 * On-site verified evidence ledger so every report link on the landing page resolves cleanly
 * even while the source repository remains private. Every number traces directly to committed
 * reports in docs/RESEARCH.md, docs/VERIFICATION.md, and docs/reports/*.json.
 */
export default function EvidencePage() {
  return (
    <div className="min-h-screen bg-crema text-skin">
      <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6">
        <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-3 rounded-full border-2 border-skin bg-crema/90 pl-3 pr-2 shadow-[3px_3px_0_#0B3D22] backdrop-blur-md sm:pl-4">
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/" aria-label={`${BRAND.name} home`} className="inline-flex shrink-0 items-center text-skin">
              <Brand size={28} />
            </Link>
            <span className="hidden rounded-full border-[1.5px] border-skin bg-white px-2.5 py-1 font-mono text-[12px] text-skin md:inline">
              /evidence
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[15px] font-semibold text-moss hover:bg-white/80 hover:text-skin"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back
            </Link>
            <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className="pill pill-sm min-h-11 shadow-[3px_3px_0_#0B3D22] max-[419px]:px-3">
              <span className="max-[419px]:hidden">Scan an avocado</span>
              <span className="hidden max-[419px]:inline">Scan</span>
              <ArrowUpRight className="arrow size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>

      <main className={cn(CONTAINER, "py-12 sm:py-16 lg:py-20")}>
        {/* Editorial opener */}
        <div className="grid grid-cols-1 gap-8 border-b-2 border-dashed border-skin/30 pb-10 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <span className="eyebrow">Honest evidence ledger</span>
            <h1 className="mt-5 text-balance text-[clamp(2.25rem,5vw,4rem)] text-skin">
              Every number on the landing page, with its source and limits.
            </h1>
            <p className="mt-4 max-w-[52ch] text-pretty text-[18px] leading-relaxed text-moss">
              All model accuracy and lighting figures below come from studio photographs taken in
              one Canon EOS 60D lightbox against a white background (Hass variety only). Zero phone
              photos have been scored yet.
            </p>
          </div>
          <nav
            aria-label="Evidence sections"
            className="flex flex-wrap content-start gap-2 lg:col-span-4 lg:justify-end"
          >
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="inline-flex min-h-10 items-center rounded-full border-2 border-skin bg-white px-3.5 font-mono text-[12.5px] text-skin shadow-[2px_2px_0_#0B3D22] transition-colors hover:bg-lime"
              >
                {s.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="divide-y divide-skin/15">
          {/* 1. Lighting study */}
          <section id="lighting" className="scroll-mt-24 py-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="type-label">Studies 3 &amp; 4 · 2026-11-04</p>
                <h2 className="font-display mt-2 text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-skin">
                  Studio vs synthetic store-like lighting
                </h2>
                <p className="type-caption mt-3 text-moss">
                  Out-of-fold development data: 9,518 studio photos of 277 fruits (5-fold
                  fruit-grouped CV, 0 studio test looks spent). Store-like lighting applies a warm
                  cast, −0.5 EV exposure shift, and JPEG quality 60 at full resolution before
                  cropping.
                </p>
                <p className="mt-3 rounded-[14px] border-[1.5px] border-dashed border-skin bg-paper p-3 font-mono text-[11.5px] leading-relaxed text-moss">
                  Key caveat: matching the CNN&apos;s K=8 augmentation cuts foreground HGB&apos;s
                  lighting drop from −0.460 to −0.037, with lower clean recall. Pretraining and
                  representation remain confounded. Synthetic studio perturbations are not phone
                  evidence.
                </p>
              </div>

              <div className="lg:col-span-8">
                <div className="overflow-x-auto rounded-[20px] border-2 border-skin bg-white shadow-[4px_4px_0_#0B3D22]">
                  <table className="w-full border-collapse text-left text-[13.5px]">
                    <thead>
                      <tr className="border-b-2 border-skin bg-lime/40 font-mono text-[11px] uppercase tracking-[0.07em] text-moss">
                        <th scope="col" className="px-5 py-3 font-medium">
                          Model
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                          Studio clean (CI95)
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                          Store-like light (CI95)
                        </th>
                        <th scope="col" className="px-5 py-3 text-right font-medium">
                          Δ
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-skin/15">
                      {LIGHTING_FULL_TABLE.map((row) => (
                        <tr
                          key={row.id}
                          className={row.emphasised ? "bg-sun/45" : undefined}
                        >
                          <td className="px-5 py-3.5">
                            <span className="font-medium text-skin">{row.name}</span>
                            <span className="mt-0.5 block text-[12px] text-moss">
                              {row.subtitle}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[13px] tabular-nums text-skin">
                            {row.studio.toFixed(3)}{" "}
                            <span className="text-moss">
                              ({row.studioCi[0].toFixed(3)}–{row.studioCi[1].toFixed(3)})
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[13px] tabular-nums text-skin">
                            {row.store.toFixed(3)}{" "}
                            <span className="text-moss">
                              ({row.storeCi[0].toFixed(3)}–{row.storeCi[1].toFixed(3)})
                            </span>
                          </td>
                          <td
                            className={cn(
                              "whitespace-nowrap px-5 py-3.5 text-right font-mono text-[13px] font-medium tabular-nums",
                              row.emphasised ? "text-fail" : "text-moss",
                            )}
                          >
                            {row.delta}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 font-mono text-[11.5px] text-moss">
                  Source: docs/RESEARCH.md · docs/reports/2026-11-04-augmented-baselines-v1.json ·{" "}
                  {LIGHTING_META.caption.value}
                </p>
              </div>
            </div>
          </section>

          {/* 2. Release gate */}
          <section id="gate" className="scroll-mt-24 py-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="type-label">Study 1 · 2026-11-04</p>
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <h2 className="font-display text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-skin">
                    Release gate receipt
                  </h2>
                  <span className="rounded-[8px] bg-fail px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-white">
                    {GATE.badge}
                  </span>
                </div>
                <p className="mt-2 font-mono text-[12px] font-medium text-fail">
                  {GATE.failedCount} of {GATE.totalCount} criteria failed ({GATE.passedCount} passed)
                </p>
                <p className="type-caption mt-3 text-moss">
                  Candidate: <code className="font-mono text-skin">{GATE.modelName}</code> (
                  <code className="font-mono text-skin">ripecheck-stage@0.1.0</code>, sha256{" "}
                  <code className="font-mono text-skin">{GATE.shaShort}</code>). {GATE.cohortNote}
                </p>

                <dl className="mt-5 space-y-2 rounded-[18px] border-2 border-skin bg-paper p-4 text-[13px]">
                  {GATE.ledger.map((item) => (
                    <div key={item.key} className="flex items-baseline justify-between gap-3">
                      <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-moss">
                        {item.key}
                      </dt>
                      <dd className="text-right font-medium text-skin">{item.value}</dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-4 rounded-[18px] border border-2 border-dashed border-skin bg-white/50 p-4">
                  <PlannedChip>Track B · Next evidence</PlannedChip>
                  <p className="mt-2.5 text-[13px] leading-relaxed text-moss">
                    Collect a real phone field set ({PLATFORMS.phoneFieldSet.value}) tracked daily
                    on real phones with firmness and cut checks. Only a full gate PASS on phone
                    data may release an active model.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-8">
                <div className="overflow-x-auto rounded-[20px] border-2 border-skin bg-white shadow-[4px_4px_0_#0B3D22]">
                  <table className="w-full border-collapse text-left text-[13.5px]">
                    <thead>
                      <tr className="border-b-2 border-skin bg-lime/40 font-mono text-[11px] uppercase tracking-[0.07em] text-moss">
                        <th scope="col" className="px-5 py-3 font-medium">
                          Criterion (all 10)
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                          Observed
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                          Gate
                        </th>
                        <th scope="col" className="px-5 py-3 text-right font-medium">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-skin/15">
                      {GATE.allCriteria.map((row) => (
                        <tr key={row.criterion}>
                          <td className="px-5 py-3 font-medium text-skin">{row.criterion}</td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-[13px] tabular-nums text-skin">
                            {row.result}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-[12.5px] tabular-nums text-moss">
                            {row.gate}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <span
                              className={cn(
                                "inline-flex rounded-[6px] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em]",
                                row.pass ? "bg-market/12 text-market" : "bg-fail/10 text-fail",
                              )}
                            >
                              {row.pass ? "PASS" : "FAIL"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 font-mono text-[11.5px] text-moss">
                  Source: docs/reports/2026-11-04-hass-v1-evaluation.json · Strict accuracy 0.707
                  (CI95 0.691–0.723) · Strict macro recall 0.703 (CI95 0.687–0.717) · Gate
                  thresholds are proposals (
                  <code className="text-skin">
                    thresholds_are_proposals: {String(GATE.thresholdsAreProposals)}
                  </code>
                  ).
                </p>
              </div>
            </div>
          </section>

          {/* 3. Parity */}
          <section id="parity" className="scroll-mt-24 py-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="type-label">Browser = Training</p>
                <h2 className="font-display mt-2 text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-skin">
                  Cross-language parity
                </h2>
                <p className="type-caption mt-3 text-moss">
                  Preprocessing (<code className="font-mono text-skin">ripecheck-preprocess-v1</code>
                  ) is implemented in TypeScript and Python and checked against shared golden
                  vectors in <code className="font-mono text-skin">contracts/golden/</code>.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:col-span-8">
                <div className="rounded-[20px] border-2 border-skin bg-white p-5 shadow-[4px_4px_0_#0B3D22]">
                  <p className="font-mono text-[11px] uppercase tracking-[0.07em] text-moss">
                    Golden vectors
                  </p>
                  <p className="mt-2 font-mono text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-skin">
                    {CHECKED_BENTO.goldenVectors.value}
                  </p>
                  <p className="mt-2.5 text-[13px] leading-snug text-moss">
                    Max difference between TypeScript and Python preprocessing tensors.
                  </p>
                </div>

                <div className="rounded-[20px] border-2 border-skin bg-white p-5 shadow-[4px_4px_0_#0B3D22]">
                  <p className="font-mono text-[11px] uppercase tracking-[0.07em] text-moss">
                    5,192 studio photos
                  </p>
                  <p className="mt-2 font-mono text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-skin">
                    {CHECKED_BENTO.parity.value}
                  </p>
                  <p className="mt-2.5 text-[13px] leading-snug text-moss">
                    Argmax agreement, max |Δp| {CHECKED_BENTO.parity.maxProbDiff}, 0 status
                    mismatches. Main-thread run (2026-11-04); worker covered by bit-identical
                    tensor tests.
                  </p>
                </div>

                <div className="rounded-[20px] border-2 border-skin bg-white p-5 shadow-[4px_4px_0_#0B3D22]">
                  <p className="font-mono text-[11px] uppercase tracking-[0.07em] text-moss">
                    Worker smoke pipeline
                  </p>
                  <p className="mt-2 font-mono text-[32px] font-medium leading-none tracking-[-0.04em] tabular-nums text-skin">
                    9.6e-7
                  </p>
                  <p className="mt-2.5 text-[13px] leading-snug text-moss">
                    Max |Δp| on 68 synthetic images through the Web Worker (argmax 1.000, 0
                    mismatches, expected gate FAIL).
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 4. Privacy & CSP */}
          <section id="privacy" className="scroll-mt-24 py-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="type-label">Web scanner enforcement</p>
                <h2 className="font-display mt-2 text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-skin">
                  CSP &amp; automated checks
                </h2>
                <p className="type-caption mt-3 text-moss">
                  This Content-Security-Policy is injected into the{" "}
                  <strong>web scanner production build</strong> (
                  <code className="font-mono text-skin">web/vite.config.ts</code>) — not claimed for
                  this static marketing page.
                </p>
                <dl className="mt-5 grid grid-cols-2 gap-3 rounded-[18px] border-2 border-skin bg-white p-4">
                  <div>
                    <dt className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-moss">
                      Web unit
                    </dt>
                    <dd className="mt-0.5 font-mono text-[22px] font-medium tabular-nums text-skin">
                      {CHECKED_BENTO.tests.unit}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-moss">
                      Chromium e2e
                    </dt>
                    <dd className="mt-0.5 font-mono text-[22px] font-medium tabular-nums text-skin">
                      {CHECKED_BENTO.tests.browser}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-moss">
                      Python pytest
                    </dt>
                    <dd className="mt-0.5 font-mono text-[22px] font-medium tabular-nums text-skin">
                      {CHECKED_BENTO.tests.python}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-moss">
                      WebKit e2e
                    </dt>
                    <dd className="mt-0.5 font-mono text-[22px] font-medium tabular-nums text-skin">
                      {CHECKED_BENTO.tests.webkit}{" "}
                      <span className="text-[12px] font-normal text-moss">
                        ({CHECKED_BENTO.tests.webkitSkipped} skipped)
                      </span>
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-4 lg:col-span-8">
                <pre className="overflow-x-auto rounded-[20px] border-2 border-skin bg-white shadow-[4px_4px_0_#0B3D22] p-6 font-mono text-[12.5px] leading-[1.75] text-skin">
                  <code>
                    {WEB_SCANNER_CSP_DIRECTIVES.map((directive, idx) => {
                      const isConnect = directive === CHECKED_BENTO.csp.highlight;
                      const suffix =
                        idx < WEB_SCANNER_CSP_DIRECTIVES.length - 1 ? ";" : "";
                      return (
                        <span key={directive} className="block">
                          {isConnect ? (
                            <mark className="rounded-[4px] bg-lime px-1.5 py-0.5 font-semibold text-skin">
                              {directive}
                            </mark>
                          ) : (
                            directive
                          )}
                          {suffix}
                        </span>
                      );
                    })}
                  </code>
                </pre>
                <p className="type-caption text-moss">
                  {CHECKED_BENTO.csp.note} Additionally, Playwright audits every network request
                  across full upload, capture, and sample walkthrough journeys: only same-origin
                  GETs with empty bodies occur, and a no-model build requests zero model, ONNX, or
                  WASM files. Source: <code className="font-mono text-skin">docs/VERIFICATION.md</code>.
                </p>
              </div>
            </div>
          </section>

          {/* 5. Licence & attribution */}
          <section id="licence" className="scroll-mt-24 py-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="type-label">Provenance &amp; licence</p>
                <h2 className="font-display mt-2 text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-skin">
                  Code &amp; dataset credits
                </h2>
              </div>
              <div className="space-y-4 lg:col-span-8">
                <div className="rounded-[20px] border-2 border-skin bg-white p-6 shadow-[4px_4px_0_#0B3D22] text-[14.5px] leading-relaxed text-moss">
                  <p className="font-medium text-skin">{BRAND.licence.value}</p>
                  <p className="mt-2">
                    RipeCheck is a 2026 rebuild inspired by a March 2023 experiment. No 2023 code,
                    model weights, images, or metrics are reused. Sample avocados in the web app
                    are deterministically drawn in code. Avocado photos on the landing page are
                    editorial studio visuals, not phone test photos and not evaluation data.
                  </p>
                  <p className="mt-3 border-t border-skin/20 pt-3 font-mono text-[12px] text-skin">
                    {BRAND.datasetCredit.value}
                  </p>
                  <p className="mt-2 font-mono text-[12px] text-moss">
                    {BRAND.safetyNotice.value}
                  </p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
