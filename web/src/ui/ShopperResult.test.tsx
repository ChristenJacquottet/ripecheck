// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { QualityResult } from '../capture/quality';
import { EVALUATION_LABEL, SIMULATION_LABEL, type AnalysisOutcome, type ResultStatus } from '../inference/outcome';
import { ShopperResult } from './ShopperResult';

afterEach(cleanup);

function result(resultKind: ResultStatus, label: string): AnalysisOutcome {
  const top = { id: 'ready', label: 'Ready', probability: 0.9 };
  return {
    status: resultKind,
    resultKind,
    label,
    top,
    scores: [top, { id: 'firm', label: 'Firm', probability: 0.1 }],
    minConfidence: 0.6,
    model: { modelId: 'm', version: '0.0.0', kind: resultKind === 'simulated-result' ? 'synthetic-fixture' : 'candidate' },
  };
}

const show = (outcome: AnalysisOutcome, quality: QualityResult | null = null) =>
  render(<ShopperResult outcome={outcome} quality={quality} views={1} canAddView={false} onAddView={() => undefined} />);

describe('ShopperResult Hass disclaimer', () => {
  it('is left out for the synthetic test model, which was never trained on avocados', () => {
    show(result('simulated-result', SIMULATION_LABEL));
    expect(screen.getByTestId('shopper-headline')).toHaveTextContent('Ready to eat');
    expect(screen.queryByTestId('hass-disclaimer')).toBeNull();
  });

  it('stays out when a photo-quality problem turns a simulated answer into "Hard to tell"', () => {
    show(result('simulated-result', SIMULATION_LABEL), { issue: 'too-dark', metrics: { luma: 30, contrast: 10, sharpness: 40, clipped: 0 } });
    expect(screen.getByTestId('shopper-headline')).toHaveTextContent('Hard to tell');
    expect(screen.queryByTestId('hass-disclaimer')).toBeNull();
  });

  it('is shown for a model trained on Hass photos', () => {
    show(result('evaluation-result', EVALUATION_LABEL));
    expect(screen.getByTestId('hass-disclaimer')).toHaveTextContent('trained on Hass avocados');
  });

  it('is not shown without a model', () => {
    show({ status: 'unavailable', reason: 'no-model', detail: 'none' });
    expect(screen.queryByTestId('hass-disclaimer')).toBeNull();
  });
});
