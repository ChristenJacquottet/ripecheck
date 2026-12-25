import { useMemo } from 'react';
import { Monitor, ShieldCheck, Smartphone } from 'lucide-react';
import { AvocadoMark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import type { AppMode } from '../inference/outcome';
import type { SampleId } from '../samples/procedural';
import { encodeQr, qrSvgPath } from './qrCode';

/** Desktop handoff triggers on wide fine-pointer viewports (laptops/desktops, never phones). */
export const DESKTOP_HANDOFF_QUERY = '(min-width: 900px) and (pointer: fine)';

export const DESKTOP_BYPASS_KEY = 'ripecheck.desktopBypass.v1';

const FALLBACK_ORIGIN = 'https://ripecheck-ashy.vercel.app/';

/**
 * Deep links (`?desktop=1`, `?sample=...`, `?mode=...`) bypass the phone-handoff gate
 * immediately so sample walkthroughs, evaluation/simulation links, and desktop overrides
 * open straight into the scanner.
 */
export function shouldBypassDesktopGate(search: string, mode: AppMode, initialSample: SampleId | null): boolean {
  if (mode !== 'local' || initialSample !== null) return true;
  const params = new URLSearchParams(search);
  return params.get('desktop') === '1' || params.has('sample') || params.has('mode');
}

export function readDesktopBypass(): boolean {
  try {
    return window.sessionStorage.getItem(DESKTOP_BYPASS_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeDesktopBypass(): void {
  try {
    window.sessionStorage.setItem(DESKTOP_BYPASS_KEY, '1');
  } catch {
    /* sessionStorage unavailable: keep bypass in component state */
  }
}

/** Resolves the clean app origin URL encoded into the handoff QR code. */
export function resolveHandoffUrl(): string {
  try {
    const url = new URL('./', window.location.href);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      const href = url.origin + url.pathname;
      if (href.length <= 150) return href;
    }
  } catch {
    /* fall through */
  }
  return FALLBACK_ORIGIN;
}

interface Props {
  onContinue: () => void;
  url?: string;
}

/**
 * Clean, single-screen desktop phone-handoff view on warm crema/skin styling. Points
 * desktop visitors to scan on their phone camera while preserving a 1-click escape hatch.
 */
export function DesktopHandoff({ onContinue, url }: Props) {
  const targetUrl = url ?? resolveHandoffUrl();
  const displayHost = targetUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const qr = useMemo(() => {
    const matrix = encodeQr(targetUrl);
    const quiet = 4;
    return {
      path: qrSvgPath(matrix, quiet),
      viewSize: matrix.size + quiet * 2,
    };
  }, [targetUrl]);

  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-between bg-background px-6 py-8 text-foreground"
      data-testid="desktop-handoff"
    >
      <header className="flex w-full max-w-xl items-center justify-between">
        <a href="./" className="inline-flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
          <AvocadoMark className="size-9 shrink-0 text-primary" />
          <span className="font-display text-xl font-semibold tracking-tight text-foreground">RipeCheck</span>
        </a>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
          On-device only
        </span>
      </header>

      <main className="my-8 w-full max-w-md">
        <section
          aria-labelledby="handoff-title"
          className="flex flex-col items-center gap-6 rounded-3xl border border-border bg-card p-8 text-center shadow-soft"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
            <Smartphone className="size-3.5 text-primary" aria-hidden="true" />
            Phone camera experience
          </span>

          <div className="space-y-2.5">
            <h1 id="handoff-title" className="font-display text-3xl font-semibold leading-tight text-foreground">
              RipeCheck is built for your phone camera.
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Point your phone at the code below to open the scanner directly. Everything runs in your browser — no photo is ever uploaded.
            </p>
          </div>

          <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-border bg-white p-4 shadow-xs">
            <svg
              role="img"
              aria-label={`QR code for ${targetUrl}`}
              width={204}
              height={204}
              viewBox={`0 0 ${qr.viewSize} ${qr.viewSize}`}
              shapeRendering="crispEdges"
              data-testid="handoff-qr"
              data-url={targetUrl}
              className="block rounded-lg"
            >
              <rect width={qr.viewSize} height={qr.viewSize} fill="#ffffff" />
              <path d={qr.path} fill="#0b3d22" />
            </svg>
            <span className="font-mono text-xs text-muted-foreground">{displayHost}</span>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="lg"
            onClick={onContinue}
            data-testid="desktop-continue"
            className="h-11 rounded-full px-5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Monitor className="size-4" aria-hidden="true" />
            Continue on desktop anyway
          </Button>
        </section>
      </main>

      <footer className="text-center text-xs text-muted-foreground">
        Research prototype — not a food-quality or safety tool. Pixels stay on your device.
      </footer>
    </div>
  );
}
