import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { passDesktopGateIfShown, pickSampleFromSettings, watchCsp } from './helpers';

/**
 * Offline use and updates of the production build through its service worker
 * (web/pwa/sw.template.js), with Chromium's network emulation. Every other spec blocks
 * service workers (playwright.config.ts) so that it always talks to the server.
 *
 * When offline use starts: the app shell once the worker has installed and controls the
 * page (first visit); the runtime and a model once a controlled page has loaded them. On
 * the very first visit model loading may start before the worker takes control. The warm
 * simulation test loads it once more online before going offline.
 */
test.use({ serviceWorkers: 'allow' });

let assertNoCsp: () => void;
test.beforeEach(({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Offline emulation with service workers is checked in Chromium.');
  assertNoCsp = watchCsp(page);
});
test.afterEach(() => assertNoCsp?.());

async function waitForControl(page: Page) {
  await page.waitForFunction(async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null;
  });
}

/** This installation's cache names and the URLs in each. */
async function cacheContents(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    return out;
  });
}

const SHELL_CACHE = /^ripecheck:[^:]+:shell-[0-9a-f]{16}$/;
const RUNTIME_FILE = /\/assets\/(ort|inference\.worker)[^/]*$|\.wasm$|\/models\//;

test('after one online visit the app opens and walks a sample through with no network', async ({ page, context }) => {
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url())); // includes requests made by the service worker itself
  await page.goto('./');
  await waitForControl(page);
  const contents = await cacheContents(page);
  const shell = Object.keys(contents).filter((k) => SHELL_CACHE.test(k));
  expect(shell, 'one shell cache, named for this scope and build').toHaveLength(1);
  expect(contents[shell[0]!]).toContain(new URL('./index.html', page.url()).pathname);
  // A no-model build precaches no runtime, worker or model file, and the page asked for none.
  expect(contents[shell[0]!]!.filter((p) => RUNTIME_FILE.test(p))).toEqual([]);
  expect(requests.filter((u) => RUNTIME_FILE.test(new URL(u).pathname))).toEqual([]);

  await context.setOffline(true);
  const nav = await page.reload();
  expect(nav?.fromServiceWorker(), 'page served by the service worker').toBe(true);
  await passDesktopGateIfShown(page);
  await pickSampleFromSettings(page, 'Ripe');
  await expect(page.getByTestId('shopper-headline')).toHaveText('No ripeness model yet');
  await expect(page.getByTestId('sample-walkthrough')).toBeVisible();

  // Only the shell was warmed. Entering simulation offline cannot produce a synthetic score.
  await page.goto('./?mode=simulation&sample=firm');
  await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
});

test('a model loaded on a controlled online visit keeps working offline (simulation model, labelled simulated)', async ({ page, context }) => {
  await page.goto('./?mode=simulation');
  await waitForControl(page);
  // Now controlled: this visit's runtime and model requests go through the service worker,
  // which keeps a copy of each.
  await page.reload();
  await expect(page.getByTestId('model-chip')).toHaveAttribute('data-model', /ripecheck-synthetic-fixture/);

  await context.setOffline(true);
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  const nav = await page.reload();
  expect(nav?.fromServiceWorker(), 'page served by the service worker').toBe(true);
  await expect(page.getByTestId('model-chip')).toHaveAttribute('data-model', /ripecheck-synthetic-fixture/);
  // Still in the worker: its module, the runtime and the model all came from the cache.
  await expect(page.getByTestId('model-chip')).toHaveAttribute('data-executor', 'worker');
  await pickSampleFromSettings(page, 'Firm');
  await expect(page.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'simulated-result');
  await expect(page.getByTestId('provenance-label')).toHaveText('Simulated output — not a ripeness assessment');
  expect(failed).toEqual([]);
});

test.describe('an update behind a caching host (Cache-Control: max-age=600)', () => {
  // Two builds of the same app under /app/, switched by the test. Version 2 differs only in
  // its <title> and service worker version; every response may be HTTP-cached for 10 min.
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.onnx': 'application/octet-stream',
  };
  let server: Server;
  let origin = '';
  let live: 'v1' | 'v2' = 'v1';
  const builds = { v1: new Map<string, Buffer>(), v2: new Map<string, Buffer>() };

  test.beforeAll(async () => {
    const index = readFileSync(join(dist, 'index.html'), 'utf8');
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
    expect(index).toContain('<title>RipeCheck</title>');
    expect(sw).toMatch(/const VERSION = "[0-9a-f]{16}";/);
    builds.v1.set('index.html', Buffer.from(index)).set('sw.js', Buffer.from(sw));
    builds.v2.set('index.html', Buffer.from(index.replace('<title>RipeCheck</title>', '<title>RipeCheck v2</title>')));
    builds.v2.set('sw.js', Buffer.from(sw.replace(/const VERSION = "[0-9a-f]{16}";/, 'const VERSION = "00000000000000b2";')));
    server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      if (path === '/probe.html') {
        res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end('<!doctype html><title>probe</title>');
        return;
      }
      if (!path.startsWith('/app/')) return void res.writeHead(404).end();
      const rel = path.slice('/app/'.length) || 'index.html';
      const file = normalize(join(dist, rel));
      const body = builds[live].get(rel) ?? (file.startsWith(dist.replace(/[\\/]$/, '') + sep) && existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null);
      if (!body) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(body);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  test.afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  test('the new version installs its shell from the network and serves it once the old tabs close', async ({ page, context }) => {
    await page.goto(`${origin}/app/`);
    await expect(page).toHaveTitle('RipeCheck');
    await waitForControl(page);

    live = 'v2';
    const installed = await page.evaluate(async () => {
      const reg = (await navigator.serviceWorker.getRegistration())!;
      await reg.update();
      const next = reg.installing ?? reg.waiting;
      if (!next) return 'no update found';
      if (next.state === 'installed') return 'installed';
      return new Promise<string>((ok) => next.addEventListener('statechange', () => (next.state === 'installed' || next.state === 'redundant') && ok(next.state)));
    });
    expect(installed).toBe('installed');
    // No skipWaiting: the open tab keeps the version it started with.
    await page.reload();
    await expect(page).toHaveTitle('RipeCheck');

    // Close every tab of the old version; the waiting worker then takes over.
    const probe = await context.newPage();
    await probe.goto(`${origin}/probe.html`);
    await page.close();
    await probe.waitForFunction(async () => {
      const reg = await navigator.serviceWorker.getRegistration('/app/');
      return !!reg && !reg.waiting && !reg.installing && reg.active?.state === 'activated';
    });

    const next = await context.newPage();
    const assertNextCsp = watchCsp(next);
    const nav = await next.goto(`${origin}/app/`);
    expect(nav?.fromServiceWorker(), 'page served by the new service worker').toBe(true);
    await expect(next).toHaveTitle('RipeCheck v2');
    const shells = Object.keys(await cacheContents(next)).filter((k) => SHELL_CACHE.test(k));
    expect(shells, "the old version's shell cache is gone").toHaveLength(1);
    expect(shells[0]).toMatch(/-00000000000000b2$/);
    assertNextCsp();
  });
});
