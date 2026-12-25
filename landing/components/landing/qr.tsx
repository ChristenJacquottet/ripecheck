"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

interface QrProps {
  /** The address the code encodes. Also used as its text alternative. */
  value: string;
  /** Rendered edge in px. Keep it at 128 or more. */
  size?: number;
  fg?: string;
  bg?: string;
  className?: string;
  /** Soft-cornered modules and rounded finder eyes instead of hard squares. */
  rounded?: boolean;
  /** Quiet zone in modules. The spec asks for 4; a tile with its own padding can supply part of it. */
  quiet?: number;
}

/** A real, scannable QR code as inline SVG. */
export function Qr({ value, size = 144, fg = "#000", bg = "#fff", className, rounded = false, quiet = 4 }: QrProps) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    const inEye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    let path = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!qr.isDark(r, c)) continue;
        if (!rounded) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
        else if (!inEye(r, c)) {
          // A 0.92 module with 0.3 corners: soft to the eye, and decoder-tested at every size.
          const x = c + quiet + 0.34;
          const y = r + quiet + 0.04;
          path += `M${x} ${y}h.32a.3 .3 0 0 1 .3 .3v.32a.3 .3 0 0 1 -.3 .3h-.32a.3 .3 0 0 1 -.3 -.3v-.32a.3 .3 0 0 1 .3 -.3z`;
        }
      }
    }
    return { d: path, n };
  }, [value, rounded, quiet]);

  const count = n + quiet * 2;
  const eyes = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];

  return (
    <svg
      role="img"
      aria-label={`QR code for ${value}`}
      width={size}
      height={size}
      viewBox={`0 0 ${count} ${count}`}
      shapeRendering={rounded ? "geometricPrecision" : "crispEdges"}
      className={className}
    >
      <rect width={count} height={count} fill={bg} />
      <path d={d} fill={fg} />
      {rounded
        ? eyes.map(([r, c]) => (
            <g key={`${r}-${c}`} transform={`translate(${c + quiet} ${r + quiet})`}>
              <rect width="7" height="7" rx="2.1" fill={fg} />
              <rect x="1" y="1" width="5" height="5" rx="1.3" fill={bg} />
              <rect x="2" y="2" width="3" height="3" rx="0.95" fill={fg} />
            </g>
          ))
        : null}
    </svg>
  );
}
