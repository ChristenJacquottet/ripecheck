/**
 * The service worker's build-time inputs: what is precached on install, and that the
 * template's slots are filled (pwa/precache.ts, pwa/sw.template.js).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isRuntimeFile, precached, renderServiceWorker } from '../pwa/precache';

const template = readFileSync(new URL('../pwa/sw.template.js', import.meta.url), 'utf8');

describe('precache rule', () => {
  it('always precaches the app shell', () => {
    for (const f of ['index.html', 'manifest.webmanifest', 'favicon.svg', 'icons/icon-192.png', 'assets/index-abc.js', 'assets/index-abc.css', 'assets/font.woff2']) {
      expect(precached(f, false), f).toBe(true);
      expect(precached(f, true), f).toBe(true);
    }
  });

  it('never precaches the worker itself or sourcemaps', () => {
    expect(precached('sw.js', true)).toBe(false);
    expect(precached('assets/index-abc.js.map', true)).toBe(false);
  });

  // The chunk names of a real build (`npm run build`), hashes shortened.
  const RUNTIME = ['assets/ort-wasm-simd-threaded-abc.wasm', 'assets/ort-wasm-simd-threaded-abc.js', 'assets/ort.wasm.bundle.min-abc.js', 'assets/ortRuntime-abc.js', 'assets/inference.worker-abc.js'];

  it('recognises the ONNX Runtime chunks, the WASM and the inference worker as runtime files', () => {
    for (const f of RUNTIME) expect(isRuntimeFile(f), f).toBe(true);
    for (const f of ['assets/index-abc.js', 'assets/organic.svg', 'assets/ortho.svg', 'index.html', 'models/fixture/model.onnx']) expect(isRuntimeFile(f), f).toBe(false);
  });

  it('leaves the runtime, the worker and every model to first use when no model is released', () => {
    for (const f of RUNTIME) expect(precached(f, false), f).toBe(false);
    expect(precached('models/fixture/model.onnx', false)).toBe(false);
    expect(precached('models/active/model.onnx', false)).toBe(false);
  });

  it('precaches the runtime and the released model, never the fixture or a candidate', () => {
    for (const f of RUNTIME) expect(precached(f, true), f).toBe(true);
    expect(precached('models/active/model.onnx', true)).toBe(true);
    expect(precached('models/active/model.json', true)).toBe(true);
    expect(precached('models/fixture/model.onnx', true)).toBe(false);
    expect(precached('models/candidate/model.onnx', true)).toBe(false);
  });
});

describe('service worker template', () => {
  it('fills the version and precache list', () => {
    const sw = renderServiceWorker(template, 'v123', ['index.html', 'assets/a.js']);
    expect(sw).toContain(`const VERSION = "v123";`);
    expect(sw).toContain('const PRECACHE = [\n  "index.html",\n  "assets/a.js"\n];');
    expect(sw).not.toContain('__RIPECHECK_SW_');
  });

  it('refuses a template without its slots', () => {
    expect(() => renderServiceWorker('self.addEventListener("fetch", () => {});', 'v', [])).toThrow(/exactly once/);
  });

  it('only handles same-origin GETs and never posts anything', () => {
    expect(template).toContain("request.method !== 'GET' || !request.url.startsWith(scope)");
    expect(template).not.toMatch(/\bpostMessage\b|method:\s*'POST'|sendBeacon|importScripts\(/);
  });
});
