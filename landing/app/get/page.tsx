import type { Metadata } from "next";
import Link from "next/link";
import { ScanButton } from "@/components/landing/actions";
import { AppIcon } from "@/components/landing/mark";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { BRAND, EVIDENCE, IOS_SOURCE_URL, TESTFLIGHT_URL, WEB_SCANNER_SIMULATION_URL } from "@/lib/facts";

export const metadata: Metadata = {
  title: `Open ${BRAND.name}`,
  description:
    "Open the RipeCheck web scanner in your phone’s browser. The native iPhone app is open source and headed for TestFlight.",
};

/**
 * Phone-first page behind the QR code. A chooser, never a redirect: the web scanner runs
 * today, and the iPhone app links to its source until a verified TestFlight link is set.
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
            <strong className="font-semibold">The camera, auto-framing and photo check are live.</strong>{" "}
            The ripeness verdict has to be earned: v1 missed our release bar, so a finished scan
            says a plain &ldquo;No ripeness model yet&rdquo;. Your photo stays on your phone.
          </p>
        </section>

        <section aria-labelledby="ios-title" className="mt-12 border-t border-rule pt-8">
          <div className="flex items-center gap-5">
            <AppIcon className="size-16" />
            <div>
              <h2 id="ios-title" className="text-[1.5rem]">
                Native iPhone app
              </h2>
              <p className="mt-1 text-[1rem] text-moss">
                {TESTFLIGHT_URL ? "In beta on TestFlight." : "Open source now, TestFlight next."}
              </p>
            </div>
          </div>
          <p className="mt-4 text-[1.0625rem] leading-[1.55] text-moss">
            Written in SwiftUI, with Apple Vision for <span className="whitespace-nowrap">auto-framing</span> and Core ML ready for a model that
            passes.{" "}
            {TESTFLIGHT_URL
              ? "The code is open source."
              : "Next is its first run on a physical iPhone, then the TestFlight beta. Until then, the web scanner is the one to use."}
          </p>
          {TESTFLIGHT_URL ? (
            <a href={TESTFLIGHT_URL} rel="noreferrer" className="btn mt-6 w-full">
              Open in TestFlight
            </a>
          ) : null}
          <a href={IOS_SOURCE_URL} rel="noreferrer" className="link mt-2 inline-flex min-h-11 items-center text-[1.0625rem] text-market">
            See the iOS source
          </a>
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
            for why v1 was refused and what v2 has to do.
          </p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
