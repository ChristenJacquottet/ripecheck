import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Page } from '@playwright/test';
import { fixture } from './helpers';

/**
 * Renders the real app states for README/VERIFICATION (`npm run e2e:screenshots`).
 * Camera frames come from Chromium's fake device playing a procedurally drawn
 * illustration (e2e/.generated/illustration.y4m) — not a photo, not a real camera.
 * Set SCREENSHOT_MODEL_MODE=evaluation to shoot the scanner with a locally copied
 * candidate model (never committed); default is the synthetic simulation fixture.
 */
const outDir = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `${outDir}${name}.png`, fullPage, animations: 'disabled' });
const illustration = fileURLToPath(new URL('./.generated/illustration.png', import.meta.url));
const scanMode = process.env.SCREENSHOT_MODEL_MODE === 'evaluation' ? 'evaluation' : 'simulation';

test.describe('screenshots @screenshots', () => {
  test.beforeAll(() => mkdirSync(outDir, { recursive: true }));

  test('phone: start, scanner, result, settings', async ({ page }) => {
    // Freeze the scanner for the shot: auto-capture would otherwise fire on this clear scene.
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoCapture: false })));
    await page.goto('./');
    await expect(page.getByTestId('model-chip')).toHaveText('Model: unavailable');
    await shot(page, '01-start');

    await page.goto(`./?mode=${scanMode}`);
    await expect(page.getByTestId('model-chip')).not.toHaveText(/checking|unavailable/);
    await page.getByRole('button', { name: 'Start scanning' }).click();
    await expect(page.getByTestId('live-chip')).toHaveAttribute('data-top-class', /.+/);
    await page.waitForTimeout(1200);
    await shot(page, '02-scanner', false);

    await page.getByRole('button', { name: 'Capture photo' }).click();
    await expect(page.getByTestId('shopper-result')).toBeVisible();
    await page.waitForTimeout(600);
    await shot(page, '03-scan-result');

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('settings-sheet')).toBeVisible();
    await page.waitForTimeout(300);
    await shot(page, '04-settings', false);
  });

  test('phone: no model — honest unavailable result', async ({ page }) => {
    await page.goto('./');
    await page.getByTestId('file-input').setInputFiles(illustration);
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
    await shot(page, '05-model-unavailable');
  });

  test('phone: field test mode', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ fieldMode: true, debug: true, testerMode: true })));
    await page.goto(`./?mode=${scanMode}`);
    await page.getByTestId('file-input').setInputFiles(illustration);
    await expect(page.getByTestId('analysis-outcome')).toBeVisible();
    await page.getByLabel(/Fruit ID/).fill('A07');
    await page.getByTestId('field-log-bar').scrollIntoViewIfNeeded();
    await shot(page, '06-field-test');
  });

  test('phone: sample gallery walkthrough (drawn sample, no model, and simulation)', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: /^Try sample: Ripe\./ }).click();
    await expect(page.getByTestId('sample-walkthrough')).toBeVisible();
    await page.waitForTimeout(300);
    await shot(page, '12-sample-walkthrough');

    await page.goto('./?mode=simulation&sample=dim-off-centre');
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', /.+/);
    await expect(page.getByTestId('walkthrough-quality')).toHaveAttribute('data-tone', 'warn');
    await page.waitForTimeout(300);
    await shot(page, '13-sample-quality-failure');
  });

  test('phone: error and camera-unavailable states', async ({ page }) => {
    await page.goto('./');
    await page.getByTestId('file-input').setInputFiles(fixture('corrupt.jpg'));
    await expect(page.getByRole('alert')).toBeVisible();
    await shot(page, '07-upload-error');

    // UI state only: the real denial path is covered by the camera-denied project.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    });
    await page.goto('./');
    await page.getByRole('button', { name: 'Start scanning' }).click();
    await expect(page.getByTestId('camera-unavailable')).toBeVisible();
    await shot(page, '08-camera-denied');
  });

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false, userAgent: devices['Desktop Chrome'].userAgent });

    test('desktop start, scanner and result', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoCapture: false, testerMode: true })));
      await page.goto('./');
      await expect(page.getByTestId('model-chip')).toHaveText('Model: unavailable');
      await shot(page, '09-desktop-start');
      await page.goto(`./?mode=${scanMode}`);
      await page.getByRole('button', { name: 'Start scanning' }).click();
      await expect(page.getByTestId('live-chip')).toHaveAttribute('data-top-class', /.+/);
      await page.waitForTimeout(1200);
      await shot(page, '10-desktop-scanner');
      await page.getByRole('button', { name: 'Capture photo' }).click();
      await expect(page.getByTestId('shopper-result')).toBeVisible();
      await shot(page, '11-desktop-result');
    });
  });
});
