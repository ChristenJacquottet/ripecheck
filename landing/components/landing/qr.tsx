import qrcode from "qrcode-generator";

interface QrProps {
  /** The address the code encodes. Also used as its text alternative. */
  value: string;
  /** Rendered edge in px. Keep it at 128 or more. */
  size?: number;
  fg?: string;
  bg?: string;
  className?: string;
  /** Quiet zone in modules. The spec asks for 4; a tile with its own padding can supply part of it. */
  quiet?: number;
}

/** A real, scannable QR code as inline SVG, rendered on the server. */
export function Qr({ value, size = 144, fg = "#000", bg = "#fff", className, quiet = 4 }: QrProps) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const count = n + quiet * 2;

  return (
    <svg
      role="img"
      aria-label={`QR code for ${value}`}
      width={size}
      height={size}
      viewBox={`0 0 ${count} ${count}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={count} height={count} fill={bg} />
      <path d={d} fill={fg} />
    </svg>
  );
}
