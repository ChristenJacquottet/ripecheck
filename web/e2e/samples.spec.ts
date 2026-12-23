import { expect, test, type Page, type Request } from '@playwright/test';
import { watchCsp } from './helpers';

/**
 * The sample gallery, the inference worker and the phone layout, against the production
 * build. The samples are procedural drawings: these tests prove the software path (decode,
 * crop, quality, preprocessing, worker, refusal), never anything about ripeness.
 */

let assertNoCsp: () => void;
test.beforeEach(({ page }) => {
  assertNoCsp = watchCsp(page);
});
test.afterEach(() => assertNoCsp());

/** Every request so far was a same-origin GET with no body. */
function expectSameOriginGets(requests: Request[], origin: string) {
  for (const r of requests) {
    expect(r.method(), r.url()).toBe('GET');
    expect(r.postData(), r.url()).toBeNull();
    expect(new URL(r.url()).origin, r.url()).toBe(origin);
  }
}

async function pickSample(page: Page, title: string) {
  await page.getByRole('button', { name: new RegExp(`^Try sample: ${title}\\.`) }).click();
}

test.describe('sample gallery, local mode (no model installed)', () => {
  test('one click walks a drawn avocado through the pipeline and still refuses to answer', async ({ page, baseURL }) => {
    const requests: Request[] = [];
    page.on('request', (r) => requests.push(r));
    await page.goto('./');
    const gallery = page.getByTestId('sample-gallery');
    await expect(gallery.getByRole('button')).toHaveCount(5);
    await expect(gallery).toContainText('Computer-drawn illustrations, not photos');

    await pickSample(page, 'Ripe');
    await expect(page.getByTestId('shopper-headline')).toHaveText('No ripeness model yet');
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
    const walk = page.getByTestId('sample-walkthrough');
    await expect(walk).toHaveAttribute('data-sample', 'ripe');
    await expect(walk).toContainText('Drawn, not a photo');
    await expect(walk.getByTestId('walkthrough-quality')).toHaveAttribute('data-tone', 'ok');
    await expect(walk.getByTestId('walkthrough-model')).toContainText('refuses to answer');
    await expect(walk.getByTestId('sample-drawn-as')).toContainText('not something RipeCheck worked out');
    await expect(page.getByTestId('field-log-bar')).toHaveCount(0);

    // Drawn in the page, never fetched; with no model, no runtime or model file is requested.
    expectSameOriginGets(requests, new URL(baseURL!).origin);
    expect(requests.filter((r) => /sample|models\/|\.onnx|\.wasm/.test(r.url())).map((r) => r.url())).toEqual([]);
  });

  test('the dim, off-centre sample fails the photo-quality check', async ({ page }) => {
    await page.goto('./');
    await pickSample(page, 'Dim & off-centre');
    const quality = page.getByTestId('walkthrough-quality');
    await expect(quality).toHaveAttribute('data-tone', 'warn');
    await expect(quality).toContainText('The photo is too dark to judge colour');
  });
});

test.describe('sample gallery, simulation mode (synthetic test model in a Web Worker)', () => {
  test('a ?sample= link runs the fixture model off the main thread, labelled simulated', async ({ page, baseURL }) => {
    const requests: Request[] = [];
    page.on('request', (r) => requests.push(r));
    await page.goto('./?mode=simulation&sample=firm');
    await expect(page.getByTestId('model-chip')).toHaveText(/ripecheck-synthetic-fixture/);
    await expect(page.getByTestId('model-chip')).toHaveAttribute('data-executor', 'worker');
    await expect(page.getByTestId('sample-walkthrough')).toHaveAttribute('data-sample', 'firm');
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'simulated-result');
    await expect(page.getByTestId('provenance-label')).toHaveText('Simulated output — not a ripeness assessment');
    await expect(page.getByTestId('walkthrough-model')).toContainText('It has never seen an avocado');
    await expect(page.getByTestId('walkthrough-preprocess')).toContainText('224 × 224 pixels, the loaded model’s input size');
    await expect(page.getByTestId('hass-disclaimer')).toHaveCount(0);

    // The worker is booted from a blob: module, so it runs under the page's CSP.
    expect(page.workers().map((w) => new URL(w.url()).protocol)).toContain('blob:');
    expectSameOriginGets(requests, new URL(baseURL!).origin);
  });

  test("the inference worker inherits the page's connect-src 'self'", async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Checked in Chromium; WebKit runs the rest of this file.');
    // If the policy did not reach the worker, this route would answer the fetch.
    let reached = false;
    await page.context().route('http://cross-origin.example/**', (route) => {
      reached = true;
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'leak' });
    });
    await page.goto('./?mode=simulation');
    await expect(page.getByTestId('model-chip')).toHaveAttribute('data-executor', 'worker');
    const worker = page.workers().find((w) => w.url().startsWith('blob:'));
    expect(worker, 'inference worker').toBeTruthy();
    const result = await worker!.evaluate(async () => {
      const violations: string[] = [];
      self.addEventListener('securitypolicyviolation', (e) => violations.push(e.effectiveDirective));
      let fetched = false;
      try {
        await fetch('http://cross-origin.example/pixels', { method: 'POST', body: 'x' });
        fetched = true;
      } catch {
        // blocked
      }
      await new Promise((r) => setTimeout(r, 100));
      return { fetched, violations };
    });
    expect(result.fetched).toBe(false);
    expect(result.violations).toContain('connect-src');
    expect(reached).toBe(false);
  });
});

test.describe('phone width 320 px', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  async function expectNoHorizontalOverflow(page: Page, where: string) {
    const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(scroll, `${where}: page wider than the viewport`).toBeLessThanOrEqual(client);
  }

  test('start, result and walkthrough fit without sideways scrolling', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByTestId('sample-gallery')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'start');
    await pickSample(page, 'Overripe');
    await expect(page.getByTestId('sample-walkthrough')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'result with walkthrough');
    // On a result the action bar stays in the flow: pinned, it covered the answer's neighbours.
    expect(await page.getByTestId('action-bar').evaluate((e) => getComputedStyle(e).position)).toBe('static');
    await page.evaluate(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ testerMode: true })));
    await page.reload();
    await pickSample(page, 'Breaking');
    await expect(page.getByTestId('analysis-outcome')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'result in tester mode');
  });
});
