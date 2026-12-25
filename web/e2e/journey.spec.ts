import { expect, test, type Request } from '@playwright/test';
import { analyse, meanColor, openScanner, setCrop, uploadFile, watchCsp } from './helpers';

let assertNoCsp: () => void;
test.beforeEach(({ page }) => {
  assertNoCsp = watchCsp(page);
});
test.afterEach(() => assertNoCsp());

test.describe('desktop phone-handoff gate', () => {
  test('desktop fine-pointer shows QR handoff by default with 1-click escape; mobile bypasses directly', async ({ page }, testInfo) => {
    await page.goto('./');
    if (testInfo.project.name === 'desktop') {
      await expect(page.getByTestId('desktop-handoff')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'RipeCheck is built for your phone camera.' })).toBeVisible();
      await expect(page.getByTestId('handoff-qr')).toBeVisible();
      await expect(page.getByTestId('handoff-qr').locator('path')).toHaveAttribute('d', /^M/);
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      expect(noOverflow).toBe(true);

      await page.getByTestId('desktop-continue').click();
      await expect(page.getByTestId('desktop-handoff')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();

      // Reload keeps session bypass active in the same tab.
      await page.reload();
      await expect(page.getByTestId('desktop-handoff')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();
    } else {
      await expect(page.getByTestId('desktop-handoff')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();
    }
  });

  test('?desktop=1 bypasses the desktop gate immediately and fits at 1440px without overflow', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop-specific gate bypass check.');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./?desktop=1');
    await expect(page.getByTestId('desktop-handoff')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();
    const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(scroll).toBeLessThanOrEqual(client);
  });
});

test.describe('local mode (default): no model installed', () => {
  test('first run says no model is available, and primary actions are full-size touch targets', async ({ page }) => {
    await openScanner(page);
    await expect(page.getByTestId('model-notice')).toContainText('No validated ripeness model is available yet');
    await expect(page.getByTestId('sample-gallery')).toHaveCount(0);
    const minTarget = async (name: string) => {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.height, name + ' height').toBeGreaterThanOrEqual(44);
    };
    await minTarget('Scan an avocado');
    await minTarget('Upload photo');
    await minTarget('Settings');
    await uploadFile(page, 'corrupt.jpg');
    await expect(page.getByRole('alert')).toContainText('Couldn’t read that photo');
    await minTarget('Choose another photo');
    await minTarget('Start over');
  });

  test('upload → seamless auto-frame & analyse → explicit unavailable → new scan, with no uploads or model requests', async ({ page, baseURL }) => {
    const requests: Request[] = [];
    page.on('request', (r) => requests.push(r));
    await openScanner(page);
    await expect(page.getByTestId('model-chip')).toHaveText('No model');

    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('result-preview')).toBeVisible();
    await expect(page.getByTestId('crop-frame')).toHaveCount(0);
    const outcome = page.getByTestId('analysis-outcome');
    await expect(outcome).toHaveAttribute('data-status', 'unavailable');
    await expect(outcome).toContainText('Model unavailable');
    await expect(page.locator('body')).not.toContainText(/\b(unripe|not ripe|accuracy)\b/i);
    await expect(page.locator('body')).not.toContainText(/\bripe\b/i);

    await page.getByRole('button', { name: 'New scan' }).click();
    await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();

    // Privacy: every request is a same-origin GET for static app assets. No request body,
    // no cross-origin request, and — with no installed model — no model or runtime fetch.
    const origin = new URL(baseURL!).origin;
    for (const r of requests) {
      expect(r.method(), r.url()).toBe('GET');
      expect(r.postData(), r.url()).toBeNull();
      expect(new URL(r.url()).origin, r.url()).toBe(origin);
    }
    expect(requests.filter((r) => /models\/|\.onnx|\.wasm/.test(r.url())).map((r) => r.url())).toEqual([]);
    test.info().annotations.push({ type: 'requests', description: requests.map((r) => `${r.method()} ${new URL(r.url()).pathname}`).join(', ') });
  });

  test('EXIF orientation is applied and Adjust crop maps to source pixels', async ({ page }) => {
    await openScanner(page);
    await uploadFile(page, 'orientation-6.jpg');
    await expect(page.getByTestId('result-preview')).toBeVisible();
    await page.getByRole('button', { name: 'Adjust crop' }).click();
    await expect(page.locator('details.exact-crop')).toContainText('Image 80 × 120 px');
    await setCrop(page, { x: 0, y: 0, size: 56 });
    await analyse(page);
    const [r1, , b1] = await meanColor(page);
    expect(r1).toBeGreaterThan(200);
    expect(b1).toBeLessThan(50);

    await setCrop(page, { x: 0, y: 64, size: 56 });
    await analyse(page);
    const [r2, , b2] = await meanColor(page);
    expect(b2).toBeGreaterThan(200);
    expect(r2).toBeLessThan(50);
  });

  test('rejects corrupt and empty files, then recovers without a reload', async ({ page }) => {
    await openScanner(page);
    const navigations: string[] = [];
    page.on('framenavigated', (f) => f === page.mainFrame() && navigations.push(f.url()));

    await uploadFile(page, 'corrupt.jpg');
    await expect(page.getByRole('alert')).toContainText('could not be decoded');
    await page.getByRole('button', { name: 'Start over' }).click();

    await uploadFile(page, 'empty.png');
    await expect(page.getByRole('alert')).toContainText('empty (0 bytes)');
    await page.getByRole('button', { name: 'Start over' }).click();

    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('result-preview')).toBeVisible();
    expect(navigations).toEqual([]);
  });

  test('crop is keyboard operable via Adjust crop', async ({ page }) => {
    await openScanner(page);
    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('result-preview')).toBeVisible();
    await page.getByRole('button', { name: 'Adjust crop' }).click();
    const frame = page.getByTestId('crop-frame');
    await expect(frame).toHaveAccessibleName('Crop area: 240 pixel square at 30, 30');
    await frame.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(frame).toHaveAccessibleName('Crop area: 240 pixel square at 24, 30');
    await page.keyboard.press('Shift+ArrowUp');
    await expect(frame).toHaveAccessibleName('Crop area: 252 pixel square at 18, 24');
  });

  test('production build enforces a same-origin Content-Security-Policy', async ({ page }) => {
    await page.goto('./');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("default-src 'self'");
  });
});

test.describe('simulation mode: synthetic fixture model through real ONNX Runtime Web', () => {
  test('green image → class-b, red image → class-a, always labelled simulated', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await expect(page.getByTestId('desktop-handoff')).toHaveCount(0);
    await expect(page.getByTestId('mode-banner')).toContainText('Simulation mode');
    await expect(page.getByTestId('model-chip')).toHaveText('Simulated');
    await expect(page.getByTestId('model-chip')).toHaveAttribute('data-model', /ripecheck-synthetic-fixture/);

    await uploadFile(page, 'green-300.png');
    let outcome = page.getByTestId('analysis-outcome');
    await expect(outcome).toHaveAttribute('data-status', 'simulated-result');
    await expect(outcome).toHaveAttribute('data-top-class', 'class-b');
    await expect(page.getByTestId('provenance-label')).toHaveText('Simulated output — not a ripeness assessment');

    await page.getByRole('button', { name: 'New scan' }).click();
    await uploadFile(page, 'red-400x200.png');
    outcome = page.getByTestId('analysis-outcome');
    await expect(outcome).toHaveAttribute('data-top-class', 'class-a');
    await expect(page.getByTestId('provenance-label')).toHaveText('Simulated output — not a ripeness assessment');
  });
});

test.describe('shopper result', () => {
  test('plain answer first, model details collapsed unless tester mode is on', async ({ page }) => {
    await openScanner(page);
    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('shopper-headline')).toHaveText('No ripeness model yet');
    await expect(page.getByTestId('result-details')).not.toHaveAttribute('open', '');
    await expect(page.getByTestId('analysis-outcome')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Check the other side' })).toHaveCount(0); // nothing to combine without a model

    await page.evaluate(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ testerMode: true })));
    await page.reload();
    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('analysis-outcome')).toBeVisible();
    await expect(page.getByTestId('quality-metrics')).toContainText('photo quality');
  });
});

test.describe('settings', () => {
  test('settings sheet opens, toggles persist across reloads, closes with Escape', async ({ page }) => {
    await openScanner(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const sheet = page.getByTestId('settings-sheet');
    await expect(sheet).toBeVisible();
    const debug = sheet.getByRole('switch', { name: /Debug overlay/ });
    await expect(debug).toHaveAttribute('aria-checked', 'false');
    await debug.click();
    await expect(debug).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.reload();
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('settings-sheet').getByRole('switch', { name: /Debug overlay/ })).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('evaluation mode without a candidate model', () => {
  test('reports model unavailable', async ({ page }) => {
    await page.goto('./?mode=evaluation');
    await expect(page.getByTestId('model-chip')).toHaveText('No model');
    await uploadFile(page, 'green-300.png');
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
  });
});
