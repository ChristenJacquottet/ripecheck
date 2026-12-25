import { useEffect, useRef } from 'react';
import { Scan } from 'lucide-react';
import type { CropOrigin } from '../app/useRipeCheck';
import type { CapturedImage } from '../capture/machine';
import { cropToOverlayPercent, type CropRect } from '../crop/geometry';

const PREVIEW_MAX = 960;

interface Props {
  image: CapturedImage;
  crop: CropRect;
  cropOrigin: CropOrigin;
}

/**
 * Compact dark-framed preview shown above the Result Sheet after 1-tap capture/upload.
 * Displays the exact analysed square overlay without forcing a manual crop stop.
 */
export function ResultPreview({ image, crop, cropOrigin }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlay = cropToOverlayPercent(crop, { width: image.width, height: image.height });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scale = Math.min(1, PREVIEW_MAX / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')?.drawImage(image.canvas, 0, 0, canvas.width, canvas.height);
  }, [image]);

  const badgeText = cropOrigin === 'auto' ? 'Auto-framed' : cropOrigin === 'manual' ? 'Custom crop' : 'Centred frame';

  return (
    <div
      className="relative flex items-center justify-center bg-chrome px-4 py-4"
      data-testid="result-preview"
      data-crop-origin={cropOrigin}
      data-crop-side={crop.width}
    >
      <div className="relative w-fit overflow-hidden rounded-2xl ring-1 ring-white/12">
        <canvas
          ref={canvasRef}
          className="block h-auto max-h-[min(34dvh,19rem)] w-auto max-w-full"
          aria-label={`Captured photo, ${image.width} by ${image.height} pixels`}
          role="img"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-lg border-2 border-reticle-lock shadow-[0_0_0_9999px_rgb(11_16_11/0.42)]"
          style={{ left: `${overlay.left}%`, top: `${overlay.top}%`, width: `${overlay.width}%`, height: `${overlay.height}%` }}
        />
        <span className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-chrome/75 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
          <Scan className="size-3 text-reticle-lock" aria-hidden="true" />
          {badgeText} · {crop.width}px
        </span>
      </div>
    </div>
  );
}
