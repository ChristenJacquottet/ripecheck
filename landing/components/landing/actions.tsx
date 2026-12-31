import Link from "next/link";
import { Qr } from "@/components/landing/qr";
import { GET_URL, GET_URL_DISPLAY, TESTFLIGHT_URL, WEB_SCANNER_ROOT_URL, WEB_SCANNER_SAMPLE_URL } from "@/lib/facts";
import { cn } from "@/lib/utils";

/**
 * Opens the live web scanner. Phones get the camera, in the scanner's own words. Laptops get a
 * finished scan of a drawn sample, because the camera address would only show them a QR code.
 * CSS picks one, so it works without JavaScript.
 */
export function ScanButton({ className }: { className?: string }) {
  return (
    <>
      <a href={WEB_SCANNER_ROOT_URL} rel="noreferrer" className={cn("btn desk:hidden", className)}>
        Scan an avocado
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

/** One honest line about the iPhone app. It becomes a link only when a verified invite exists. */
export function IphoneLine({ className }: { className?: string }) {
  return (
    <p className={className}>
      {TESTFLIGHT_URL ? (
        <a href={TESTFLIGHT_URL} rel="noreferrer" className="link">
          Join the iPhone beta on TestFlight
        </a>
      ) : (
        "An iPhone app is in the works. There is no TestFlight build yet."
      )}
    </p>
  );
}
