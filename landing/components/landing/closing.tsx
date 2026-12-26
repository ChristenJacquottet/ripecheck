import Link from "next/link";
import { IphoneLine, QrHandoff, ScanButton } from "@/components/landing/actions";
import { CheckPit } from "@/components/landing/mark";
import { CONTAINER } from "@/lib/layout";
import { cn } from "@/lib/utils";

/** Back to the skin: the lime edge, the green, and the mark at full size. */
export function Closing() {
  return (
    <section
      id="try"
      aria-labelledby="close-title"
      className="fit on-skin relative overflow-hidden border-t-[10px] border-lime bg-market text-paper max-lg:py-20"
    >
      <CheckPit className="pointer-events-none absolute -bottom-[16%] right-[-14%] hidden size-[42rem] text-lime md:block lg:right-[-2%]" />
      <div className={cn(CONTAINER, "relative")}>
        <CheckPit className="-ml-5 mb-6 size-32 text-lime md:hidden" />
        <h2 id="close-title" className="max-w-[8ch] text-[clamp(3.25rem,min(8vw,12.5svh),6.5rem)] leading-[0.96] tracking-[-0.04em]">
          Go meet an avocado
        </h2>
        <p className="mt-5 max-w-[28rem] text-[1.1875rem] leading-[1.5]">
          Open the scanner, point it at the fruit bowl, and see how an honest camera behaves.
        </p>
        <div className="mt-7 flex flex-col sm:flex-row">
          <ScanButton className="btn-lime" />
        </div>
        <QrHandoff className="mt-8" />
        <IphoneLine className="mt-6 max-w-[28rem] text-[1rem]" />
        <p className="mt-1 text-[1rem] lg:hidden">
          <Link href="/get" className="link inline-flex min-h-11 items-center">
            See every way to open RipeCheck
          </Link>
        </p>
      </div>
    </section>
  );
}
