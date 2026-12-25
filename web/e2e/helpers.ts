import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Opens the app and clicks past the desktop phone-handoff gate when on a desktop viewport. */
export async function openScanner(page: Page, url = './') {
  await page.goto(url);
  await passDesktopGateIfShown(page);
}

/** If the desktop phone-handoff screen is currently shown, clicks the 1-click desktop bypass. */
export async function passDesktopGateIfShown(page: Page) {
  const continueBtn = page.getByTestId('desktop-continue');
  if (await continueBtn.isVisible()) {
    await continueBtn.click();
  }
}

export async function uploadFile(page: Page, name: string) {
  await page.getByTestId('file-input').setInputFiles(fixture(name));
}

/** Opens CropEditor (via "Adjust crop" if currently on the result sheet) and sets exact pixel coordinates. */
export async function setCrop(page: Page, crop: { x: number; y: number; size: number }) {
  if (!(await page.getByTestId('crop-frame').isVisible())) {
    await page.getByRole('button', { name: 'Adjust crop' }).click();
    await expect(page.getByTestId('crop-frame')).toBeVisible();
  }
  const details = page.locator('details.exact-crop');
  if (!(await details.evaluate((d: HTMLDetailsElement) => d.open))) await details.locator('summary').click();
  // size first so the x/y clamps use the final size
  await page.getByTestId('crop-size').fill(String(crop.size));
  await page.getByTestId('crop-x').fill(String(crop.x));
  await page.getByTestId('crop-y').fill(String(crop.y));
}

/** Opens the result's "Show details" disclosure (model scores, colour readout) if closed. */
export async function openResultDetails(page: Page) {
  const details = page.getByTestId('result-details');
  if (!(await details.evaluate((d: HTMLDetailsElement) => d.open))) await details.locator(':scope > summary').click();
}

export async function meanColor(page: Page): Promise<[number, number, number]> {
  await openResultDetails(page);
  const details = page.getByTestId('color-experiment');
  if (!(await details.evaluate((d: HTMLDetailsElement) => d.open))) await details.locator('summary').click();
  const text = await page.getByTestId('color-mean').textContent();
  const m = text?.match(/rgb\((\d+), (\d+), (\d+)\)/);
  expect(m, `mean colour text: ${text}`).toBeTruthy();
  return [Number(m![1]), Number(m![2]), Number(m![3])];
}

/** Triggers analysis from CropEditor if open, or returns the already-rendered auto-analysis outcome. */
export async function analyse(page: Page) {
  if (await page.getByTestId('crop-frame').isVisible()) {
    await page.getByRole('button', { name: /^Analyse/ }).click();
  }
  return page.getByTestId('analysis-outcome');
}

/** Opens Settings and runs a built-in procedural sample by its title. */
export async function pickSampleFromSettings(page: Page, title: string) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('sample-gallery')).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^Try sample: ${title}\\.`) }).click();
}

/** Fails the test if the page logs a Content-Security-Policy violation (fonts, styles, wasm…). */
export function watchCsp(page: Page): () => void {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content.Security.Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  return () => expect(violations, 'CSP violations').toEqual([]);
}
