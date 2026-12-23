import { useEffect, useId, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronRight, Crop, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CapturedImage } from '../capture/machine';
import { clampSquareCrop, cropToOverlayPercent, defaultCrop, displayDeltaToSource, moveCrop, resizeCrop, type CropRect } from '../crop/geometry';

interface Props {
  image: CapturedImage;
  crop: CropRect;
  disabled: boolean;
  onChange: (crop: CropRect) => void;
}

const PREVIEW_MAX = 1280;

/**
 * Square crop editor. The crop is stored in source pixels; the frame is positioned in
 * percentages of the preview box, so preview scaling never changes what gets analysed.
 * Pointer: drag the frame to move, drag the corner to resize. Keyboard: arrows move,
 * Shift+arrows resize. Exact numbers are editable under "Exact crop".
 */
export function CropEditor({ image, crop, disabled, onChange }: Props) {
  const previewRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ mode: 'move' | 'resize'; x: number; y: number; start: CropRect } | null>(null);
  const helpId = useId();
  const fieldId = useId();
  const source = { width: image.width, height: image.height };

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const scale = Math.min(1, PREVIEW_MAX / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')?.drawImage(image.canvas, 0, 0, canvas.width, canvas.height);
  }, [image]);

  const overlay = cropToOverlayPercent(crop, source);
  const step = Math.max(1, Math.round(Math.min(image.width, image.height) * 0.02));

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (disabled) return;
    e.preventDefault();
    const mode = (e.target as HTMLElement).dataset.drag === 'resize' ? 'resize' : 'move';
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { mode, x: e.clientX, y: e.clientY, start: crop };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    const box = boxRef.current?.getBoundingClientRect();
    if (!drag || !box || box.width === 0 || box.height === 0) return;
    const d = displayDeltaToSource(e.clientX - drag.x, e.clientY - drag.y, box, source);
    onChange(drag.mode === 'move' ? moveCrop(drag.start, d.dx, d.dy, source) : resizeCrop(drag.start, Math.max(d.dx, d.dy) * 2, source));
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const dir = dirs[e.key];
    if (!dir) return;
    e.preventDefault();
    if (e.shiftKey) onChange(resizeCrop(crop, (dir[0] || -dir[1]) * step * 2, source));
    else onChange(moveCrop(crop, dir[0] * step, dir[1] * step, source));
  };

  const setField = (field: 'x' | 'y' | 'size', value: string) => {
    const v = Number.parseInt(value, 10);
    if (!Number.isFinite(v)) return;
    const next = field === 'size' ? { ...crop, width: v, height: v } : { ...crop, [field]: v };
    onChange(clampSquareCrop(next, source));
  };

  const fields = [
    { key: 'x', label: 'X', value: crop.x, min: 0, testId: 'crop-x' },
    { key: 'y', label: 'Y', value: crop.y, min: 0, testId: 'crop-y' },
    { key: 'size', label: 'Size', value: crop.width, min: 1, testId: 'crop-size' },
  ] as const;

  return (
    <section aria-label="Crop" className="flex flex-col gap-3">
      <div className="flex justify-center overflow-hidden rounded-2xl bg-muted shadow-soft ring-1 ring-black/5">
      <div
        ref={boxRef}
        className="relative w-fit touch-none select-none overflow-hidden leading-none"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <canvas ref={previewRef} className="block h-auto max-h-[min(46dvh,36rem)] w-auto max-w-full md:max-h-[min(68vh,36rem)]" data-testid="crop-preview" aria-label={`Captured image ${image.width} by ${image.height} pixels`} role="img" />
        <div
          className="absolute cursor-move rounded-md border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.5)] outline-none focus-visible:ring-4 focus-visible:ring-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          style={{ left: `${overlay.left}%`, top: `${overlay.top}%`, width: `${overlay.width}%`, height: `${overlay.height}%` }}
          tabIndex={disabled ? -1 : 0}
          role="group"
          aria-label={`Crop area: ${crop.width} pixel square at ${crop.x}, ${crop.y}`}
          aria-describedby={helpId}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
          data-testid="crop-frame"
        >
          {/* rule-of-thirds guides */}
          <span className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/35" aria-hidden="true" />
          <span className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/35" aria-hidden="true" />
          <span className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/35" aria-hidden="true" />
          <span className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/35" aria-hidden="true" />
          <span
            data-drag="resize"
            aria-hidden="true"
            className="absolute -bottom-3.5 -right-3.5 size-7 cursor-nwse-resize rounded-full border-[3px] border-white bg-primary shadow-md"
          />
        </div>
        <span className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-xs font-medium text-white backdrop-blur">
          <Crop className="size-3.5" aria-hidden="true" /> {crop.width}px square
        </span>
      </div>
      </div>

      <p id={helpId} className="text-sm text-muted-foreground">
        Drag the square over the fruit<span className="hidden sm:inline">, or focus it and use the arrow keys (Shift + arrows to resize)</span>. Only pixels inside the square are analysed.
      </p>

      <details className="exact-crop group rounded-xl border bg-card/60 px-4 py-2 text-sm">
        <summary className="flex cursor-pointer list-none items-center gap-2 py-1 font-medium text-muted-foreground hover:text-foreground focus-visible:text-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
          Exact crop (source pixels)
        </summary>
        <div className="flex flex-wrap items-end gap-3 pb-2 pt-3">
          {fields.map((f) => (
            <div key={f.key} className="grid gap-1.5">
              <Label htmlFor={`${fieldId}-${f.key}`} className="text-xs text-muted-foreground">
                {f.label}
              </Label>
              <Input
                id={`${fieldId}-${f.key}`}
                type="number"
                inputMode="numeric"
                min={f.min}
                value={f.value}
                disabled={disabled}
                onChange={(e) => setField(f.key, e.target.value)}
                data-testid={f.testId}
                className="w-24 tabular-nums"
              />
            </div>
          ))}
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(defaultCrop(source))}>
            <RotateCcw aria-hidden="true" /> Reset crop
          </Button>
        </div>
        <p className="pb-2 text-xs text-muted-foreground">
          Image {image.width} × {image.height} px ({image.source === 'camera' ? 'camera frame' : image.source === 'sample' ? 'drawn sample, decoded like an upload' : 'uploaded, orientation applied'}).
        </p>
      </details>
    </section>
  );
}
