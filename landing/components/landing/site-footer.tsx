import Link from "next/link";
import { GitHubMark, Lockup } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { BRAND, EVIDENCE, PRIVACY_POLICY_PATH, REPO_URL, WEB_SCANNER_ROOT_URL } from "@/lib/facts";
import { cn } from "@/lib/utils";

const LINK = "link inline-flex min-h-11 items-center text-paper";

/** Shared footer: safety notice, photo disclosure, dataset credit and licence on every page. */
export function SiteFooter() {
  return (
    <footer className="on-skin bg-skin pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-12 text-mint">
      <div className={cn(CONTAINER, "grid gap-x-16 gap-y-8 text-[0.9375rem] leading-relaxed lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]")}>
        <div>
          <Link href="/" aria-label={`${BRAND.name} home`} className="lockup-link -ml-1.5 inline-flex min-h-11 items-center text-paper">
            <Lockup />
          </Link>
          <nav aria-label="Footer" className="mt-3">
            <ul className="flex flex-wrap gap-x-6 lg:flex-col">
              <li>
                <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className={LINK}>
                  Web scanner
                </a>
              </li>
              <li>
                <Link href="/get" className={LINK}>
                  Open on your phone
                </Link>
              </li>
              <li>
                <Link href={EVIDENCE.overview} className={LINK}>
                  Evidence
                </Link>
              </li>
              <li>
                <Link href={PRIVACY_POLICY_PATH} className={LINK}>
                  Privacy policy
                </Link>
              </li>
              <li>
                <a href={REPO_URL} rel="noreferrer" className={`${LINK} gap-2`}>
                  <GitHubMark className="size-[1.125rem]" />
                  Source on GitHub
                </a>
              </li>
            </ul>
          </nav>
        </div>
        <div className="max-w-[42rem] space-y-3 lg:pt-2">
          <p className="font-medium text-paper">{BRAND.safetyNotice.value}</p>
          <p>
            The avocado pictures on this site are not real photos: the hero&rsquo;s is AI-generated and
            the four stages are editorial studio renders. Sample avocados in the scanner are drawn in
            code.
          </p>
          <p>{BRAND.datasetCredit.value}</p>
          <p>{BRAND.licence.value}</p>
        </div>
      </div>
    </footer>
  );
}
