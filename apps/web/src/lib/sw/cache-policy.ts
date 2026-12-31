/**
 * What the service worker may keep, used by the worker (sw.ts) and by sign-out. It is an allow-list: build assets, public
 * files and the static page shells of this origin. Everything else goes to the network and is never stored: every other
 * origin (all of Supabase), anything with an Authorization header, every non-GET and any same-origin data request.
 *
 * Bump CACHE_VERSION when the rules change; the next activation deletes every cache it does not know.
 */
const CACHE_VERSION = 'v2';
export const PAGE_CACHE = `askalert-${CACHE_VERSION}-pages`;
export const STATIC_CACHE = `askalert-${CACHE_VERSION}-static`;
/** Serwist's list of build files. It is revisioned by the build and removes its own outdated entries. */
const PRECACHE_PREFIX = 'serwist-precache-v2-';
const MAX_PAGES = 40;
const MAX_STATIC = 128;
const STATIC_PATHS = ['/_next/static/', '/icons/', '/brand/', '/sound/'];

export type CacheEnv = {
  origin: string;
  caches: CacheStorage;
  fetch: (request: Request) => Promise<Response>;
  /** A build file from the precache, by path. */
  precached: (path: string) => Promise<Response | undefined>;
};

export function classify(request: Request, origin: string): 'static' | 'page' | 'never' {
  if (request.method !== 'GET') return 'never';
  if (request.headers.has('authorization') || request.headers.has('cookie') || request.headers.has('range')) return 'never';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'never';
  // A draft that a writer shared by link is never kept.
  if (url.pathname.startsWith('/blog/preview')) return 'never';
  if (request.mode === 'navigate') return 'page';
  return url.pathname === '/favicon.ico' || STATIC_PATHS.some((path) => url.pathname.startsWith(path)) ? 'static' : 'never';
}

async function store(env: CacheEnv, name: string, key: string, response: Response, max: number): Promise<void> {
  try {
    const cache = await env.caches.open(name);
    await cache.put(key, response);
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((old) => cache.delete(old)));
  } catch {
    // A full or blocked cache must not break the request.
  }
}

async function stored(env: CacheEnv, name: string, key: string): Promise<Response | undefined> {
  return (await env.caches.open(name)).match(key);
}

async function staticAsset(request: Request, env: CacheEnv): Promise<Response> {
  const hit = await stored(env, STATIC_CACHE, request.url);
  if (hit) return hit;
  const response = await env.fetch(request);
  // An HTML answer to an asset request is an error page, not the asset.
  if (response.status === 200 && !response.headers.get('content-type')?.includes('text/html')) {
    await store(env, STATIC_CACHE, request.url, response.clone(), MAX_STATIC);
  }
  return response;
}

/**
 * Network first. The shell is kept under its path alone: the static export serves the same file for any query, and queries
 * carry ids and one-time tokens that must not be written down.
 */
async function pageShell(request: Request, env: CacheEnv): Promise<Response> {
  const url = new URL(request.url);
  const key = `${url.origin}${url.pathname}`;
  try {
    const response = await env.fetch(request);
    if (response.status === 200 && !response.redirected && response.headers.get('content-type')?.includes('text/html')) {
      await store(env, PAGE_CACHE, key, response.clone(), MAX_PAGES);
    }
    return response;
  } catch (error) {
    const offline =
      (await stored(env, PAGE_CACHE, key)) ?? (await env.precached(url.pathname)) ?? (await env.precached('/offline/'));
    if (offline) return offline;
    throw error;
  }
}

/** Null: leave the request to the browser, which keeps it out of every cache here. */
export function handleRequest(request: Request, env: CacheEnv): Promise<Response> | null {
  const kind = classify(request, env.origin);
  if (kind === 'never') return null;
  return kind === 'page' ? pageShell(request, env) : staticAsset(request, env);
}

async function deleteAllExcept(caches: CacheStorage, keep: (name: string) => boolean): Promise<void> {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => !keep(name)).map((name) => caches.delete(name)));
}

const isPrecache = (name: string) => name.startsWith(PRECACHE_PREFIX);

/** On activation: drops the caches of earlier versions, including any that held responses from Supabase. */
export function deleteUnknownCaches(caches: CacheStorage): Promise<void> {
  return deleteAllExcept(caches, (name) => isPrecache(name) || name === PAGE_CACHE || name === STATIC_CACHE);
}

/** On sign-out: everything but the build assets and public files. */
export function clearRuntimeCaches(caches: CacheStorage): Promise<void> {
  return deleteAllExcept(caches, (name) => isPrecache(name) || name === STATIC_CACHE);
}
