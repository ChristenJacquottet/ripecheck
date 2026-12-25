import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, FlaskConical } from "lucide-react";
import {
  BRAND,
  EVIDENCE,
  PLATFORMS,
  TESTFLIGHT_URL,
  WEB_SCANNER_ROOT_URL,
  WEB_SCANNER_SIMULATION_URL,
} from "@/lib/facts";
import { Brand, PlannedChip } from "@/components/landing/ui";

export const metadata: Metadata = {
  title: `Open ${BRAND.name} — Choose your platform`,
  description:
    "Open the on-device RipeCheck web app in your browser. Native SwiftUI + Core ML iOS TestFlight build is planned.",
};

/**
 * Phone-first chooser page reached from the QR handoff card (/get).
 * Intentionally a chooser (never a redirect): the web app runs in mobile Safari and Chrome
 * today, while the native iOS TestFlight build stays visibly PLANNED until a verified
 * NEXT_PUBLIC_TESTFLIGHT_URL is provided at build time.
 */
export default function GetPage() {
  return (
    <div className="min-h-dvh bg-crema text-skin">
      <header className="px-4 pt-4">
        <div className="mx-auto flex h-16 max-w-[36rem] items-center justify-between rounded-full border-2 border-skin bg-white/80 pl-3 pr-4 shadow-[3px_3px_0_#0B3D22]">
          <Link href="/" aria-label={`${BRAND.name} home`} className="inline-flex items-center text-skin">
            <Brand size={28} />
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-10 items-center gap-1.5 text-[15px] font-semibold text-moss hover:text-skin"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Overview
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-[36rem] flex-col px-5 pb-16 pt-10 sm:pt-14">
        <span className="eyebrow self-start">Open on this device</span>
        <h1 className="mt-5 text-[clamp(2.6rem,10vw,3.75rem)]">Open {BRAND.name}</h1>
        <p className="mt-4 text-pretty text-[17px] leading-relaxed text-moss">
          Everything runs on your device. No account, no install required for the web app, and no
          photo ever leaves the page.
        </p>

        <div className="mt-9 space-y-6">
          {/* Card 1: Verified live web app (solid sticker, plain rel="noreferrer" anchor) */}
          <article className="sticker p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border-2 border-skin bg-lime px-3 py-1 text-[13px] font-bold">
                <span aria-hidden="true" className="size-2.5 rounded-full border-2 border-skin bg-market" />
                Live
              </span>
              <span className="text-[13px] font-semibold text-moss">Safari · Chrome · Desktop</span>
            </div>

            <h2 className="mt-4 text-[30px]">Web scanner</h2>
            <p className="mt-2 text-[16px] leading-relaxed text-moss">
              Runs in this browser. Nothing is uploaded.{" "}
              <strong className="font-bold text-skin">No validated ripeness model yet</strong> — live
              scans end in an honest refusal rather than guessing, and five drawn samples let you
              inspect every on-device step.
            </p>

            <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className="pill mt-6 w-full">
              Open Web App
              <ArrowUpRight className="arrow size-5" strokeWidth={2.4} aria-hidden="true" />
            </a>

            <div className="mt-5 rounded-[16px] border-[1.5px] border-dashed border-skin bg-crema p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-skin bg-sun px-2.5 py-0.5 text-[12px] font-bold">
                  <FlaskConical className="size-3.5" aria-hidden="true" />
                  Synthetic simulation
                </span>
                <span className="text-[12.5px] font-semibold text-moss">Not a ripeness assessment</span>
              </div>
              <p className="mt-2 text-[14px] leading-snug text-moss">
                Inspect the ONNX Web Worker pipeline end to end using the hand-built synthetic test
                model.
              </p>
              <a
                href={WEB_SCANNER_SIMULATION_URL}
                rel="noreferrer"
                className="mt-2 inline-flex min-h-10 items-center gap-1 font-mono text-[13px] font-medium text-market underline decoration-market/40 underline-offset-4 hover:decoration-market"
              >
                Open /?mode=simulation
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </article>

          {/* Card 2: iOS App (TestFlight) — disabled dashed PLANNED card unless NEXT_PUBLIC_TESTFLIGHT_URL is verified */}
          {TESTFLIGHT_URL ? (
            <article className="sticker p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 rounded-full border-2 border-skin bg-lime px-3 py-1 text-[13px] font-bold">
                  <span aria-hidden="true" className="size-2.5 rounded-full border-2 border-skin bg-market" />
                  TestFlight
                </span>
                <span className="text-[13px] font-semibold text-moss">iPhone · SwiftUI + Core ML</span>
              </div>

              <h2 className="mt-4 text-[30px]">iOS App (TestFlight)</h2>
              <p className="mt-2 text-[16px] leading-relaxed text-moss">
                Native SwiftUI + Core ML beta build. Everything runs on-device with no photo upload.
              </p>

              <a href={TESTFLIGHT_URL} rel="noreferrer" className="pill mt-6 w-full">
                Open in TestFlight
                <ArrowUpRight className="arrow size-5" strokeWidth={2.4} aria-hidden="true" />
              </a>
            </article>
          ) : (
            <article className="rounded-[20px] border-2 border-dashed border-skin bg-white/50 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <PlannedChip className="text-[13px]">Planned</PlannedChip>
                <span className="text-[13px] font-semibold text-moss">Not available yet</span>
              </div>

              <h2 className="mt-4 text-[30px]">iOS App (TestFlight)</h2>
              <p className="mt-2 text-[16px] leading-relaxed text-moss">
                {PLATFORMS.ios.value} Use the web app in Safari above in the meantime.
              </p>
            </article>
          )}
        </div>

        <footer className="mt-12 space-y-2 border-t-2 border-dashed border-skin/30 pt-5 text-[14px] leading-relaxed text-moss">
          <p>{BRAND.safetyNotice.value}</p>
          <p>
            <Link
              href={EVIDENCE.overview}
              className="font-semibold text-market underline decoration-market/40 underline-offset-4 hover:decoration-market"
            >
              Read the research &amp; evaluation evidence →
            </Link>
          </p>
        </footer>
      </main>
    </div>
  );
}
