import Link from "next/link";
import { Brand } from "@/components/landing/ui";
import { CONTAINER } from "@/lib/layout";
import { BRAND, EVIDENCE, WEB_SCANNER_ROOT_URL } from "@/lib/facts";
import { cn } from "@/lib/utils";

const linkClass = "font-semibold text-market underline decoration-market/40 underline-offset-4 hover:decoration-market";

/**
 * Adapted from React Bits Pro footer-14, restyled for Sunlit Market: brand and safety notice,
 * dataset credit, licence and links on the crema canvas.
 */
export default function Footer14() {
  return (
    <footer className="slant-l relative bg-crema pb-[calc(3rem+env(safe-area-inset-bottom))] pt-[calc(var(--slant)+3.5rem)]">
      <div className={cn(CONTAINER, "grid gap-10 text-[15px] leading-relaxed text-moss md:grid-cols-[1.2fr_1fr_1fr]")}>
        <div>
          <Link href="/" aria-label="RipeCheck home" className="inline-flex text-skin">
            <Brand size={30} />
          </Link>
          <p className="mt-4">
            <strong className="block text-skin">Safety notice</strong>
            {BRAND.safetyNotice.value}
          </p>
        </div>
        <div>
          <strong className="block text-skin">Dataset credit</strong>
          <p>{BRAND.datasetCredit.value}</p>
          <p className="mt-3">
            Avocado photos on this site are editorial studio visuals, not phone test photos. Sample
            avocados in the scanner are drawn in code.
          </p>
        </div>
        <div>
          <strong className="block text-skin">Licence</strong>
          <p>{BRAND.licence.value}</p>
          <nav aria-label="Footer" className="mt-4">
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              <li>
                <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className={linkClass}>
                  Web scanner
                </a>
              </li>
              <li>
                <Link href={EVIDENCE.overview} className={linkClass}>
                  Evidence
                </Link>
              </li>
              <li>
                <Link href="/get" className={linkClass}>
                  Open on your phone
                </Link>
              </li>
              <li>
                <a href="#top" className={linkClass}>
                  Back to top ↑
                </a>
              </li>
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}
