/**
 * Writes the "Try a sample" illustrations as PNG files, plus a contact sheet, so they can be
 * inspected or uploaded through the normal file picker on another device. The app itself
 * draws them in the browser from src/samples/procedural.ts; these files are only copies.
 *   npm run samples                      → e2e/.generated/samples/ (git-ignored)
 *   npm run samples -- --out <dir>
 * Computer-generated illustrations, not photos: they exercise software, never ripeness.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderSample, SAMPLE_SIZE, SAMPLES } from '../src/samples/procedural.ts';
import { png } from './png.ts';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
const outDir = values.out ? resolve(values.out) : fileURLToPath(new URL('../e2e/.generated/samples/', import.meta.url));
mkdirSync(outDir, { recursive: true });

const { width, height } = SAMPLE_SIZE;
const thumb = { width: 240, height: 320 };
const gap = 16;
const sheet = { width: SAMPLES.length * (thumb.width + gap) + gap, height: thumb.height + 2 * gap };
const sheetPixels = new Uint8ClampedArray(sheet.width * sheet.height * 4).fill(255);

SAMPLES.forEach((spec, n) => {
  const t0 = performance.now();
  const full = renderSample(spec, width, height);
  const ms = performance.now() - t0;
  writeFileSync(resolve(outDir, `${spec.id}.png`), png(width, height, full, 4));
  const small = renderSample(spec, thumb.width, thumb.height);
  for (let y = 0; y < thumb.height; y++) {
    const dst = ((gap + y) * sheet.width + gap + n * (thumb.width + gap)) * 4;
    sheetPixels.set(small.subarray(y * thumb.width * 4, (y + 1) * thumb.width * 4), dst);
  }
  console.log(`wrote ${spec.id}.png (${width}×${height}, drawn in ${ms.toFixed(0)} ms)`);
});
writeFileSync(resolve(outDir, 'contact-sheet.png'), png(sheet.width, sheet.height, sheetPixels, 4));
console.log(`wrote contact-sheet.png → ${outDir}`);
