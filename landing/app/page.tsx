import { MotionProvider } from "@/components/landing/motion-provider";
import Navigation10 from "@/components/blocks/navigation-10";
import { Hero } from "@/components/landing/hero";
import { StageGuide, StageMarquee } from "@/components/landing/stage-guide";
import Features19 from "@/components/blocks/features-19";
import { Privacy } from "@/components/landing/privacy";
import FAQ1 from "@/components/blocks/faq-1";
import { Bridge } from "@/components/landing/bridge";
import CTA13 from "@/components/blocks/cta-13";
import Footer14 from "@/components/blocks/footer-14";

/**
 * RipeCheck landing page ("Sunlit Market"):
 * 1. Floating nav
 * 2. Hero: StaggeredText headline, Device scanner, editorial avocado, QR handoff
 * 3. Bending stage marquee + interactive four-stage guide (FanHover / ClickStack)
 * 4. How it checks in seconds (Features19)
 * 5. Privacy and honesty, then five straight answers
 * 6. The single dark bridge band, closing CTA and footer
 */
export default function HomePage() {
  return (
    <MotionProvider>
      <Navigation10 />
      <main>
        <Hero />
        <StageMarquee />
        <StageGuide />
        <Features19 />
        <Privacy />
        <FAQ1 />
        <Bridge />
        <CTA13 />
      </main>
      <Footer14 />
    </MotionProvider>
  );
}
