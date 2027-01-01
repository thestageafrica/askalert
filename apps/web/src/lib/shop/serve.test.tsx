import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeClubView } from '../../components/landing/home-club';
import type { HomeClub } from '../site-extras';
import type { BlogEnv } from '../blog/serve';
import type { Side } from './pages';
import { handleShop, readShop } from './serve';

const SITE = 'https://www.askalert.com';
const env: BlogEnv = { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'k', NEXT_PUBLIC_SITE_URL: SITE, ASSETS: { fetch: async () => new Response('<html class="font_x"><link rel="stylesheet" href="/_next/static/css/abc.css"/>') } };
const PIC = 'product/11111111-1111-4111-8111-111111111111';
const picture = { path: `${PIC}.jpg`, small: `${PIC}_small.jpg` };
// What a mistake in the database could add. None of it may reach a page.
const LEAK = { vendor_name: 'Ada Farms', phone: '+2348031234567', email: 'ada@example.com', user_id: '99999999-aaaa-4aaa-8aaa-999999999999', ivy_id: 'IVY-7K2QM', supplier_id: 'SUP-1', cost: { product_usd_cents: 600 }, hub_address: '12 Secret Street' };
const cocoa = { ref: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Dried <b>cocoa</b> beans', category: 'Food', description: 'Sun dried "beans"', min_order: 500, unit: 'kg', origin_state: 'Ogun', pictures: [picture], ...LEAK };
const cloth = { ...cocoa, ref: 'bbbbbbbb-1111-4111-8111-111111111111', name: 'Adire cloth', category: 'Fabrics', min_order: 50, unit: 'yard', pictures: [] };
const lamp = { ref: 'cccccccc-1111-4111-8111-111111111111', name: 'LED desk lamp', category: 'Home', description: '', min_order: 1, unit: 'unit', pictures: [], unit_price_minor: 1575000, stage: 'INTEREST', wanted: 12, total: 50, closes_at: new Date(Date.now() + 3.5 * 86_400_000).toISOString(), ...LEAK };
const ON = { page: true, home: true, open: false };
const OFF = { page: false, home: false, open: false, items: [] };
let asked = 0;
let files = 0;
function database(answers: Partial<Record<Side, object | null>>) {
  asked = 0;
  files = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/storage/')) {
      files += 1;
      return new Response('bytes');
    }
    // The menu and the footer have their own copy, kept for 5 minutes too.
    if (url.endsWith('/public_site_frame')) return new Response('', { status: 500 });
    asked += 1;
    const found = answers[(JSON.parse(String(init?.body)) as { p_side: Side }).p_side];
    return found ? new Response(JSON.stringify(found)) : new Response('', { status: 500 });
  });
}
function keep() {
  const store = new Map<string, Response>();
  vi.stubGlobal('caches', { default: { match: async (key: string) => store.get(key)?.clone(), put: async (key: string, res: Response) => void store.set(key, res) } });
}
const get = (path: string, method = 'GET') => handleShop(path.startsWith('/import') ? 'import' : 'export', new Request(`${SITE}${path}`, { method }), env, () => undefined);
const both = { export: { ...ON, items: [cocoa, cloth] }, import: { ...ON, items: [lamp] } };
const ALL = ['/export/', `/export/detail/?id=${cocoa.ref}`, '/import/', `/import/detail/?id=${lamp.ref}`, '/export/home.json', '/export/sitemap.xml', '/import/sitemap.xml'];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the public Export and Import pages', () => {
  it('are not found, and give search engines nothing, while their switches are off', async () => {
    database({ export: OFF, import: OFF });
    for (const path of ['/export/', '/import/', `/export/detail/?id=${cocoa.ref}`]) {
      const res = await get(path);
      expect([path, res.status]).toEqual([path, 404]);
      expect(await res.text()).toContain('noindex');
    }
    expect(await (await get('/export/sitemap.xml')).text()).not.toContain('<url>');
    expect(JSON.parse(await (await get('/export/home.json')).text())).toEqual({ import: { page: false, items: [] }, export: { page: false, open: false, items: [] } });
    // The homepage switch alone does not open the page.
    database({ export: { ...both.export, page: false }, import: OFF });
    expect((await get('/export/')).status).toBe(404);
    expect(await (await get('/export/home.json')).text()).toContain('"href":"/app/"');
  });

  it('never show a name, phone, email, ID or cost of a person or a supplier, even when the database sends one', async () => {
    database(both);
    for (const path of ALL) {
      const text = await (await get(path)).text();
      for (const secret of ['Ada Farms', '8031234567', 'ada@example.com', '99999999-aaaa', 'IVY-7K2QM', 'SUP-1', 'usd_cents', 'Secret Street']) expect(text, `${path} ${secret}`).not.toContain(secret);
    }
    expect(Object.keys(readShop(both.export).items[0]!).sort()).toEqual(['category', 'closes_at', 'description', 'min_order', 'name', 'origin_state', 'pictures', 'ref', 'stage', 'total', 'unit', 'unit_price_minor', 'wanted']);
  });

  it('show Export without a price, with its state and smallest order, and keep the page safe', async () => {
    database(both);
    const res = await get('/export/');
    const text = await res.text();
    expect([res.status, res.headers.get('set-cookie')]).toEqual([200, null]);
    expect(text).toContain('Dried &lt;b&gt;cocoa&lt;/b&gt; beans');
    expect(text).toContain('Ogun · Min. 500 kg');
    expect(text).toContain('Min. 50 yards');
    expect(text).toMatch(/Tell me when Export opens.*Can I buy now\?.*No, Export is not open yet.*needs an active vendor plan/s);
    expect(text).not.toMatch(/₦|<script(?!>try|>\(function\(\)\{var d=)/);
    const food = await (await get('/export/?category=Food')).text();
    expect([food.includes('Adire cloth'), food.includes('cocoa'), food.includes('noindex')]).toEqual([false, true, true]);
    expect(await (await get('/export/?category=%3Cscript%3E')).text()).toContain('Adire cloth');
    expect(await (await get(`/export/detail/?id=${cocoa.ref}`)).text()).toMatch(/og:image" content="https:\/\/www\.askalert\.com\/export\/pictures\/product\/.*Export is not open\. Nothing is sold here yet/s);
    expect((await get('/export/detail/?id=other')).status).toBe(404);
  });

  it('show a shipment with its price, progress and closing time, and no price comparison', async () => {
    database(both);
    const text = await (await get('/import/')).text();
    expect(text).toContain('₦15,750 per unit');
    expect(text).toContain('12 of 50 units wanted · closes in 3 days');
    expect(text).toContain(`/app/club/item/?id=${lamp.ref}`);
    expect(text).not.toMatch(/compared|cheaper|% off|you save/i);
    expect(await (await get(`/import/detail/?id=${lamp.ref}`)).text()).toMatch(/closes in 3 days.*Order in the app/s);
  });

  it('give only pictures of items on show', async () => {
    database(both);
    const good = await get(`/export/pictures/${picture.small}`);
    expect([good.status, good.headers.get('content-type')]).toEqual([200, 'image/jpeg']);
    for (const path of ['product/22222222-1111-4111-8111-111111111111.jpg', 'review/11111111-1111-4111-8111-111111111111.jpg', 'prize/11111111-1111-4111-8111-111111111111.jpg']) expect((await get(`/export/pictures/${path}`)).status).toBe(404);
    expect(files).toBe(1);
  });

  it('ask the database once in 5 minutes whatever the address says, and use the last copy when it does not answer', async () => {
    keep();
    database(both);
    for (const path of ['/export/', '/export/?a=1', '/export/?category=Food', `/export/detail/?id=${cocoa.ref}`, '/export/detail/?id=x']) await get(path);
    for (let n = 0; n < 3; n += 1) await get(`/export/pictures/${picture.path}`);
    expect([asked, files]).toEqual([1, 1]);
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000 });
    database({});
    expect((await get('/export/')).status).toBe(200);
    expect((await get('/import/')).status).toBe(503);
    expect((await get('/export/', 'POST')).status).toBe(405);
    expect((await get('/export')).headers.get('location')).toBe('/export/');
  });
});

describe('the homepage parts', () => {
  const data: HomeClub = {
    import: { page: true, items: [{ href: '/import/detail/?id=1', name: 'LED desk lamp', picture: null, price: '₦15,750 per unit', line: '12 of 50 units wanted', percent: 24, closes: '' }] },
    export: { page: false, open: false, items: [{ href: '/app/', name: 'Adire cloth', picture: null }] },
  };
  const show = (one: HomeClub) => renderToStaticMarkup(<HomeClubView data={one} />);
  it('come in order with one button, and a link only to a page that is on', () => {
    expect(show(data)).toMatch(/Ivy Club Import.*See shipments.*12 of 50 units wanted.*Ivy Club Export.*Coming soon.*Adire cloth.*Open the app to join or order/s);
    expect(show(data)).not.toContain('See products');
  });
  it('hide when there is nothing to show', () => {
    const none = { ...data, import: { page: true, items: [] } };
    expect(show(none)).not.toContain('Ivy Club Import');
    expect(show({ ...none, export: { page: true, open: false, items: [] } })).toBe('');
  });
});
