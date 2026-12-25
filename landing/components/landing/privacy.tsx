import Link from "next/link";
import { CloudOff, MonitorSmartphone, UserX } from "lucide-react";
import { CONTAINER } from "@/lib/layout";
import { EVIDENCE } from "@/lib/facts";
import { cn } from "@/lib/utils";

const chips = [
  { label: "No uploads", Icon: CloudOff, className: "bg-sun -rotate-2" },
  { label: "No account", Icon: UserX, className: "bg-lime rotate-[1.5deg]" },
  { label: "Works in your browser", Icon: MonitorSmartphone, className: "bg-leaf -rotate-1" },
] as const;

/** Privacy and honesty: plain-English on-device promise plus the warm research-preview card. */
export function Privacy() {
  return (
    <section
      id="privacy"
      aria-labelledby="privacy-title"
      className="slant-l relative bg-crema pb-[calc(var(--slant)+6.5rem)] pt-[calc(var(--slant)+5.5rem)]"
    >
      <div className={cn(CONTAINER, "grid items-center gap-14 lg:grid-cols-[1.1fr_0.9fr]")}>
        <div>
          <h2 id="privacy-title" className="text-[clamp(2.75rem,6.4vw,5.6rem)]">
            Your photos <span className="hl-lime">never leave</span> your phone.
          </h2>
          <ul className="mt-9 flex flex-wrap gap-3.5">
            {chips.map(({ label, Icon, className }) => (
              <li
                key={label}
                className={cn(
                  "inline-flex items-center gap-2.5 rounded-full border-2 border-skin py-2.5 pl-2.5 pr-4 text-[17px] font-bold shadow-[4px_4px_0_#0B3D22] transition-transform duration-300 hover:rotate-0 hover:-translate-y-0.5",
                  className,
                )}
              >
                <span className="grid size-8 place-items-center rounded-full border-2 border-skin bg-white">
                  <Icon className="size-4" strokeWidth={2.6} aria-hidden="true" />
                </span>
                {label}
              </li>
            ))}
          </ul>
          <p className="mt-8 max-w-[36ch] text-[clamp(1.15rem,1.7vw,1.4rem)] font-semibold leading-snug">
            In the web scanner, the browser itself blocks the page from sending your photo anywhere.
            No account, nothing to install.
          </p>
          <p className="mt-4 flex flex-wrap items-center gap-2 text-[14.5px] text-moss">
            Enforced by its security policy:
            <code className="rounded-md border-[1.5px] border-skin bg-white px-2 py-0.5 font-mono text-[13px] text-skin">
              connect-src &apos;self&apos;
            </code>
          </p>
        </div>

        <div className="sticker relative rotate-2 p-7 sm:p-8">
          <span className="inline-block -rotate-3 rounded-[12px] border-2 border-skin bg-dragonfruit px-3.5 py-2.5 font-display text-[17px] font-extrabold leading-none text-white shadow-[3px_3px_0_#0B3D22]">
            Research preview
          </span>
          <p className="mt-5 text-[18px] leading-relaxed">
            We trained a ripeness model on studio photos. It did not pass our release gate, and no
            phone photos have been scored yet. So RipeCheck tells you that, instead of guessing.
          </p>
          <p className="mt-5 font-display text-[23px] font-extrabold leading-tight tracking-[-0.02em] text-market">
            We&apos;d rather be honest than confident.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <a href="#stages" className="pill pill-sm">
              Try the sample avocados
            </a>
            <Link
              href={EVIDENCE.overview}
              className="inline-flex min-h-11 items-center font-bold underline decoration-2 underline-offset-4 hover:text-market"
            >
              Read how we test →
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
