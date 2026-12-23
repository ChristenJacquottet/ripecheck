/**
 * Field log: a local record of results taken during in-store / at-home test sessions,
 * exported as JSONL in the "Field log record" format (docs/MODEL_CONTRACT.md) and imported
 * on the training machine with `ripecheck-ml datasets import-field`. Nothing is uploaded;
 * photos are only saved when the user taps "Save photo".
 */
import type { CropRect } from '../crop/geometry';
import type { AnalysisOutcome, AppMode } from '../inference/outcome';

export interface FieldLogRecord {
  sample_id: string;
  source: 'field';
  status: AnalysisOutcome['status'];
  top_class: string | null;
  probabilities: Record<string, number> | null;
  model_id: string | null;
  model_version: string | null;
  fruit_id: string;
  captured_at: string;
  device: string;
  notes: string;
  image_file: string;
  image_width: number;
  image_height: number;
  crop: { x: number; y: number; size: number };
  app_mode: AppMode;
  image_source: 'camera' | 'upload';
  /** Optional tester answer to "does it yield to gentle pressure?" — logged for evaluation only. */
  firmness_answer: FirmnessAnswer | null;
  /** Photo-quality heuristic verdict for the analysed square (null = ok). */
  quality_issue: string | null;
  /** 1 for a single scan, 2 for the second side of a two-view scan. */
  view_index: number;
}

export const FIRMNESS_ANSWERS = ['firm', 'slight-give', 'soft', 'very-soft'] as const;
export type FirmnessAnswer = (typeof FIRMNESS_ANSWERS)[number];

const KEY = 'ripecheck.fieldlog.v1';

export function normaliseFruitId(raw: string): string | null {
  const id = raw.trim().replace(/\s+/g, '-');
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(id) ? id : null;
}

export function compactTimestamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '');
}

export function deviceSummary(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  const browser = /EdgA?\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}; ${browser}`;
}

export function makeRecord(args: {
  fruitId: string;
  outcome: AnalysisOutcome;
  crop: CropRect;
  image: { width: number; height: number; source: 'camera' | 'upload' };
  mode: AppMode;
  at: Date;
  userAgent: string;
  notes?: string;
  firmnessAnswer?: FirmnessAnswer | null;
  qualityIssue?: string | null;
  viewIndex?: number;
}): FieldLogRecord {
  const { outcome } = args;
  const scored = outcome.status !== 'unavailable' && outcome.status !== 'error';
  const sampleId = `${args.fruitId}-${compactTimestamp(args.at)}`;
  return {
    sample_id: sampleId,
    source: 'field',
    status: outcome.status,
    top_class: scored ? outcome.top.id : null,
    probabilities: scored ? Object.fromEntries(outcome.scores.map((s) => [s.id, s.probability])) : null,
    model_id: scored ? outcome.model.modelId : null,
    model_version: scored ? outcome.model.version : null,
    fruit_id: args.fruitId,
    captured_at: args.at.toISOString(),
    device: deviceSummary(args.userAgent),
    notes: args.notes ?? '',
    image_file: `${sampleId}.jpg`,
    image_width: args.image.width,
    image_height: args.image.height,
    crop: { x: args.crop.x, y: args.crop.y, size: args.crop.width },
    app_mode: args.mode,
    image_source: args.image.source,
    firmness_answer: args.firmnessAnswer ?? null,
    quality_issue: args.qualityIssue ?? null,
    view_index: args.viewIndex ?? 1,
  };
}

export function toJsonl(records: FieldLogRecord[]): string {
  return records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : '');
}

export function loadLog(): FieldLogRecord[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as FieldLogRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLog(records: FieldLogRecord[]): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

/** Triggers a local download (no network: blob URL + download attribute). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves the analysed image (orientation already applied, no EXIF) as a JPEG. */
export function savePhoto(canvas: HTMLCanvasElement, filename: string): Promise<boolean> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return resolve(false);
        downloadBlob(blob, filename);
        resolve(true);
      },
      'image/jpeg',
      0.95,
    );
  });
}
