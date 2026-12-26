import type { Metadata } from "next";
import Link from "next/link";
import { ScanButton } from "@/components/landing/actions";
import { AppIcon, UnearnedPit } from "@/components/landing/mark";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { BRAND, EVIDENCE, TESTFLIGHT_URL, WEB_SCANNER_SIMULATION_URL } from "@/lib/facts";

export const metadata: Metadata = {
  title: `Open ${BRAND.name}`,
  description:
    "Open the RipeCheck web scanner in your phone’s browser. The native iPhone app has no TestFlight build yet.",
};

/**
 * Phone-first page behind the QR code. A chooser, never a redirect: the web scanner runs
 * today, and the iPhone app stays visibly unavailable until a verified TestFlight link is set.
 */
export default function GetPage() {
  return (
    <>
      <SiteHeader scan="never" />
      <main id="main" className="mx-auto w-full max-w-[38rem] px-5 pb-20 pt-10 sm:px-8 sm:pt-16">
        <h1 className="text-[clamp(2.75rem,11vw,4rem)] tracking-[-0.035em]">Open {BRAND.name}</h1>

        <section aria-labelledby="web-title" className="mt-8">
          <div className="flex items-center gap-5">
            <AppIcon className="size-24" />
            <div>
              <h2 id="web-title" className="text-[1.75rem]">
                Web scanner
              </h2>
              <p className="mt-1 text-[1rem] text-moss">Safari or Chrome. Nothing to install.</p>
            </div>
          </div>
          <ScanButton className="mt-6 w-full" />
          <p className="mt-6 text-[1.0625rem] leading-[1.55]">
            <strong className="font-semibold">There is no ripeness model yet.</strong> You can try the
            real camera, crop and photo check. Every scan ends in a plain &ldquo;No ripeness model
            yet&rdquo;, and your photo stays on your phone.
          </p>
        </section>

        <section aria-labelledby="ios-title" className="mt-12 border-t border-rule pt-8">
          <div className="flex items-center gap-5">
            {TESTFLIGHT_URL ? (
              <AppIcon className="size-16" />
            ) : (
              <span
                aria-hidden="true"
                className="grid size-16 shrink-0 place-items-center rounded-[22%] border-2 border-dashed border-moss text-moss"
              >
                <UnearnedPit className="size-[66%]" />
              </span>
            )}
            <div>
              <h2 id="ios-title" className="text-[1.5rem]">
                iPhone app
              </h2>
              <p className="mt-1 text-[1rem] text-moss">
                {TESTFLIGHT_URL ? "Beta, through TestFlight." : "Not available yet."}
              </p>
            </div>
          </div>
          {TESTFLIGHT_URL ? (
            <a href={TESTFLIGHT_URL} rel="noreferrer" className="btn mt-6 w-full">
              Open in TestFlight
            </a>
          ) : (
            <p className="mt-4 text-[1.0625rem] leading-[1.55] text-moss">
              The native app is written, but it has not been run on a phone and has no TestFlight
              build. Use the web scanner for now.
            </p>
          )}
        </section>

        <section aria-labelledby="curious-title" className="mt-12 border-t border-rule pt-8">
          <h2 id="curious-title" className="text-[1.5rem]">
            For the curious
          </h2>
          <p className="mt-3 text-[1.0625rem] leading-[1.55] text-moss">
            <a href={WEB_SCANNER_SIMULATION_URL} rel="noreferrer" className="link text-market">
              Run the scanner with a synthetic test model
            </a>{" "}
            to watch the whole pipeline work. Its output is labelled Simulated and says nothing about
            a real avocado.
          </p>
          <p className="mt-3 text-[1.0625rem] leading-[1.55] text-moss">
            <Link href={EVIDENCE.overview} className="link text-market">
              Read the evidence
            </Link>{" "}
            for why no model ships yet.
          </p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
