/**
 * Browser-in-the-loop evaluation harness.
 *
 * Serves the production build with a candidate model copied into `models/candidate/`,
 * opens the real app in Chromium (`?mode=evaluation`) and, for every manifest sample in
 * the chosen split, uploads the image through the file input, applies the manifest crop
 * (or the app's default crop), presses Analyse and records the outcome from the DOM.
 * The output is a prediction-record JSONL (docs/MODEL_CONTRACT.md) that
 * `ripecheck-ml evaluate --compare` checks against the Python predictions for parity.
 *
 *   npm run build
 *   npm run eval:browser -- --model ../ml/runs/smoke-demo/model \
 *     --manifest ../ml/data/synthetic-smoke/manifest.split.csv --split test \
 *     --out ../ml/runs/smoke-demo/predictions.browser.jsonl
 *
 * This measures what users would get from the deployed code path (decode → orientation →
 * crop → preprocess → ONNX Runtime Web). It does not involve a physical camera.
 */
import { cpSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values: args } = parseArgs({
  options: {
    model: { type: 'string' },
    manifest: { type: 'string' },
    split: { type: 'string', default: 'test' },
    out: { type: 'string' },
    dist: { type: 'string', default: 'dist' },
    limit: { type: 'string' },
    headed: { type: 'boolean', default: false },
  },
});

if (!args.model || !args.manifest || !args.out) {
  console.error('usage: npm run eval:browser -- --model <dir> --manifest <csv> --out <jsonl> [--split test] [--limit N] [--dist dist]');
  process.exit(64);
}

const dist = resolve(args.dist!);
const modelDir = resolve(args.model);
const manifestPath = resolve(args.manifest);
const datasetRoot = dirname(manifestPath);
if (!existsSync(join(dist, 'index.html'))) throw new Error(`No build at ${dist}. Run npm run build first.`);
for (const f of ['model.json']) if (!existsSync(join(modelDir, f))) throw new Error(`Missing ${f} in ${modelDir}`);

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') endField();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += ch;
  }
  if (field !== '' || row.length) endRow();
  const [header, ...body] = rows.filter((r) => r.some((c) => c !== ''));
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

function serve(root: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = resolve(join(root, path));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/` })));
}

async function main() {
  const rows = parseCsv(readFileSync(manifestPath, 'utf8')).filter((r) => !args.split || r.split === args.split);
  const samples = args.limit ? rows.slice(0, Number(args.limit)) : rows;
  if (samples.length === 0) throw new Error(`No samples with split=${args.split} in ${manifestPath}`);

  const root = mkdtempSync(join(tmpdir(), 'ripecheck-eval-'));
  cpSync(dist, root, { recursive: true });
  cpSync(modelDir, join(root, 'models', 'candidate'), { recursive: true });
  const { server, url } = await serve(root);
  const browser = await chromium.launch({ headless: !args.headed });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  const offOrigin: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) offOrigin.push(r.url());
  });

  const records: string[] = [];
  const started = Date.now();
  try {
    // Deterministic harness settings: tester presentation, manual crop step so manifest crops
    // can be applied before analysis, and no auto-capture (the harness never opens the camera).
    await page.addInitScript(() => localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ testerMode: true, autoCapture: false, autoAnalyse: false })));
    await page.goto(`${url}?mode=evaluation`);
    const chip = page.getByTestId('model-chip');
    await chip.filter({ hasNotText: 'checking' }).waitFor();
    const chipText = (await chip.textContent()) ?? '';
    if (/unavailable/.test(chipText)) {
      throw new Error(`Model did not load in evaluation mode: ${await chip.getAttribute('title')}`);
    }
    // 'worker' unless the browser could not start the inference worker (main-thread fallback).
    const executor = (await chip.getAttribute('data-executor')) ?? 'unknown';
    console.log(`${chipText} (inference: ${executor}) — evaluating ${samples.length} samples (split=${args.split})`);

    for (const [i, s] of samples.entries()) {
      await page.getByTestId('file-input').setInputFiles(resolve(datasetRoot, s.image_path!));
      await page.getByTestId('crop-frame').waitFor();
      const details = page.locator('details.exact-crop');
      if (!(await details.evaluate((d: HTMLDetailsElement) => d.open))) await details.locator('summary').click();
      if (s.crop_size) {
        await page.getByTestId('crop-size').fill(s.crop_size);
        await page.getByTestId('crop-x').fill(s.crop_x ?? '0');
        await page.getByTestId('crop-y').fill(s.crop_y ?? '0');
        const name = await page.getByTestId('crop-frame').getAttribute('aria-label');
        const want = `Crop area: ${s.crop_size} pixel square at ${s.crop_x}, ${s.crop_y}`;
        if (name !== want) throw new Error(`${s.sample_id}: crop clamped (${name}); manifest crop must lie inside the oriented image`);
      } else {
        // Without an explicit manifest crop, Python evaluates defaultCrop (centred 80% square);
        // reset any auto-framed upload crop so browser↔Python parity compares identical pixels.
        await page.getByRole('button', { name: 'Reset crop' }).click();
      }
      await page.getByRole('button', { name: /^Analyse/ }).click();
      const outcome = page.getByTestId('analysis-outcome');
      // In shopper mode the raw outcome sits inside a collapsed "details": wait for it in the DOM.
      await outcome.waitFor({ state: 'attached' });
      const status = (await outcome.getAttribute('data-status'))!;
      const probs = await outcome.getAttribute('data-probabilities');
      const model = (await outcome.getAttribute('data-model'))?.split('@');
      const ok = status !== 'unavailable' && status !== 'error';
      records.push(
        JSON.stringify({
          sample_id: s.sample_id,
          source: 'browser',
          status,
          top_class: ok ? await outcome.getAttribute('data-top-class') : null,
          probabilities: ok && probs ? JSON.parse(probs) : null,
          model_id: model?.[0] ?? null,
          model_version: model?.[1] ?? null,
          ...(ok ? {} : { reason: await outcome.getAttribute('data-reason') }),
        }),
      );
      await page.getByRole('button', { name: 'New scan' }).click();
      if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${samples.length}`);
    }
  } finally {
    await browser.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }

  writeFileSync(resolve(args.out!), `${records.join('\n')}\n`);
  console.log(`wrote ${records.length} browser prediction records to ${args.out} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (offOrigin.length) {
    console.error(`FAIL: ${offOrigin.length} off-origin requests: ${offOrigin.slice(0, 5).join(', ')}`);
    process.exit(1);
  }
}

await main();
