import { Closing } from "@/components/landing/closing";
import { GateBar } from "@/components/landing/gate-bar";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Privacy } from "@/components/landing/privacy";
import { Questions } from "@/components/landing/questions";
import { ReleaseGate } from "@/components/landing/release-gate";
import { SiteFooter } from "@/components/landing/site-footer";
import { SiteHeader } from "@/components/landing/site-header";
import { Stages } from "@/components/landing/stages";

/**
 * RipeCheck landing page. It opens and closes on the same green, and on a laptop every section
 * fits one window (.fit in globals.css).
 * The design record is docs/UI_AUDIT.md.
 */
export default function HomePage() {
  return (
    <>
      <SiteHeader scan="after-hero" />
      <main id="main">
        <Hero />
        <Stages />
        <HowItWorks />
        <Privacy />
        <ReleaseGate />
        <GateBar />
        <Questions />
        <Closing />
      </main>
      <SiteFooter />
    </>
  );
}
