import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearRuntimeCaches, deleteUnknownCaches, handleRequest, PAGE_CACHE, STATIC_CACHE, type CacheEnv } from './cache-policy';

const APP = 'https://app.example';
const SUPA = 'https://project.supabase.co';
const PRECACHE = `serwist-precache-v2-${APP}/`;

/** Just enough of Cache Storage: named maps from URL to response. */
function fakeCaches(seed: string[] = []) {
  const stores = new Map<string, Map<string, Response>>(seed.map((name) => [name, new Map()]));
  const key = (input: Request | string) => (typeof input === 'string' ? input : input.url);
  const storage = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (input: Request | string) => store.get(key(input))?.clone(),
        put: async (input: Request | string, response: Response) => void store.set(key(input), response),
        keys: async () => [...store.keys()].map((url) => new Request(url)),
        delete: async (input: Request | string) => store.delete(key(input)),
      };
    },
  };
  const urls = () => [...stores.values()].flatMap((store) => [...store.keys()]);
  return { storage: storage as unknown as CacheStorage, stores, urls };
}

let caches = fakeCaches();
let online = true;
const net = vi.fn(async (request: Request) => {
  if (!online) throw new TypeError('offline');
  const type = request.mode === 'navigate' || request.headers.get('x-page') ? 'text/html' : 'application/javascript';
  return new Response('body', { headers: { 'content-type': type } });
});
const env = (): CacheEnv => ({
  origin: APP,
  caches: caches.storage,
  fetch: net,
  precached: async (path) => (path === '/offline/' ? new Response('offline page') : undefined),
});

/** A page navigation cannot be built with `new Request`. */
const navigate = (path: string) => ({ url: APP + path, method: 'GET', mode: 'navigate', headers: new Headers({ 'x-page': '1' }) }) as unknown as Request;
const send = async (request: Request) => {
  const handled = handleRequest(request, env());
  return handled ? handled : net(request).catch(() => undefined);
};

beforeEach(() => {
  caches = fakeCaches();
  online = true;
});

describe('never cached', () => {
  it.each([
    ['a Supabase REST response', new Request(`${SUPA}/rest/v1/profiles?select=*`)],
    ['a Supabase auth response', new Request(`${SUPA}/auth/v1/user`)],
    ['a Supabase RPC response', new Request(`${SUPA}/rest/v1/rpc/my_bookings`, { method: 'POST', body: '{}' })],
    ['a signed storage URL', new Request(`${SUPA}/storage/v1/object/sign/docs/a.png?token=t`)],
    ['any other site', new Request('https://other.example/logo.png')],
    ['an authorised GET on our own origin', new Request(`${APP}/_next/static/a.js`, { headers: { Authorization: 'Bearer t' } })],
    ['a POST', new Request(`${APP}/_next/static/a.js`, { method: 'POST', body: '{}' })],
    ['any other same-origin data', new Request(`${APP}/api/me`)],
  ])('%s', async (_name, request) => {
    await send(request);
    expect(caches.urls()).toEqual([]);
  });
});

describe('cached', () => {
  it('a static build asset, and serves it offline', async () => {
    const asset = `${APP}/_next/static/chunks/a.js`;
    await send(new Request(asset));
    expect(caches.stores.get(STATIC_CACHE)?.has(asset)).toBe(true);
    online = false;
    expect(await (await send(new Request(asset)))!.text()).toBe('body');
  });

  it('a page shell, with the query left out of the key', async () => {
    await send(navigate('/auth/claim/?token=secret'));
    expect(caches.urls()).toEqual([`${APP}/auth/claim/`]);
    expect([...caches.stores.keys()]).toEqual([PAGE_CACHE]);
  });

  it('offline, opens a visited shell under any query, and the offline page otherwise', async () => {
    await send(navigate('/app/request/open/?id=one'));
    online = false;
    expect(await (await send(navigate('/app/request/open/?id=two')))!.text()).toBe('body');
    expect(await (await send(navigate('/never/')))!.text()).toBe('offline page');
  });
});

describe('clearing', () => {
  const old = ['cross-origin', 'others', 'pages', 'apis', 'static-data-assets', 'next-static-js-assets', 'askalert-v1-pages'];

  it('a new version removes every cache it does not know', async () => {
    caches = fakeCaches([...old, PRECACHE, PAGE_CACHE, STATIC_CACHE]);
    await deleteUnknownCaches(caches.storage);
    expect([...caches.stores.keys()]).toEqual([PRECACHE, PAGE_CACHE, STATIC_CACHE]);
  });

  it('sign-out removes runtime caches and keeps the static build assets', async () => {
    caches = fakeCaches([...old, PRECACHE, PAGE_CACHE, STATIC_CACHE]);
    await clearRuntimeCaches(caches.storage);
    expect([...caches.stores.keys()]).toEqual([PRECACHE, STATIC_CACHE]);
  });
});
