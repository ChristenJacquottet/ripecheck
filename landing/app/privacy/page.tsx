import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { BRAND, CONTACT_EMAIL, EVIDENCE, REPO_URL } from "@/lib/facts";

export const metadata: Metadata = {
  title: `${BRAND.name} privacy policy`,
  description:
    "RipeCheck collects no data. Your camera feed and photos stay on your device, there is no account, and the code is public.",
};

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-10 border-t border-rule pt-8">
      <h2 id={id} className="text-[1.625rem]">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-[1.0625rem] leading-[1.6] text-moss">{children}</div>
    </section>
  );
}

/**
 * Privacy policy for the web scanner, this website and the public iPhone app. The app's settings
 * and App Store Connect both link here (App Review Guideline 5.1.1(i)), so keep the address.
 */
export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-[44rem] px-5 pb-20 pt-10 sm:px-8 sm:pt-16">
        <h1 className="text-[clamp(2.75rem,8vw,4.5rem)] tracking-[-0.035em]">
          We don&rsquo;t collect your data
        </h1>
        <p className="mt-5 text-[1.1875rem] leading-[1.5]">
          {BRAND.name} has no account, no analytics and no uploads. Your camera feed and your photos
          never leave your device.
        </p>
        <p className="mt-3 text-[0.9375rem] text-moss">
          Privacy policy for the web scanner, the iPhone app and this website. Last updated 30 December
          2026.
        </p>

        <Part id="photos" title="Your camera and photos">
          <p>
            The camera is used only while you scan. Framing, the photo check and the colour readout all
            run on your device, for live camera frames and for photos you import. Nothing is sent to us
            or to anyone else.
          </p>
          <p>
            The iPhone app holds a photo in memory while you look at the result and does not save it.
            The web scanner saves a photo only if you turn on field test mode and tap the save button,
            and then only to your own device.
          </p>
        </Part>

        <Part id="collect" title="What we collect">
          <p>
            Nothing. There is no telemetry, no tracking, no advertising and no cookies. The web scanner
            keeps your settings, and any field test log you choose to make, in your browser&rsquo;s own
            storage. Clearing the site&rsquo;s data removes them.
          </p>
        </Part>

        <Part id="others" title="Other companies involved">
          <p>
            This website and the web scanner are hosted by Vercel, with a copy of the scanner on GitHub
            Pages. Like any web host, they receive your IP address and browser type when they send you a
            page. We add no analytics on top.
          </p>
          <p>
            If you ever install a beta through Apple&rsquo;s TestFlight, Apple shares crash reports, and
            any feedback you send, with us.
          </p>
        </Part>

        <Part id="check" title="Check it yourself">
          <p>
            {BRAND.name} is open source. You can read{" "}
            <a href={REPO_URL} rel="noreferrer" className="link text-market">
              the code on GitHub
            </a>
            , and see{" "}
            <Link href={EVIDENCE.privacy} className="link text-market">
              the browser policy that blocks the web scanner from contacting other sites
            </Link>
            .
          </p>
          <p>
            The repository also contains a separate, private build used only by the project&rsquo;s owner
            to collect test photos. It is not part of the public app, and this policy does not cover it.
          </p>
        </Part>

        <Part id="contact" title="Questions">
          <p>
            Email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="link text-market">
              {CONTACT_EMAIL}
            </a>
            . We use your address only to reply. If this policy changes, the new version will be on this
            page with a new date.
          </p>
        </Part>
      </main>
      <SiteFooter />
    </>
  );
}
