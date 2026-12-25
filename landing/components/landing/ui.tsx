"use client";

import { useId, type ReactNode } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { Qr } from "@/components/landing/qr";
import {
  EDITORIAL_LABEL,
  GET_URL,
  GET_URL_DISPLAY,
  TESTFLIGHT_URL,
  WEB_SCANNER_ROOT_URL,
} from "@/lib/facts";
import { EDIT } from "@/lib/layout";

export { CONTAINER, EDIT } from "@/lib/layout";

/** Sticker-style reveal: a short rise that keeps any resting tilt. */
export function Reveal({
  children,
  index = 0,
  className,
}: {
  children: ReactNode;
  index?: number;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.55, ease: EDIT, delay: Math.min(index, 6) * 0.06 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Check-Pit brand mark (constructed on a 100-unit grid; inherits fill via currentColor). */
export function AvocadoMark({ size = 34, className }: { size?: number; className?: string }) {
  const maskId = useId();
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <g fill="currentColor">
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <path
            fill="#fff"
            d="M32.86 17.83A18.33 18.33 0 0 1 67.14 17.83L79.71 50.95A31.78 31.78 0 1 1 20.29 50.95Z"
          />
          <path
            d="M11.94 42.49L40.22 70.78L84.96 4.45"
            fill="none"
            stroke="#000"
            strokeWidth="7"
            strokeLinejoin="miter"
            strokeMiterlimit={10}
          />
        </mask>
        <path
          mask={`url(#${maskId})`}
          d="M32.86 17.83A18.33 18.33 0 0 1 67.14 17.83L79.71 50.95A31.78 31.78 0 1 1 20.29 50.95Z"
        />
      </g>
    </svg>
  );
}

/** Wordmark lockup used by the nav, footer and sub-pages. */
export function Brand({ size = 34, className }: { size?: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <AvocadoMark size={size} />
      <span className="font-display text-[22px] font-extrabold leading-none tracking-[-0.03em] sm:text-[24px]">
        RipeCheck
      </span>
    </span>
  );
}

/** Mandatory caption for every editorial avocado photo. */
export function EditorialLabel({ className }: { className?: string }) {
  return <span className={cn("micro max-w-full", className)}>{EDITORIAL_LABEL}</span>;
}

/** Dashed chip signalling something that is not real yet. */
export function PlannedChip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("chip-dashed", className)}>{children}</span>;
}

/** The iPhone app status chip: dashed "coming next" until a verified TestFlight link exists. */
export function IphoneChip({ className }: { className?: string }) {
  if (TESTFLIGHT_URL) {
    return (
      <Link href="/get" className={cn("chip-dashed border-solid no-underline", className)}>
        iPhone beta · TestFlight
      </Link>
    );
  }
  return <PlannedChip className={className}>iPhone app · coming next</PlannedChip>;
}

/** Primary market-green pill to the live web scanner, with the chili hover wipe. */
export function ScanPill({
  className,
  size = "md",
  children = "Scan an avocado",
}: {
  className?: string;
  size?: "md" | "sm";
  children?: ReactNode;
}) {
  return (
    <a
      href={WEB_SCANNER_ROOT_URL}
      rel="noreferrer"
      className={cn("pill", size === "sm" && "pill-sm", className)}
    >
      {children}
      <span className="arrow" aria-hidden="true">
        →
      </span>
    </a>
  );
}

/**
 * QR handoff sticker card. Encodes the absolute /get URL so a laptop visitor can move to
 * their phone; hidden on touch devices and small screens where it would be useless.
 */
export function QrHandoffCard({
  className,
  title = "On a laptop? Scan to open on your phone",
  body = "Opens the web scanner in your phone's browser. No install, no account.",
}: {
  className?: string;
  title?: string;
  body?: string;
}) {
  return (
    <div
      className={cn(
        "sticker flex max-w-[360px] items-center gap-4 p-3.5 pr-5 transition-[transform,box-shadow] duration-400 ease-[cubic-bezier(0.3,1,0.8,1)] hover:rotate-0 hover:-translate-y-1 hover:shadow-[6px_6px_0_#0B3D22] max-lg:hidden pointer-coarse:hidden",
        className,
      )}
    >
      <div className="shrink-0 overflow-hidden rounded-[12px] border-2 border-skin bg-white p-1">
        <Qr value={GET_URL} size={100} fg="#0B3D22" bg="#FFFFFF" rounded quiet={1} className="block" />
      </div>
      <div className="min-w-0">
        <p className="font-display text-[19px] font-extrabold leading-[1.1] tracking-[-0.02em]">{title}</p>
        <p className="mt-1.5 text-[13.5px] leading-snug text-moss">{body}</p>
        <Link
          href="/get"
          className="mt-2 inline-block max-w-full truncate font-mono text-[11.5px] font-medium text-market underline decoration-market/40 underline-offset-4 hover:decoration-market"
        >
          {GET_URL_DISPLAY}
        </Link>
      </div>
    </div>
  );
}
