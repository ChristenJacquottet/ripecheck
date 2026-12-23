/*
 * RipeCheck service worker: makes the installed app open and scan offline (say, in a
 * grocery store with no signal). Generated at build time from web/pwa/sw.template.js by
 * the `ripecheck-service-worker` plugin in vite.config.ts, which fills in the version
 * and the precache list.
 *
 * Same-origin GET only. It never sends anything anywhere: it only answers the page's own
 * requests from Cache Storage, or passes them to the network unchanged.
 *  - Install: precache the app shell (HTML, JS, CSS, fonts, icons, manifest), each file
 *    fetched from the network (`cache: 'reload'`), never from the browser's HTTP cache,
 *    which may still hold the previous build's index.html. Redirects and anything but a
 *    200 fail the install, and the previous version stays in charge.
 *  - Navigations: the precached shell first (instant, works offline).
 *  - Other same-origin files (ONNX Runtime, the inference worker, model files): this
 *    version's caches first; otherwise the network, keeping a copy of a complete 200
 *    response. So a model that has run once, in a page this worker controls, keeps
 *    working offline.
 *  - No skipWaiting: a new build takes over once every RipeCheck tab has closed, so a page
 *    never mixes files from two builds. A version reads only its own caches, and deletes
 *    its scope's older ones when it takes over.
 *  - Cache names carry a key derived from the registration scope, so two installations on
 *    one origin (say /ripecheck/ and /ripecheck-preview/) never touch each other's caches.
 */
const VERSION = '__RIPECHECK_SW_VERSION__';
const PRECACHE = __RIPECHECK_SW_PRECACHE__;
const scope = self.registration.scope;
const INDEX = new URL('index.html', scope).href;
// ':' cannot appear in the encoded scope. Legacy workers clean up the old 'ripecheck-'
// namespace origin-wide, so keep scoped caches outside it and leave legacy caches alone.
const PREFIX = `ripecheck:${encodeURIComponent(scope)}:`;
const SHELL = `${PREFIX}shell-${VERSION}`;
const RUNTIME = `${PREFIX}runtime-${VERSION}`;

/** A complete, same-origin, unredirected answer: the only kind worth keeping. */
function cacheable(response) {
  return response?.status === 200 && response.type === 'basic' && !response.redirected;
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

async function precache() {
  const cache = await caches.open(SHELL);
  try {
    await Promise.all(
      PRECACHE.map(async (path) => {
        const url = new URL(path, scope).href;
        if (!url.startsWith(scope)) throw new Error(`precache outside registration scope: ${path}`);
        const response = await fetch(new Request(url, { cache: 'reload', mode: 'same-origin', redirect: 'error' }));
        if (!cacheable(response)) throw new Error(`precache ${path}: HTTP ${response.status}`);
        await cache.put(url, response);
      }),
    );
  } catch (err) {
    await caches.delete(SHELL); // no half-filled shell; the next update check starts over
    throw err;
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== SHELL && key !== RUNTIME) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(shell(request));
    return;
  }
  event.respondWith(cacheFirst(event, request));
});

async function shell(request) {
  const cached = await caches.match(INDEX, { cacheName: SHELL });
  return cacheable(cached) ? cached : fetch(request);
}

async function cacheFirst(event, request) {
  for (const cacheName of [SHELL, RUNTIME]) {
    const cached = await caches.match(request, { cacheName, ignoreVary: true });
    if (cacheable(cached)) return cached;
  }
  const response = await fetch(request);
  if (cacheable(response) && !request.headers.has('range')) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(RUNTIME)
        .then((cache) => cache.put(request, copy))
        .catch(() => undefined), // e.g. storage full: the response is still served
    );
  }
  return response;
}
