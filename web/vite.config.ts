import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { isRuntimeFile, precached, renderServiceWorker } from './pwa/precache.ts';

const publicDir = fileURLToPath(new URL('./public', import.meta.url));

/**
 * Whether a production ("active") model is bundled. Decided at build time so the
 * default build performs zero model requests when no model is installed.
 */
const hasActiveModel = existsSync(`${publicDir}/models/active/model.json`);

/**
 * `npm run phone` serves the production build over HTTPS on the LAN (self-signed cert) so
 * a phone on the same Wi-Fi can use the camera. Browsers only allow getUserMedia on https
 * (or localhost). Accept the certificate warning once on the phone.
 */
const phoneHttps = process.env.RIPECHECK_HTTPS === '1';

/**
 * Production-only Content-Security-Policy. `connect-src 'self'` makes the
 * "pixels stay on device" promise enforceable by the browser, not just by code review.
 * ('wasm-unsafe-eval' is required to instantiate the ONNX Runtime WebAssembly module.)
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'ripecheck-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    },
  };
}

/** All files below `dir`, as POSIX paths relative to it, sorted. */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join('/'))
    .sort();
}

/**
 * Writes dist/sw.js from pwa/sw.template.js once the build is on disk. The version is a
 * hash of every built file, so any change to the app or a model ships a new worker.
 */
function serviceWorkerPlugin(): Plugin {
  let outDir = '';
  return {
    name: 'ripecheck-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = listFiles(outDir).filter((f) => f !== 'sw.js');
      // The precache rule finds the runtime by chunk name: fail loudly if the names drift.
      for (const expected of [/^assets\/inference\.worker-[^/]+\.js$/, /^assets\/ort[^/]*\.js$/, /\.wasm$/]) {
        if (!files.some((f) => expected.test(f) && isRuntimeFile(f))) throw new Error(`service worker: no runtime file matches ${expected}; update pwa/precache.ts`);
      }
      const template = readFileSync(fileURLToPath(new URL('./pwa/sw.template.js', import.meta.url)), 'utf8');
      const precache = files.filter((f) => precached(f, hasActiveModel));
      // A worker-only update must install into a fresh cache while the old build is serving tabs.
      const hash = createHash('sha256').update(renderServiceWorker(template, '', precache));
      for (const f of files) hash.update(f).update('\0').update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 16);
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(template, version, precache));
    },
  };
}

export default defineConfig({
  // Relative base so the static build works from any sub-path (e.g. GitHub Pages /ripecheck/).
  base: './',
  plugins: [react(), tailwindcss(), cspPlugin(), serviceWorkerPlugin(), ...(phoneHttps ? [basicSsl()] : [])],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __RIPECHECK_HAS_ACTIVE_MODEL__: JSON.stringify(hasActiveModel),
  },
  build: {
    target: 'es2022',
    // No production sourcemaps: they would add ~2 MB to the deployed site and precache.
    // Set RIPECHECK_SOURCEMAP=1 for a local debugging build.
    sourcemap: process.env.RIPECHECK_SOURCEMAP === '1',
  },
  // The inference worker is an ES module (ONNX Runtime Web is ESM and code-split).
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.ts'],
    setupFiles: ['./src/test-setup.ts'],
    restoreMocks: true,
  },
});
