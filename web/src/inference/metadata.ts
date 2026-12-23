/**
 * Model metadata contract (schema version 1).
 *
 * This file is the single source of truth for the metadata that must accompany any
 * model loaded by RipeCheck. `npm run contract:schema` exports it as JSON Schema to
 * `contracts/model-metadata.schema.json`, which the Python training pipeline
 * (`ml/`) validates against when it exports a model. See docs/MODEL_CONTRACT.md.
 */
import { z } from 'zod';

export const PREPROCESSING_ID = 'ripecheck-preprocess-v1' as const;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/, 'lowercase hex sha256');
const finite = z.number().refine(Number.isFinite, 'must be finite');

export const ModelKind = z.enum([
  /** Hand-built deterministic graph used only to test software plumbing. */
  'synthetic-fixture',
  /** Trained on synthetic/smoke data to prove the training pipeline runs. Never a ripeness model. */
  'smoke',
  /** Trained on real data, awaiting or under evaluation. Loadable only in evaluation mode. */
  'candidate',
  /** Passed the documented evaluation gate. The only kind the default app mode will load. */
  'released',
]);
export type ModelKind = z.infer<typeof ModelKind>;

export const ClassSpec = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
  label: z.string().min(1).max(60),
  description: z.string().max(400),
});

export const ModelMetadataSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    modelId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'semver'),
    kind: ModelKind,
    task: z.string().min(1).max(80),
    createdAt: z.iso.datetime({ offset: true }),
    file: z.strictObject({
      path: z.string().regex(/^[A-Za-z0-9._-]+\.onnx$/, 'a bare .onnx filename next to model.json'),
      sha256,
      bytes: z.int().positive(),
    }),
    input: z.strictObject({
      name: z.string().min(1),
      layout: z.literal('NCHW'),
      width: z.int().min(16).max(1024),
      height: z.int().min(16).max(1024),
      channels: z.literal(3),
      colorSpace: z.literal('srgb'),
      preprocessing: z.literal(PREPROCESSING_ID),
      mean: z.tuple([finite, finite, finite]),
      std: z.tuple([finite, finite, finite]).refine((s) => s.every((v) => v > 0), 'std must be > 0'),
    }),
    output: z.strictObject({
      name: z.string().min(1),
      type: z.enum(['logits', 'probabilities']),
      /** Temperature applied to logits before softmax (from calibration). 1 = uncalibrated. */
      temperature: finite.refine((t) => t > 0, 'temperature must be > 0'),
    }),
    /** Ordered: index i of the output vector corresponds to classes[i]. */
    classes: z.array(ClassSpec).min(2).max(16),
    decision: z.strictObject({
      /** Below this top-class probability the app reports "uncertain". Not an accuracy figure. */
      minConfidence: finite.refine((v) => v > 0 && v <= 1, 'in (0, 1]'),
      calibrated: z.boolean(),
    }),
    provenance: z.strictObject({
      dataset: z.string().min(1),
      dataCard: z.string().nullable(),
      trainingRun: z.string().nullable(),
      notes: z.string(),
    }),
    evaluation: z.strictObject({
      status: z.enum(['not-evaluated', 'failed', 'passed']),
      report: z.string().nullable(),
      testSet: z.string().nullable(),
      summary: z.string().nullable(),
    }),
  })
  .superRefine((m, ctx) => {
    const ids = m.classes.map((c) => c.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['classes'], message: 'class ids must be unique' });
    }
    if (m.kind === 'released' && (m.evaluation.status !== 'passed' || !m.evaluation.report)) {
      ctx.addIssue({
        code: 'custom',
        path: ['evaluation'],
        message: 'a released model requires evaluation.status "passed" and a report path',
      });
    }
    if ((m.kind === 'synthetic-fixture' || m.kind === 'smoke') && m.evaluation.status === 'passed') {
      ctx.addIssue({
        code: 'custom',
        path: ['evaluation', 'status'],
        message: 'synthetic or smoke models cannot pass the ripeness evaluation gate',
      });
    }
  });

export type ModelMetadata = z.infer<typeof ModelMetadataSchema>;

export type MetadataParseResult =
  | { ok: true; metadata: ModelMetadata }
  | { ok: false; problems: string[] };

export function parseModelMetadata(raw: unknown): MetadataParseResult {
  const parsed = ModelMetadataSchema.safeParse(raw);
  if (parsed.success) return { ok: true, metadata: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}
