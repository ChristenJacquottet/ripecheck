import Link from "next/link";
import { Brand, ScanPill } from "@/components/landing/ui";
import { EVIDENCE } from "@/lib/facts";

const navLinks = [
  { label: "Stages", href: "#stages" },
  { label: "How it works", href: "#how" },
  { label: "Privacy", href: "#privacy" },
  { label: "Research", href: EVIDENCE.overview },
] as const;

const linkClass =
  "inline-flex h-10 items-center rounded-full px-3.5 text-[15px] font-semibold text-skin transition-colors duration-300 hover:bg-white/80";

/**
 * Adapted from React Bits Pro navigation-10, restyled for Sunlit Market:
 * a floating crema capsule with a 2px skin outline and a hard sticker shadow.
 * Left: avocado mark + wordmark. Right: section links + the market-green scan pill.
 */
export default function Navigation10() {
  return (
    <header
      id="top"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-3 sm:top-4 sm:px-6"
    >
      <nav
        aria-label="Primary"
        className="pointer-events-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-2 rounded-full border-2 border-skin bg-crema/90 pl-3 pr-2 shadow-[4px_4px_0_#0B3D22] backdrop-blur-md sm:pl-4"
      >
        <Link
          href="/"
          aria-label="RipeCheck home"
          className="inline-flex h-11 shrink-0 items-center rounded-full pr-1 text-skin"
        >
          <Brand size={30} />
        </Link>

        <div className="flex items-center gap-1">
          <ul className="hidden items-center gap-0.5 lg:flex">
            {navLinks.map((item) => (
              <li key={item.label}>
                {item.href.startsWith("/") ? (
                  <Link href={item.href} className={linkClass}>
                    {item.label}
                  </Link>
                ) : (
                  <a href={item.href} className={linkClass}>
                    {item.label}
                  </a>
                )}
              </li>
            ))}
          </ul>

          <ScanPill size="sm" className="ml-1 min-h-11 px-4 text-[15px] shadow-[3px_3px_0_#0B3D22]">
            <span className="max-[419px]:hidden">Scan an avocado</span>
            <span className="hidden max-[419px]:inline">Scan</span>
          </ScanPill>
        </div>
      </nav>
    </header>
  );
}
