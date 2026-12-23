import { useEffect, useRef } from 'react';
import { ArrowUpRight, CircleCheck, Cpu, Images, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { readPixels } from '../capture/image';
import type { CapturedImage } from '../capture/machine';
import { QUALITY_GUIDANCE, type QualityResult } from '../capture/quality';
import type { CropRect } from '../crop/geometry';
import type { ColorStats } from '../inference/colorStats';
import type { AnalysisOutcome, AppMode } from '../inference/outcome';
import { preprocess } from '../inference/preprocess';
import { SAMPLE_BY_ID, SAMPLES, type SampleId } from '../samples/procedural';
import { sampleThumbnail } from '../samples/sampleFile';

const THUMB = { width: 144, height: 192 };

function SampleThumb({ id }: { id: SampleId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    // Decorative: without canvas pixel access (some test DOMs) the tile just stays blank.
    if (typeof ImageData !== 'function' || typeof ctx?.putImageData !== 'function') return;
    ctx.putImageData(sampleThumbnail(id, THUMB.width, THUMB.height), 0, 0);
  }, [id]);
  return <canvas ref={ref} width={THUMB.width} height={THUMB.height} aria-hidden="true" className="aspect-[3/4] w-full rounded-lg bg-muted shadow-sm" />;
}

/**
 * Start-screen gallery: one click runs a drawn avocado through the real on-device
 * pipeline, for visitors without a camera or an avocado to hand.
 */
export function SampleGallery({ onPick, disabled }: { onPick: (id: SampleId) => void; disabled?: boolean }) {
  return (
    <section aria-labelledby="samples-title" className="w-full max-w-md space-y-3 rounded-2xl border border-dashed bg-card/70 p-3 text-left sm:p-4" data-testid="sample-gallery">
      <div className="flex items-center gap-2">
        <Images className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <h3 id="samples-title" className="font-display text-lg font-semibold leading-tight">
          No avocado handy? Try a sample
        </h3>
      </div>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {SAMPLES.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onPick(s.id)}
              disabled={disabled}
              aria-label={`Try sample: ${s.title}. ${s.hint}.`}
              data-sample={s.id}
              className="flex w-full min-w-0 flex-col items-center gap-1 rounded-xl p-1 text-center outline-none transition-colors hover:bg-muted/70 focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <SampleThumb id={s.id} />
              <span className="w-full text-xs font-medium leading-tight text-balance">{s.title}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Computer-drawn illustrations, not photos. Each one goes through the same on-device steps as your own photo (decode, crop, quality check, preprocessing, model), and
        nothing is uploaded.
      </p>
    </section>
  );
}

/** Input size shown when no model is loaded: the size RipeCheck's models have used so far. */
const DEFAULT_MODEL_INPUT = { width: 224, height: 224 } as const;

/** The input a model of this size would receive for this crop (normalisation left out for display). */
function PreprocessPreview({ image, crop, size }: { image: CapturedImage; crop: CropRect; size: { width: number; height: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height } = size;
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    try {
      const t = preprocess(readPixels(image.canvas), crop, { width, height, mean: [0, 0, 0], std: [1, 1, 1] });
      const plane = width * height;
      const rgba = new Uint8ClampedArray(plane * 4);
      for (let i = 0; i < plane; i++) {
        rgba[i * 4] = Math.round(t[i]! * 255);
        rgba[i * 4 + 1] = Math.round(t[plane + i]! * 255);
        rgba[i * 4 + 2] = Math.round(t[2 * plane + i]! * 255);
        rgba[i * 4 + 3] = 255;
      }
      ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
    } catch {
      // A preview only: the analysis itself reports its own preprocessing errors.
    }
  }, [image, crop, width, height]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className="size-24 shrink-0 rounded-md border bg-muted object-contain [image-rendering:pixelated]"
      aria-label={`The ${width} by ${height} pixel model input`}
      role="img"
    />
  );
}

type StepTone = 'ok' | 'warn' | 'none';

function Step({ n, title, tone = 'ok', children, testId }: { n: number; title: string; tone?: StepTone; children: React.ReactNode; testId?: string }) {
  return (
    <li className="flex gap-3" data-testid={testId} data-tone={tone}>
      <span
        className={cn(
          'grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold',
          tone === 'warn' ? 'bg-warning text-warning-foreground' : tone === 'none' ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground',
        )}
        aria-hidden="true"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{title}</p>
        <div className="space-y-1.5 text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

function modelStep(outcome: AnalysisOutcome): { tone: StepTone; text: string } {
  if (outcome.status === 'unavailable') {
    return {
      tone: 'none',
      text: 'No validated ripeness model is installed in this build, so RipeCheck refuses to answer, even for a drawing whose label it could look up. That refusal is the point.',
    };
  }
  if (outcome.status === 'error') return { tone: 'warn', text: outcome.detail };
  const pct = `${(outcome.top.probability * 100).toFixed(0)}%`;
  const head = outcome.status === 'uncertain' ? `Uncertain (top score ${outcome.top.label}, ${pct})` : `${outcome.top.label}, ${pct}`;
  const note =
    outcome.resultKind === 'simulated-result'
      ? ' This is the synthetic test model: three ONNX nodes that compare red with green. It has never seen an avocado.'
      : outcome.resultKind === 'evaluation-result'
        ? ' This is an unvalidated candidate model in evaluation mode.'
        : '';
  return { tone: outcome.status === 'uncertain' ? 'warn' : 'ok', text: `${outcome.label}: ${head}.${note}` };
}

interface WalkthroughProps {
  id: SampleId;
  /** The loaded model's input size, or null without a model (a default size is shown). */
  modelInput: { width: number; height: number } | null;
  image: CapturedImage;
  crop: CropRect;
  outcome: AnalysisOutcome;
  quality: QualityResult | null;
  color: ColorStats | null;
  mode: AppMode;
}

/** What happened to a gallery sample, step by step, next to the app's normal answer. */
export function SampleWalkthrough({ id, image, crop, outcome, quality, color, mode, modelInput }: WalkthroughProps) {
  const spec = SAMPLE_BY_ID[id];
  const model = modelStep(outcome);
  const inputSize = modelInput ?? DEFAULT_MODEL_INPUT;
  return (
    <Card className="gap-4 p-5 shadow-soft" data-testid="sample-walkthrough" data-sample={id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pipeline walkthrough</p>
          <h3 className="font-display text-xl font-semibold">Sample: {spec.title}</h3>
        </div>
        <Badge variant="outline" className="rounded-full">
          Drawn, not a photo
        </Badge>
      </div>
      <ol className="space-y-3 text-sm">
        <Step n={1} title="Decoded on this device">
          <p>
            A {image.width} × {image.height} PNG, drawn in this browser and decoded exactly like an upload.
          </p>
          <p className="flex items-center gap-1.5 text-foreground/80">
            <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" /> Nothing was sent anywhere.
          </p>
        </Step>
        <Step n={2} title="Cropped">
          <p>
            A {crop.width} px square at {crop.x}, {crop.y}, in source pixels. Move the square on the photo and press Analyse again to see each step change.
          </p>
        </Step>
        <Step n={3} title="Photo-quality check" tone={quality?.issue ? 'warn' : 'ok'} testId="walkthrough-quality">
          <p className="flex items-start gap-1.5 text-foreground/80">
            {quality?.issue ? (
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden="true" />
            ) : (
              <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
            )}
            <span>{quality ? (quality.issue ? QUALITY_GUIDANCE[quality.issue].long : 'Passed: bright, sharp and detailed enough to look at.') : 'Not measured.'}</span>
          </p>
          {quality && (
            <p className="font-mono text-[11px]">
              luma {quality.metrics.luma.toFixed(0)} · contrast {quality.metrics.contrast.toFixed(1)} · sharpness {quality.metrics.sharpness.toFixed(1)}
            </p>
          )}
        </Step>
        {color && (
          <Step n={4} title="Colour readout">
            <p className="flex items-center gap-2">
              <span
                className="inline-block size-4 shrink-0 rounded border"
                style={{ backgroundColor: `rgb(${color.meanRgb.map((v) => Math.round(v)).join(', ')})` }}
                aria-hidden="true"
              />
              <span>
                Mean hue {color.hue.toFixed(0)}°, brightness {(color.brightness * 100).toFixed(0)}%. A measurement, not a verdict.
              </span>
            </p>
          </Step>
        )}
        <Step n={5} title="Preprocessed for a model" testId="walkthrough-preprocess">
          <div className="flex items-start gap-3">
            <PreprocessPreview image={image} crop={crop} size={inputSize} />
            <p>
              {inputSize.width} × {inputSize.height} pixels,{' '}
              {modelInput ? 'the loaded model’s input size' : 'a default model input size (no model is loaded)'}.{' '}
              <span className="font-mono text-[11px]">ripecheck-preprocess-v1</span> is the same arithmetic as the Python training pipeline, checked against shared golden vectors
              (largest difference 5e-15).
            </p>
          </div>
        </Step>
        <Step n={6} title="Model" tone={model.tone} testId="walkthrough-model">
          <p className="flex items-start gap-1.5">
            <Cpu className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{model.text}</span>
          </p>
        </Step>
      </ol>
      <p className="rounded-lg bg-muted px-3 py-2 text-sm" data-testid="sample-drawn-as">
        <span className="font-medium">Drawn as:</span> {spec.drawnAs}. That is the label the illustration was made with, not something RipeCheck worked out.
      </p>
      {mode === 'local' && (
        <a
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          href={`./?mode=simulation&sample=${id}`}
          data-testid="sample-simulation-link"
        >
          See it pass through the synthetic test model (simulation) <ArrowUpRight className="size-4" aria-hidden="true" />
        </a>
      )}
    </Card>
  );
}
