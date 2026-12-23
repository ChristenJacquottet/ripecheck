/**
 * Build-time helpers for the service worker (pwa/sw.template.js), used by the
 * `ripecheck-service-worker` plugin in vite.config.ts.
 */

/**
 * Files that only a model run loads: the ONNX Runtime chunks and WASM, and the inference
 * worker. Vite names them after their entry modules (`ort*`, `inference.worker-*`).
 */
export function isRuntimeFile(path: string): boolean {
  return path.endsWith('.wasm') || /^assets\/(ort|inference\.worker)[^/]*\.js$/.test(path);
}

/**
 * Whether a built file belongs in the service worker's install-time precache: the app
 * shell always; the runtime (about 15 MB) and model files only when a released model is
 * bundled. So the default no-model build, with the worker installed, still makes no runtime
 * request; a simulation or evaluation run caches what it loads on first use instead.
 */
export function precached(path: string, withModel: boolean): boolean {
  if (path === 'sw.js' || path.endsWith('.map')) return false;
  if (path.startsWith('models/')) return withModel && path.startsWith('models/active/');
  if (isRuntimeFile(path)) return withModel;
  return true;
}

const VERSION_SLOT = "'__RIPECHECK_SW_VERSION__'";
const PRECACHE_SLOT = '__RIPECHECK_SW_PRECACHE__';

/** Fills the template's version and precache list; fails the build if a slot is missing. */
export function renderServiceWorker(template: string, version: string, precache: readonly string[]): string {
  for (const slot of [VERSION_SLOT, PRECACHE_SLOT]) {
    if (template.split(slot).length !== 2) throw new Error(`sw.template.js must contain ${slot} exactly once`);
  }
  return template.replace(VERSION_SLOT, JSON.stringify(version)).replace(PRECACHE_SLOT, JSON.stringify(precache, null, 2));
}
