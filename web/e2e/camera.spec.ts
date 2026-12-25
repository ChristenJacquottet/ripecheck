import { expect, test } from '@playwright/test';
import { meanColor, watchCsp } from './helpers';

let assertNoCsp: () => void;
test.beforeEach(({ page }) => {
  assertNoCsp = watchCsp(page);
});
test.afterEach(() => assertNoCsp());

/**
 * Chromium fake capture device fed by a synthetic solid-green Y4M. Proves the real
 * getUserMedia → <video> → capture → crop → ONNX path in a browser. It is not a real
 * camera and says nothing about lenses, white balance or mobile permission UIs.
 */
test.describe('fake camera @camera', () => {
  test('start → 1-tap capture → auto-analyse (simulation) → adjust crop → retry; overlay never captured', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    const shutter = page.getByRole('button', { name: 'Capture photo' });
    await expect(shutter).toBeEnabled();
    await expect(page.getByTestId('camera-guide')).toBeVisible();
    await shutter.click();

    await expect(page.getByTestId('result-preview')).toBeVisible();
    const outcome = page.getByTestId('analysis-outcome');
    await expect(outcome).toHaveAttribute('data-status', 'simulated-result');
    await expect(outcome).toHaveAttribute('data-top-class', 'class-b');
    // The reticle overlay sits over the video. If it had been captured, the mean would drift
    // towards white; it stays the fake feed's green.
    const [r, g, b] = await meanColor(page);
    expect(g - r).toBeGreaterThan(60);
    expect(g - b).toBeGreaterThan(60);
    expect(r).toBeLessThan(110);

    // Adjust crop opens CropEditor with the native frame dimensions intact.
    await page.getByRole('button', { name: 'Adjust crop' }).click();
    await expect(page.locator('details.exact-crop')).toContainText('640 × 480 px');
    await page.getByRole('button', { name: 'Analyse again' }).click();
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-top-class', 'class-b');

    await page.getByRole('button', { name: 'New scan' }).click();
    await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeVisible();
  });

  test('repeated capture cycles and camera switches leave no live tracks', async ({ page }) => {
    await page.addInitScript(() => {
      const live = new Set<MediaStreamTrack>();
      (window as unknown as { __liveTracks: () => number }).__liveTracks = () => [...live].filter((t) => t.readyState === 'live').length;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await orig(c);
        s.getTracks().forEach((t) => live.add(t));
        return s;
      };
    });
    const liveTracks = () => page.evaluate(() => (window as unknown as { __liveTracks: () => number }).__liveTracks());

    await page.goto('./');
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: 'Scan an avocado' }).click();
      await expect(page.getByRole('button', { name: 'Capture photo' })).toBeEnabled();
      expect(await liveTracks()).toBe(1);
      await page.getByRole('button', { name: /Front camera|Rear camera/ }).click();
      await expect(page.getByRole('button', { name: 'Capture photo' })).toBeEnabled();
      expect(await liveTracks()).toBe(1);
      await page.getByRole('button', { name: 'Capture photo' }).click();
      await expect(page.getByTestId('result-preview')).toBeVisible();
      expect(await liveTracks()).toBe(0);
      await page.getByRole('button', { name: 'New scan' }).click();
    }
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await expect(page.getByRole('button', { name: 'Capture photo' })).toBeEnabled();
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(await liveTracks()).toBe(0);
  });
});

test.describe('live scan @camera', () => {
  test('simulation model scans the reticle continuously; scanner is full screen on a phone', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await expect(page.getByTestId('model-chip')).toHaveAttribute('data-model', /ripecheck-synthetic-fixture/);
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    const chip = page.getByTestId('live-chip');
    await expect(chip).toHaveAttribute('data-top-class', 'class-b');
    await expect(chip).toContainText('Simulated');
    // Screen readers hear the meaning once, not the percentage ticking every interval.
    const said = page.getByTestId('live-announcement');
    // This flat green feed trips the low-detail check, so the hint (not the stage) is what is said.
    await expect(chip).toHaveAttribute('data-quality', 'low-detail');
    await expect(said).toHaveText((await page.getByTestId('quality-hint').textContent())!);
    await expect(said).not.toContainText('%');
    const box = await page.getByRole('dialog', { name: 'Camera' }).boundingBox();
    const vp = page.viewportSize()!;
    expect(box).toMatchObject({ x: 0, y: 0, width: vp.width, height: vp.height });
    // Capture uses the reticle fallback on this uniform scene and analyses straight away.
    await page.getByRole('button', { name: 'Capture photo' }).click();
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-top-class', 'class-b');
    await page.getByRole('button', { name: 'Adjust crop' }).click();
    const name = await page.getByTestId('crop-frame').getAttribute('aria-label');
    const side = Number(name!.match(/(\d+) pixel square/)![1]);
    expect(side).toBeLessThan(480); // reticle crop, not the whole frame
  });

  test('without a model, live scan says so and capture still works', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await expect(page.getByTestId('live-chip')).toHaveAttribute('data-status', 'no-model');
    await page.getByRole('button', { name: 'Capture photo' }).click();
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
  });
});

test.describe('phone scanner layer @camera', () => {
  // A small phone (iPhone SE size).
  test.use({ viewport: { width: 320, height: 568 } });

  /** Where focus is: inside the scanner, on <body>, or (the bug) on a page control hidden behind it. */
  const focusPlace = (page: import('@playwright/test').Page) =>
    page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return 'body';
      return document.querySelector('[aria-label="Camera"]')?.contains(a) ? 'scanner' : `behind: ${a.tagName} ${a.textContent?.trim().slice(0, 30)}`;
    });

  test('full-screen scanner keeps focus, keyboard and scrolling to itself; Escape returns to the start', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoCapture: false })));
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    const scanner = page.getByRole('dialog', { name: 'Camera' });
    await expect(scanner).toBeFocused();
    await expect(page.getByRole('button', { name: 'Capture photo' })).toBeEnabled();

    // Tab cycles through the scanner's own controls and never reaches the page behind it.
    const places = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      places.add(await focusPlace(page));
    }
    expect([...places].filter((p) => p.startsWith('behind'))).toEqual([]);
    expect(places).toContain('scanner');

    // A swipe or wheel over the camera does not scroll the page underneath.
    const before = await page.evaluate(() => scrollY);
    await page.mouse.move(160, 300);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => scrollY)).toBe(before);

    await page.keyboard.press('Escape');
    await expect(scanner).toHaveCount(0);
    const start = page.getByRole('button', { name: 'Scan an avocado' });
    await expect(start).toBeFocused();
    await expect(start).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.classList.contains('scanner-open'))).toBe(false);
  });

  test('after the shutter, focus lands on the answer, not on the page body', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoCapture: false })));
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await page.getByRole('button', { name: 'Capture photo' }).click();
    const headline = page.getByTestId('shopper-headline');
    await expect(headline).toHaveText('Class B (synthetic)');
    await expect(headline).toBeFocused();
    await expect(page.getByTestId('shopper-result')).toBeInViewport({ ratio: 0.6 });
    await expect(headline).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('shopper-tag')).toContainText('Simulated');
    // The settings sheet still opens from the scanner and Escape closes it, not the scan.
    await page.getByRole('button', { name: 'New scan' }).click();
    await expect(page.getByRole('button', { name: 'Scan an avocado' })).toBeFocused();
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await page.getByRole('dialog', { name: 'Camera' }).getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('settings-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-sheet')).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Camera' })).toBeVisible();
  });
});

test.describe('phase A flow @camera', () => {
  test('a featureless frame shows a concrete hint and never auto-captures', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    const chip = page.getByTestId('live-chip');
    await expect(chip).toHaveAttribute('data-quality', 'low-detail');
    await expect(page.getByTestId('quality-hint')).toHaveText('Point the square at one avocado');
    await page.waitForTimeout(2500);
    await expect(page.getByRole('button', { name: 'Capture photo' })).toBeVisible(); // still scanning
  });

  test('two-view scan: check the other side, combined answer says so', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await page.getByRole('button', { name: 'Capture photo' }).click();
    await expect(page.getByTestId('shopper-headline')).toHaveText('Class B (synthetic)');
    await expect(page.getByTestId('shopper-tag')).toContainText('Simulated');
    await page.getByRole('button', { name: 'Check the other side' }).click();
    await expect(page.getByTestId('view-label')).toHaveText('Other side · view 2 of 2');
    await page.getByRole('button', { name: 'Capture photo' }).click();
    await expect(page.getByTestId('views-badge')).toHaveText('Based on 2 views');
    await expect(page.getByRole('button', { name: 'Check the other side' })).toHaveCount(0);
    await page.getByRole('button', { name: 'New scan' }).click();
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await expect(page.getByTestId('view-label')).toHaveCount(0);
  });
});

test.describe('auto-capture @autocapture', () => {
  test('a clear, steady scene is auto-framed, captured and analysed without touching the shutter', async ({ page }) => {
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await expect(page.getByTestId('live-chip')).toHaveAttribute('data-quality', 'ok');
    await expect(page.getByTestId('shopper-result')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', /simulated-result|uncertain/);
  });

  test('auto-capture can be switched off', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoCapture: false })));
    await page.goto('./?mode=simulation');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    await expect(page.getByTestId('live-chip')).toHaveAttribute('data-top-class', /.+/);
    // Clear scene: the announcement names the reading and its provenance, without a percentage.
    await expect(page.getByTestId('live-chip')).toHaveAttribute('data-quality', 'ok');
    await expect(page.getByTestId('live-announcement')).toHaveText(/^(Class [AB] \(synthetic\) \(simulated\)\.( Steady\.)?|Uncertain \(simulated\)\. Hold steady or move closer\.)$/);
    await page.waitForTimeout(3000);
    await expect(page.getByRole('button', { name: 'Capture photo' })).toBeVisible();
  });
});

test.describe('permission denied @denied', () => {
  test('denial shows camera unavailable and offers upload', async ({ page, browser, baseURL }) => {
    // Explicitly deny camera permission for the app origin (what a user's "Block" does).
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setPermission', { origin: new URL(baseURL!).origin, permission: { name: 'camera' }, setting: 'denied' });
    await page.goto('./');
    await page.getByRole('button', { name: 'Scan an avocado' }).click();
    const panel = page.getByTestId('camera-unavailable');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-reason', 'permission-denied');
    await expect(page.getByRole('button', { name: 'Upload a photo instead' })).toBeVisible();
  });
});
