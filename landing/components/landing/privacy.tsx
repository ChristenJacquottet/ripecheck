import Link from "next/link";
import { CloudOff, MonitorSmartphone, UserX } from "lucide-react";
import { CONTAINER } from "@/lib/layout";
import { CHECKED_BENTO, EVIDENCE } from "@/lib/facts";
import { cn } from "@/lib/utils";

const CHIPS = [
  { label: "No uploads", Icon: CloudOff, className: "-rotate-2 bg-sun" },
  { label: "No account", Icon: UserX, className: "rotate-[1.5deg] bg-lime" },
  { label: "Works in your browser", Icon: MonitorSmartphone, className: "-rotate-1 bg-leaf" },
] as const;

/** The promise in marker pen, then the one line that enforces it. */
export function Privacy() {
  return (
    <section
      id="privacy"
      aria-labelledby="privacy-title"
      className="fit slant-l bg-paper pb-20 pt-[calc(var(--slant)+4rem)] lg:pt-[calc(var(--slant)+var(--fit-pad))]"
    >
      <div className={cn(CONTAINER, "grid items-center gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
        <div>
          <h2 id="privacy-title" className="max-w-[11ch] text-[clamp(2.75rem,min(6.2vw,10.5svh),5.25rem)] tracking-[-0.035em]">
            Your photos <span className="marker">never leave</span> your phone
          </h2>
          <ul className="mt-8 flex flex-wrap gap-3.5">
            {CHIPS.map(({ label, Icon, className }) => (
              <li
                key={label}
                className={cn(
                  "inline-flex items-center gap-2.5 rounded-full border-2 border-skin py-2 pl-2 pr-4 text-[1.0625rem] font-semibold shadow-[4px_4px_0_var(--color-skin)] transition-transform duration-300 hover:-translate-y-0.5 hover:rotate-0",
                  className,
                )}
              >
                <span className="grid size-8 place-items-center rounded-full border-2 border-skin bg-card">
                  <Icon aria-hidden="true" strokeWidth={2.4} className="size-4" />
                </span>
                {label}
              </li>
            ))}
          </ul>
          <p className="mt-7 max-w-[34rem] text-[1.1875rem] leading-[1.5]">
            The camera, the crop, the photo check and the model all run in your browser. There is
            nothing to install.
          </p>
        </div>

        <div className="sticker rotate-[1.5deg] p-7 sm:p-9">
          <p className="font-display text-[1.625rem] font-semibold leading-[1.15] tracking-[-0.02em]">
            Don&rsquo;t take our word for it. Your browser enforces it.
          </p>
          <p className="mt-5 w-fit rounded-xl border-2 border-skin bg-sun px-4 py-2.5 font-mono text-[clamp(1.0625rem,1.6vw,1.25rem)] font-medium">
            {CHECKED_BENTO.csp.highlight}
          </p>
          <p className="mt-5 text-[1.0625rem] leading-[1.55] text-moss">
            This line in the web scanner&rsquo;s security policy makes your browser refuse to send
            anything to another site. Our tests also record every request the scanner makes to its
            own, and none of them uploads anything.
          </p>
          <Link href={EVIDENCE.privacy} className="link mt-3 inline-flex min-h-11 items-center text-[1.0625rem] text-market">
            Read the full policy
          </Link>
        </div>
      </div>
    </section>
  );
}
