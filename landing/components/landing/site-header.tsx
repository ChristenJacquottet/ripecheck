import Link from "next/link";
import { ScanButton } from "@/components/landing/actions";
import { Lockup } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { BRAND, EVIDENCE, REPO_URL } from "@/lib/facts";
import { cn } from "@/lib/utils";

const LINKS = [
  { label: "Stages", href: "/#stages" },
  { label: "How it works", href: "/#how" },
  { label: "Privacy", href: "/#privacy" },
  { label: "Evidence", href: EVIDENCE.overview },
] as const;

const LINK =
  "inline-flex min-h-11 items-center px-3.5 text-[0.9375rem] font-medium underline decoration-transparent decoration-[1.5px] underline-offset-[0.4em] transition-colors duration-150 hover:decoration-lime aria-[current]:decoration-lime";

/** One header for every page: Sunlit Green, lime mark, same links. */
export function SiteHeader({
  current,
  scan = "always",
}: {
  current?: string;
  /** "after-hero" keeps phones to one primary button at a time; "never" is for /get. */
  scan?: "always" | "after-hero" | "never";
}) {
  return (
    <header className="on-skin sticky top-0 z-50 bg-market pt-[env(safe-area-inset-top)] text-paper">
      <div className={cn(CONTAINER, "flex h-16 items-center justify-between gap-4")}>
        <Link href="/" aria-label={`${BRAND.name} home`} className="-ml-1.5 inline-flex min-h-11 items-center">
          <Lockup />
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-1">
          <ul className="hidden items-center md:flex">
            {LINKS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={current === item.href ? "page" : undefined}
                  className={LINK}
                >
                  {item.label}
                </Link>
              </li>
            ))}
            <li className="max-lg:hidden">
              <a href={REPO_URL} rel="noreferrer" className={LINK}>
                GitHub
              </a>
            </li>
          </ul>
          {scan === "never" ? null : (
            <ScanButton className={cn("btn-lime btn-sm md:ml-3", scan === "after-hero" && "max-md:after-hero")} />
          )}
        </nav>
      </div>
    </header>
  );
}
