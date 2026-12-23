/**
 * Runs the synthetic interface scenarios from the original brief (fixtures/scenarios.json).
 * These test software state only — they are not training or evaluation evidence.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifyCameraError } from '../src/capture/machine';
import { loadModel } from '../src/inference/adapter';
import { interpretOutput } from '../src/inference/outcome';
import { testMetadata } from './helpers';

interface Scenario {
  id: string;
  input: { modelAvailable?: boolean; classLabels?: string[] | null; simulation?: boolean; scores?: number[]; cameraError?: string };
  expectedStatus: string;
  mustNotShow?: string[];
  requiredLabel?: string;
  expectedAction?: string;
}

const file = JSON.parse(readFileSync(new URL('../../fixtures/scenarios.json', import.meta.url), 'utf8')) as { synthetic: boolean; cases: Scenario[] };

async function run(s: Scenario): Promise<{ status: string; text: string }> {
  const i = s.input;
  if (i.cameraError) {
    const c = classifyCameraError(new DOMException('denied', i.cameraError));
    return { status: c.kind === 'unavailable' ? 'camera-unavailable' : 'camera-error', text: c.detail };
  }
  if (i.simulation) {
    const meta = testMetadata({ classes: (i.classLabels ?? []).map((id) => ({ id, label: id, description: '' })), output: { name: 'p', type: 'probabilities', temperature: 1 } });
    const o = interpretOutput(meta, i.scores, 'simulation');
    return { status: o.status, text: JSON.stringify(o) };
  }
  const meta = i.modelAvailable ? { ...testMetadata(), classes: i.classLabels } : null;
  const r = await loadModel({
    mode: 'local',
    baseUrl: 'https://app.test/',
    modelExpected: !!i.modelAvailable,
    fetchFn: async () => ({ ok: true, status: 200, json: async () => meta, arrayBuffer: async () => new ArrayBuffer(4) }),
    loadRuntime: async () => Promise.reject(new Error('not reached')),
  });
  if (r.ok) throw new Error('scenario unexpectedly produced a model');
  return { status: r.outcome.status, text: r.outcome.detail };
}

describe('fixtures/scenarios.json', () => {
  it('is marked synthetic', () => expect(file.synthetic).toBe(true));

  it.each(file.cases.map((c) => [c.id, c] as const))('%s', async (_id, s) => {
    const { status, text } = await run(s);
    expect(status).toBe(s.expectedStatus);
    for (const word of s.mustNotShow ?? []) expect(text.toLowerCase()).not.toMatch(new RegExp(`\\b${word}\\b`));
    if (s.requiredLabel) expect(text).toContain(s.requiredLabel);
    if (s.expectedAction === 'Offer image upload') expect(text).toMatch(/upload a photo/i);
  });
});
