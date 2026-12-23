import type { ModelMetadata } from '../src/inference/metadata';

/** A valid metadata object for tests. Override fields per case. */
export function testMetadata(overrides: Partial<ModelMetadata> = {}): ModelMetadata {
  return {
    schemaVersion: 1,
    modelId: 'test-model',
    version: '0.0.1',
    kind: 'synthetic-fixture',
    task: 'synthetic-plumbing-test',
    createdAt: '2026-11-03T00:00:00Z',
    file: { path: 'model.onnx', sha256: 'a'.repeat(64), bytes: 4 },
    input: {
      name: 'input',
      layout: 'NCHW',
      width: 224,
      height: 224,
      channels: 3,
      colorSpace: 'srgb',
      preprocessing: 'ripecheck-preprocess-v1',
      mean: [0.5, 0.5, 0.5],
      std: [0.25, 0.25, 0.25],
    },
    output: { name: 'logits', type: 'logits', temperature: 1 },
    classes: [
      { id: 'class-a', label: 'Class A (synthetic)', description: '' },
      { id: 'class-b', label: 'Class B (synthetic)', description: '' },
    ],
    decision: { minConfidence: 0.6, calibrated: false },
    provenance: { dataset: 'none', dataCard: null, trainingRun: null, notes: '' },
    evaluation: { status: 'not-evaluated', report: null, testSet: null, summary: null },
    ...overrides,
  };
}
