/**
 * Runs the generated service worker (pwa/sw.template.js filled by renderServiceWorker) in
 * a Node VM against fake `caches`, `fetch` and `self`, to pin its cache rules without a
 * browser. The real browser behaviour is covered by e2e/offline.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderServiceWorker } from '../pwa/precache';

const template = readFileSync(new URL('../pwa/sw.template.js', import.meta.url), 'utf8');

interface FakeResponse {
  status: number;
  type: string;
  redirected: boolean;
  body: string;
  clone(): FakeResponse;
}
const response = (body: string, init: Partial<Omit<FakeResponse, 'clone' | 'body'>> = {}): FakeResponse => {
  const r: FakeResponse = { status: 200, type: 'basic', redirected: false, ...init, body, clone: () => ({ ...r }) };
  return r;
};

type Handler = (event: Record<string, unknown>) => void;
const urlOf = (r: string | Request | { url: string }) => (typeof r === 'string' ? r : r.url);

/** Boots one service worker version in a fresh VM; `storage` (caches) can be shared. */
function boot(opts: { scope?: string; version?: string; precache?: string[]; storage?: Map<string, Map<string, FakeResponse>>; network?: (req: Request) => FakeResponse }) {
  const scope = opts.scope ?? 'https://app.test/ripecheck/';
  const storage = opts.storage ?? new Map<string, Map<string, FakeResponse>>();
  const fetched: Request[] = [];
  const handlers = new Map<string, Handler>();
  const caches = {
    open: async (name: string) => {
      if (!storage.has(name)) storage.set(name, new Map());
      const c = storage.get(name)!;
      return { put: async (req: string | Request, res: FakeResponse) => void c.set(urlOf(req), res), keys: async () => [...c.keys()] };
    },
    keys: async () => [...storage.keys()],
    delete: async (name: string) => storage.delete(name),
    match: async (req: string | Request, o: { cacheName?: string } = {}) => {
      if (!o.cacheName) throw new Error('unscoped caches.match');
      return storage.get(o.cacheName)?.get(urlOf(req));
    },
  };
  const network = opts.network ?? ((req: Request) => response(`net:${new URL(req.url).pathname}`));
  const fetch = async (req: Request | string) => {
    const r = typeof req === 'string' ? new Request(req) : req;
    fetched.push(r);
    return network(r);
  };
  const self = {
    registration: { scope },
    clients: { claim: async () => undefined },
    addEventListener: (type: string, fn: Handler) => void handlers.set(type, fn),
  };
  const code = renderServiceWorker(template, opts.version ?? 'aaaaaaaaaaaaaaaa', opts.precache ?? ['index.html', 'assets/app.js']);
  runInNewContext(code, { self, caches, fetch, Request, URL, Math, Promise, Error });

  const extendable = () => {
    const waits: Promise<unknown>[] = [];
    return { waits, event: { waitUntil: (p: Promise<unknown>) => void waits.push(p) } };
  };
  return {
    storage,
    fetched,
    async install() {
      const { waits, event } = extendable();
      handlers.get('install')!(event);
      await Promise.all(waits);
    },
    async activate() {
      const { waits, event } = extendable();
      handlers.get('activate')!(event);
      await Promise.all(waits);
    },
    /** Returns the response, or null when the worker leaves the request to the browser. */
    async fetch(url: string, init: { mode?: string; method?: string; headers?: Record<string, string> } = {}) {
      const { waits, event } = extendable();
      let answer = null as Promise<FakeResponse> | null;
      const request = { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors', headers: new Headers(init.headers) };
      handlers.get('fetch')!({ ...event, request, respondWith: (p: Promise<FakeResponse>) => void (answer = p) });
      const res = answer ? await answer : null;
      await Promise.all(waits);
      return res;
    },
  };
}

const shellName = (storage: Map<string, unknown>) => [...storage.keys()].find((k) => k.includes(':shell-'))!;

describe('service worker install', () => {
  it('precaches every shell file from the network, bypassing the HTTP cache and refusing redirects', async () => {
    const sw = boot({});
    await sw.install();
    expect(sw.fetched.map((r) => [r.url, r.cache, r.mode, r.redirect])).toEqual([
      ['https://app.test/ripecheck/index.html', 'reload', 'same-origin', 'error'],
      ['https://app.test/ripecheck/assets/app.js', 'reload', 'same-origin', 'error'],
    ]);
    expect(shellName(sw.storage)).toBe(`ripecheck:${encodeURIComponent('https://app.test/ripecheck/')}:shell-aaaaaaaaaaaaaaaa`);
  });

  it('rejects out-of-scope precache entries before sending a request', async () => {
    const sw = boot({ precache: ['https://elsewhere.test/asset.js'] });
    await expect(sw.install()).rejects.toThrow(/outside registration scope/);
    expect(sw.fetched).toHaveLength(0);
  });

  it.each([
    ['a redirect', response('x', { redirected: true })],
    ['a 404', response('x', { status: 404 })],
    ['a partial 206', response('x', { status: 206 })],
    ['an opaque response', response('x', { type: 'opaque' })],
  ])('fails the install on %s and leaves no half-filled cache', async (_, bad) => {
    const sw = boot({ network: (req) => (req.url.endsWith('app.js') ? bad : response('ok')) });
    await expect(sw.install()).rejects.toThrow(/precache/);
    expect([...sw.storage.keys()]).toEqual([]);
  });
});

describe('service worker caches', () => {
  it('keys cache names by scope, so two installations on one origin keep separate caches', async () => {
    const storage = new Map<string, Map<string, FakeResponse>>();
    await boot({ storage, scope: 'https://app.test/ripecheck/' }).install();
    await boot({ storage, scope: 'https://app.test/ripecheck-preview/' }).install();
    const shells = [...storage.keys()].filter((k) => k.includes(':shell-'));
    expect(shells).toHaveLength(2);
    expect(shells[0]).not.toBe(shells[1]);
    // Deterministic: the same scope always gets the same name.
    const again = boot({ scope: 'https://app.test/ripecheck/' });
    await again.install();
    expect(shellName(again.storage)).toBe(shells[0]);
  });

  it('on activation deletes only its own scope’s older caches and preserves legacy installs', async () => {
    const storage = new Map<string, Map<string, FakeResponse>>();
    const sibling = boot({ storage, scope: 'https://app.test/ripecheck-preview/', version: '1111111111111111' });
    await sibling.install();
    const v1 = boot({ storage, version: '1111111111111111' });
    await v1.install();
    await v1.activate();
    storage.set('ripecheck-shell-0123456789abcdef', new Map());
    storage.set('ripecheck-runtime-0123456789abcdef', new Map());
    storage.set('another-app', new Map());
    const v2 = boot({ storage, version: '2222222222222222' });
    await v2.install();
    await v2.activate();
    const names = [...storage.keys()];
    expect(names.filter((k) => k.endsWith(':shell-1111111111111111'))).toHaveLength(1); // the sibling's, kept
    expect(names.filter((k) => k.endsWith(':shell-2222222222222222'))).toHaveLength(1);
    expect(names).toEqual(expect.arrayContaining(['another-app', 'ripecheck-shell-0123456789abcdef', 'ripecheck-runtime-0123456789abcdef']));
  });

  it('a waiting version never answers from another version’s caches', async () => {
    const storage = new Map<string, Map<string, FakeResponse>>();
    const v1 = boot({ storage, version: '1111111111111111' });
    await v1.install();
    expect((await v1.fetch('https://app.test/ripecheck/assets/ort.wasm'))!.body).toBe('net:/ripecheck/assets/ort.wasm');
    const v2 = boot({ storage, version: '2222222222222222', network: () => response('v2 network') });
    await v2.install();
    // v1's runtime copy exists, but v2 (installed, not yet active) must not read it.
    expect((await v2.fetch('https://app.test/ripecheck/assets/ort.wasm'))!.body).toBe('v2 network');
    expect((await v1.fetch('https://app.test/ripecheck/assets/ort.wasm'))!.body).toBe('net:/ripecheck/assets/ort.wasm');
  });

  it('keeps a copy of complete 200 responses only', async () => {
    const statuses: Record<string, number> = { '/ripecheck/a.bin': 200, '/ripecheck/b.bin': 206, '/ripecheck/c.bin': 404 };
    const sw = boot({ network: (req) => response('x', { status: statuses[new URL(req.url).pathname] ?? 200 }) });
    await sw.install();
    for (const f of ['a', 'b', 'c']) await sw.fetch(`https://app.test/ripecheck/${f}.bin`);
    await sw.fetch('https://app.test/ripecheck/d.bin', { headers: { range: 'bytes=0-9' } });
    const runtime = [...sw.storage.entries()].find(([k]) => k.includes(':runtime-'))![1];
    expect([...runtime.keys()]).toEqual(['https://app.test/ripecheck/a.bin']);
  });

  it('skips partial cached responses in both caches', async () => {
    const url = 'https://app.test/ripecheck/assets/ort.wasm';
    const sw = boot({});
    await sw.install();
    await sw.fetch(url);
    const partial = response('partial', { status: 206 });
    sw.storage.get(shellName(sw.storage))!.set(url, partial);
    const count = sw.fetched.length;
    expect((await sw.fetch(url))?.status).toBe(200); // the complete runtime copy
    expect(sw.fetched).toHaveLength(count);
    for (const cache of sw.storage.values()) cache.set(url, partial);
    expect((await sw.fetch(url))?.status).toBe(200); // refetched
    expect(sw.fetched).toHaveLength(count + 1);
  });

  it('answers navigations with the precached shell and ignores other origins and methods', async () => {
    const sw = boot({ network: (req) => response(`net:${new URL(req.url).pathname}`) });
    await sw.install();
    expect((await sw.fetch('https://app.test/ripecheck/?mode=simulation', { mode: 'navigate' }))!.body).toBe('net:/ripecheck/index.html');
    expect(await sw.fetch('https://elsewhere.test/x.js')).toBeNull();
    expect(await sw.fetch('https://app.test/ripecheck/upload', { method: 'POST' })).toBeNull();
    expect(await sw.fetch('https://app.test/other-app/x.js')).toBeNull();
  });
});
