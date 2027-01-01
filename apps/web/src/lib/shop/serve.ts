/**
 * The public /export/ and /import/ pages, on the server side, made like the blog: this small function asks one read-only database
 * function and keeps the answer at Cloudflare for 5 minutes, so at most one visit in 5 minutes in each place reaches the database, however
 * many people look or whatever they add to the address. When the database does not answer, the last good copy is used for up to a day.
 *   GET /export/            the list, ?category=      GET /export/detail/?id=      one item
 *   GET /export/pictures/…  a picture of an item on show now, kept for a day      GET /export/sitemap.xml
 *   GET /export/home.json   a few items of both sides for the homepage
 * Nothing here is logged, no cookie is set or read, and no secret key is used.
 */
import { publicSite } from '@askalert/core';
import { messagePage, type Shell } from '../blog/pages';
import { SAFE, answer, ask, html, styles, type BlogEnv } from '../blog/serve';
import { closes, detailPath, itemPage, percent, picturePath, price, shopPage, shopSitemap, unitsLine, type Shop, type ShopItem, type Side } from './pages';

const FRESH_SECONDS = 300;
const KEPT_SECONDS = 86_400;
const FILE = /^(?:product|batch)\/[0-9a-f-]{36}(?:_small)?\.(jpg|png|webp)$/;
const OFF: Shop = { page: false, home: false, open: false, items: [] };
type Wait = (work: Promise<unknown>) => void;
const store = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

const words = (value: unknown): string => (typeof value === 'string' ? value : '');
const whole = (value: unknown): number | null => (Number.isSafeInteger(value) ? (value as number) : null);
/** Takes the named fields and nothing else, so a field added in the database by mistake still never reaches a page. */
export function readShop(raw: unknown): Shop {
  const data = (raw ?? {}) as Record<string, unknown>;
  const items = (Array.isArray(data.items) ? data.items : []).map((one: Record<string, unknown>): ShopItem => ({
    ref: words(one.ref), name: words(one.name), category: words(one.category), description: words(one.description), min_order: whole(one.min_order) ?? 1, unit: words(one.unit) || 'unit',
    pictures: (Array.isArray(one.pictures) ? one.pictures : []).map((p: Record<string, unknown>) => ({ path: words(p.path), small: words(p.small) || words(p.path) })).filter((p) => FILE.test(p.path) && FILE.test(p.small)).slice(0, 3),
    origin_state: words(one.origin_state) || null,
    unit_price_minor: whole(one.unit_price_minor), stage: words(one.stage) || null, wanted: whole(one.wanted), total: whole(one.total), closes_at: words(one.closes_at) || null,
  })).filter((item) => item.ref && item.name);
  return { page: data.page === true, home: data.home === true, open: data.open === true, items };
}

async function shopOf(side: Side, env: BlogEnv, origin: string, waitUntil: Wait): Promise<Shop> {
  const key = `${origin}/${side}/kept-list`;
  const kept = await store()?.match(key);
  const copy = kept ? ((await kept.json()) as { at: number; shop: Shop }) : null;
  if (copy && Date.now() - copy.at < FRESH_SECONDS * 1000) return copy.shop;
  try {
    const shop = readShop(await ask(env, 'club_public', { p_side: side }));
    const put = store()?.put(key, new Response(JSON.stringify({ at: Date.now(), shop }), { headers: { 'cache-control': `public, max-age=${KEPT_SECONDS}` } }));
    if (put) waitUntil(put);
    return shop;
  } catch (error) {
    if (copy) return copy.shop;
    throw error;
  }
}

async function pictureOf(path: string, side: Side, env: BlogEnv, origin: string, waitUntil: Wait): Promise<Response> {
  const none = () => answer('', 'text/plain', 404);
  const type = FILE.exec(path)?.[1];
  const shop = type ? await shopOf(side, env, origin, waitUntil) : OFF;
  if (!shop.items.some((item) => item.pictures.some((p) => p.path === path || p.small === path))) return none();
  const key = `${origin}${picturePath(side, path)}`;
  const kept = await store()?.match(key);
  if (kept) return kept;
  const pass = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const file = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/authenticated/club-media/${path}`, { headers: { apikey: pass, authorization: `Bearer ${pass}` }, signal: AbortSignal.timeout(8000) });
  if (!file.ok) return none();
  const made = new Response(await file.arrayBuffer(), { headers: { ...SAFE, 'content-type': type === 'jpg' ? 'image/jpeg' : `image/${type}`, 'cache-control': `public, max-age=${KEPT_SECONDS}` } });
  const put = store()?.put(key, made.clone());
  if (put) waitUntil(put);
  return made;
}

/** What the homepage shows: two shipments and four products, as ready words. */
function homeJson(imports: Shop, exports: Shop): string {
  const first = (side: Side, item: ShopItem) => (item.pictures[0] ? picturePath(side, item.pictures[0].small) : null);
  const link = (side: Side, shop: Shop, item: ShopItem) => (shop.page ? detailPath(side, item.ref) : '/app/');
  return JSON.stringify({
    import: { page: imports.page, items: (imports.home ? imports.items : []).slice(0, 2).map((item) => ({ href: link('import', imports, item), name: item.name, picture: first('import', item), price: price(item), line: unitsLine(item), percent: percent(item), closes: closes(item) })) },
    export: { page: exports.page, open: exports.open, items: (exports.home ? exports.items : []).slice(0, 4).map((item) => ({ href: link('export', exports, item), name: item.name, picture: first('export', item) })) },
  });
}

export async function handleShop(side: Side, request: Request, env: BlogEnv, waitUntil: Wait): Promise<Response> {
  const url = new URL(request.url);
  const part = url.pathname.replace(new RegExp(`^/${side}/?`), '').replace(/\/$/, '');
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer('', 'text/plain', 405, 'no-store');
  if (part.startsWith('pictures/')) return pictureOf(part.slice(9), side, env, url.origin, waitUntil).catch(() => answer('', 'text/plain', 503, 'no-store'));
  if (side === 'export' && part === 'home.json') {
    const [imports, exports] = await Promise.all((['import', 'export'] as const).map((one) => shopOf(one, env, url.origin, waitUntil).catch(() => OFF)));
    return answer(homeJson(imports ?? OFF, exports ?? OFF), 'application/json');
  }
  // One address for each page.
  if (!url.pathname.endsWith('/') && part !== 'sitemap.xml') return new Response(null, { status: 301, headers: { location: `${url.pathname}/${url.search}` } });

  const site = publicSite(env.NEXT_PUBLIC_SITE_URL);
  let shop: Shop;
  try {
    shop = await shopOf(side, env, url.origin, waitUntil);
  } catch {
    if (part === 'sitemap.xml') return answer(shopSitemap(site, side, OFF), 'application/xml', 200, 'no-store');
    return html(messagePage(await shell(env, url.origin, site), 'This page did not load', 'Please try again in a minute.'), 503, 'no-store');
  }
  if (part === 'sitemap.xml') return answer(shopSitemap(site, side, shop), 'application/xml');
  const look = await shell(env, url.origin, site);
  if (shop.page && part === '') {
    const asked = url.searchParams.get('category');
    return html(shopPage(look, side, shop, side === 'export' && shop.items.some((item) => item.category === asked) ? asked : null));
  }
  const item = shop.page && part === 'detail' ? shop.items.find((one) => one.ref === url.searchParams.get('id')) : undefined;
  return item ? html(itemPage(look, side, shop, item)) : html(messagePage(look, 'This page is not here', 'It may have closed, or the address may have a mistake in it.'), 404);
}

const shell = async (env: BlogEnv, origin: string, site: string): Promise<Shell> => ({ site, images: '', ...(await styles(env, origin)) });
