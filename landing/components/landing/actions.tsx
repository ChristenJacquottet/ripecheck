import Link from "next/link";
import { Qr } from "@/components/landing/qr";
import { AppIcon } from "@/components/landing/mark";
import {
  GET_URL,
  GET_URL_DISPLAY,
  IOS_SOURCE_URL,
  TESTFLIGHT_URL,
  WEB_SCANNER_ROOT_URL,
  WEB_SCANNER_SAMPLE_URL,
} from "@/lib/facts";
import { cn } from "@/lib/utils";

/**
 * Opens the live web scanner. Phones get the camera, in the scanner's own words. Laptops get a
 * finished scan of a drawn sample, because the camera address would only show them a QR code.
 * CSS picks one, so it works without JavaScript. `compact` shows just "Scan" where the header is
 * tight, and keeps the full name for screen readers.
 */
export function ScanButton({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <>
      <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className={cn("btn desk:hidden", className)}>
        <span>
          Scan<span className={compact ? "max-lg:sr-only" : undefined}> an avocado</span>
        </span>
      </a>
      <a href={WEB_SCANNER_SAMPLE_URL} rel="noreferrer" className={cn("btn hidden desk:inline-flex", className)}>
        Run a sample scan
      </a>
    </>
  );
}

/**
 * Laptop to phone. The code carries the absolute /get address. Hidden on touch screens and
 * narrow windows, where the reader is already holding the phone.
 */
export function QrHandoff({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-5 max-lg:hidden pointer-coarse:hidden", className)}>
      <Qr value={GET_URL} size={112} quiet={3} fg="#0B3D22" bg="#FBF8F0" className="shrink-0 rounded-2xl" />
      <div className="text-[1.0625rem] leading-snug">
        <p className="max-w-[17rem]">For a real avocado, point your phone&rsquo;s camera at the code, or open</p>
        <Link href="/get" className="link mt-1 inline-block whitespace-nowrap">
          {GET_URL_DISPLAY}
        </Link>
      </div>
    </div>
  );
}

/**
 * The native app, by what is built. The TestFlight button appears on its own once
 * NEXT_PUBLIC_TESTFLIGHT_URL holds a verified invite; until then the source is the link.
 */
export function IphoneCard({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-start gap-4", className)}>
      <AppIcon className="mt-1 size-14 border-2 border-lime" />
      <div>
        <p className="text-[1.0625rem] font-semibold leading-snug">The native iPhone app</p>
        <p className="mt-0.5 text-[1rem] leading-[1.45]">
          SwiftUI, Apple Vision and Core ML. {TESTFLIGHT_URL ? "Now in beta." : "Open source now, TestFlight next."}
        </p>
        <p className="flex flex-wrap items-center gap-x-5">
          {TESTFLIGHT_URL ? (
            <a href={TESTFLIGHT_URL} rel="noreferrer" className="btn btn-lime btn-sm my-2">
              Join the beta on TestFlight
            </a>
          ) : null}
          <a href={IOS_SOURCE_URL} rel="noreferrer" className="link inline-flex min-h-11 items-center lg:min-h-8">
            See the iOS source
          </a>
        </p>
      </div>
    </div>
  );
}
