/** The HTML of the public Export and Import pages of Ivy Club. Every value is escaped, and the pages work without a script. */
import { formatNaira } from '../../../../../packages/payments/src/money';
import { countOf } from '../../../../../packages/core/src/plural';
import { escapeRich as esc } from '../../../../../packages/core/src/rich-text';
import { page, type Shell } from '../blog/pages';

export type Side = 'export' | 'import';
export type Picture = { path: string; small: string };
/** Everything a visitor may know about an item. Never a person, a cost or a supplier. */
export type ShopItem = {
  ref: string; name: string; category: string; description: string; min_order: number; unit: string; pictures: Picture[];
  origin_state: string | null;
  unit_price_minor: number | null; stage: string | null; wanted: number | null; total: number | null; closes_at: string | null;
};
export type Shop = { page: boolean; home: boolean; open: boolean; items: ShopItem[] };

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const CARD = 'rounded-3xl border border-border bg-card';
const BUTTON = `inline-flex min-h-11 items-center justify-center rounded-full bg-orange-500 px-6 text-sm font-bold text-navy-900 hover:bg-orange-400 ${FOCUS}`;
const NOTE = 'Prices, orders and payment happen inside the AskAlert app, never on this page.';
const TEXT = {
  export: { label: 'Ivy Club · Export', title: 'Nigerian products, ready for the world', line: 'Bulk goods from producers you can trust.', none: 'No products are on show yet.', back: 'All products' },
  import: { label: 'Ivy Club · Import', title: 'Buy together. Pay less per unit.', line: 'Group shipments at one price for every member.', none: 'No shipment is open now. Please look again soon.', back: 'All shipments' },
} as const;
const ABOUT = {
  export: 'Look at Nigerian products in bulk, with where they come from and the smallest order. Orders happen in the AskAlert app.',
  import: 'See the open group shipments of Ivy Club, with the price per unit, how many units are wanted and when they close.',
} as const;

export const price = (item: ShopItem): string => (item.unit_price_minor ? `${formatNaira({ amountKobo: item.unit_price_minor, currency: 'NGN' }).replace(/\.00$/, '')} per ${item.unit}` : '');
/** The same words as in the app: units are "wanted" until payment opens, then "ordered". */
export const unitsLine = (item: ShopItem): string => (item.wanted === null || !item.total ? '' : `${item.wanted} of ${countOf(item.total, item.unit)} ${item.stage === 'PAYMENT_OPEN' ? 'ordered' : 'wanted'}`);
export const percent = (item: ShopItem): number => (item.wanted === null || !item.total ? 0 : Math.min(100, Math.floor((item.wanted * 100) / item.total)));
/** "closes in 3 days". Nothing once the time has passed. */
export function closes(item: ShopItem, now = Date.now()): string {
  const minutes = item.closes_at ? Math.floor((Date.parse(item.closes_at) - now) / 60_000) : 0;
  if (!(minutes > 0)) return '';
  return `closes in ${minutes >= 1440 ? countOf(Math.floor(minutes / 1440), 'day') : minutes >= 60 ? countOf(Math.floor(minutes / 60), 'hour') : countOf(minutes, 'minute')}`;
}
export const detailPath = (side: Side, ref: string): string => `/${side}/detail/?id=${encodeURIComponent(ref)}`;
export const picturePath = (side: Side, path: string): string => `/${side}/pictures/${path}`;

const icon = (paths: string, size = 'size-6') => `<svg viewBox="0 0 24 24" class="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const BOX = '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z"/><path d="m3 7.500 9 4.500 9-4.500M12 12v9"/>';
const SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>';
const CHAT = '<path d="M4 5h16v11H9l-5 4V5Z"/>';
const INFO = '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>';
const DOWN = '<path d="m6 9 6 6 6-6"/>';

const picture = (side: Side, item: ShopItem, classes: string, first = false) => (item.pictures[0]
  ? `<img src="${esc(picturePath(side, item.pictures[0].small))}" alt="" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="bg-card-muted object-cover ${classes}">`
  : `<span class="flex items-center justify-center bg-navy-900 text-orange-400 ${classes}">${icon(BOX, 'size-8')}</span>`);
const bar = (item: ShopItem) => (unitsLine(item) ? `<span class="mt-2 block h-1.5 overflow-hidden rounded-full bg-border" role="progressbar" aria-label="How full this shipment is" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(item)}"><span class="block h-full rounded-full bg-orange-500" style="width:${percent(item)}%"></span></span>` : '');
const progress = (item: ShopItem) => [unitsLine(item), closes(item)].filter(Boolean).join(' · ');
const minimum = (item: ShopItem) => countOf(item.min_order, item.unit);
const note = `<p class="mt-6 flex items-start gap-3 rounded-2xl border border-chart-2/40 bg-chart-2/10 p-4 text-sm text-foreground"><span class="shrink-0">${icon(INFO, 'size-5')}</span>${NOTE}</p>`;
const asks = (rows: readonly (readonly [string, string])[]) => `<div class="mt-8 divide-y divide-border ${CARD} px-4">${rows.map(([ask, reply]) => `<details class="group"><summary class="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-foreground ${FOCUS} [&::-webkit-details-marker]:hidden">${ask}<span class="shrink-0 group-open:rotate-180">${icon(DOWN, 'size-5')}</span></summary><p class="pb-4 text-sm text-muted-foreground">${reply}</p></details>`).join('')}</div>`;

const hero = (side: Side, open: boolean) => `<section class="bg-navy-950 text-surface"><div class="mx-auto w-full max-w-6xl px-4 py-10 lg:py-16"><p class="text-xs font-bold uppercase tracking-widest text-orange-400">${TEXT[side].label}</p>`
  + `<h1 class="mt-2 max-w-2xl text-balance text-3xl font-extrabold tracking-tight lg:text-5xl">${TEXT[side].title}</h1><p class="mt-3 max-w-xl text-surface/85">${TEXT[side].line}${side === 'export' && !open ? ' Coming soon.' : ''}</p>`
  + `${side === 'export' ? `<p class="mt-5"><a href="/app/club/export/" class="${BUTTON}">${open ? 'Open the app' : 'Tell me when it opens'}</a></p>` : ''}</div></section>`;

const pills = (names: string[], chosen: string | null) => `<nav aria-label="Categories"><ul class="-mx-4 mt-8 flex gap-2 overflow-x-auto px-4 pb-1">${[null, ...names].map((name) => `<li class="shrink-0"><a href="/export/${name ? `?category=${encodeURIComponent(name)}` : ''}"${name === chosen ? ' aria-current="page"' : ''} class="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-bold ${FOCUS} ${name === chosen ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border text-foreground hover:border-orange-500'}">${name ? esc(name) : 'All'}</a></li>`).join('')}</ul></nav>`;

function exportMain(shop: Shop, category: string | null): string {
  const tiles = [[SEARCH, 'Browse'], [CHAT, 'Ask in the app'], [BOX, 'Order and pay']] as const;
  const names = [...new Set(shop.items.map((item) => item.category))].sort();
  const items = shop.items.filter((item) => !category || item.category === category);
  return `<ul class="grid grid-cols-3 gap-2 sm:gap-4">${tiles.map(([mark, words]) => `<li class="flex flex-col items-center gap-2 ${CARD} px-2 py-4 text-center text-xs font-bold text-foreground sm:text-sm"><span class="text-orange-text">${icon(mark)}</span>${words}</li>`).join('')}</ul>`
    + (names.length ? pills(names, category) : '')
    + (items.length ? `<ul class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">${items.map((item, i) => `<li class="min-w-0"><a href="${detailPath('export', item.ref)}" class="flex h-full flex-col overflow-hidden ${CARD} hover:border-orange-500 ${FOCUS}">${picture('export', item, 'h-28 w-full sm:h-40', i < 2)}<span class="block p-3"><span class="line-clamp-2 break-words text-sm font-bold text-foreground">${esc(item.name)}</span><span class="mt-1 block text-xs text-muted-foreground">${item.origin_state ? `${esc(item.origin_state)} · ` : ''}Min. ${esc(minimum(item))}</span></span></a></li>`).join('')}</ul>`
      : `<p class="mt-5 ${CARD} p-6 text-muted-foreground">${TEXT.export.none}</p>`)
    + note + `<p class="mt-5"><a href="/app/club/export/" class="w-full sm:w-auto ${BUTTON}">Open the app</a></p>`
    + asks([['Can I buy now?', shop.open ? 'Yes, in the AskAlert app. Nothing is sold on this page.' : 'No, Export is not open yet.'],
      ['Are you a producer?', 'Register your interest in <a href="/vendor/club/" class="font-bold text-orange-text underline underline-offset-2">the vendor app</a>. Registering is free. Joining Export when it opens needs an active vendor plan.']]);
}

function importMain(shop: Shop): string {
  const steps = ['Pick a shipment and say how many you want', 'When it fills, you pay in the app', 'Track it and collect with your pickup code'];
  return `<h2 class="text-xl font-extrabold text-foreground">Open shipments</h2>`
    + (shop.items.length ? `<ul class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">${shop.items.map((item, i) => `<li class="overflow-hidden ${CARD}"><a href="${detailPath('import', item.ref)}" class="flex gap-3 p-3 ${FOCUS} focus-visible:ring-inset"><span class="relative shrink-0">${picture('import', item, 'size-[84px] rounded-2xl', i < 2)}<span class="absolute left-1.5 top-1.5 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-navy-900">Open</span></span>`
      + `<span class="min-w-0 flex-1"><span class="block text-xs text-muted-foreground">${esc(item.category)}</span><span class="block break-words text-sm font-extrabold text-foreground">${esc(item.name)}</span><span class="mt-1 block text-sm font-bold text-foreground">${esc(price(item))}</span>${bar(item)}<span class="mt-1.5 block text-xs text-muted-foreground">${esc(progress(item))}</span></span></a>`
      + `<a href="/app/club/item/?id=${encodeURIComponent(item.ref)}" aria-label="Order in the app: ${esc(item.name)}" class="flex min-h-11 items-center justify-center border-t border-border text-sm font-bold text-orange-text ${FOCUS} focus-visible:ring-inset">Order in the app</a></li>`).join('')}</ul>`
      : `<p class="mt-4 ${CARD} p-6 text-muted-foreground">${TEXT.import.none}</p>`)
    + `<h2 class="mt-10 text-xl font-extrabold text-foreground">How it works</h2><ol class="mt-4 divide-y divide-border ${CARD} px-4">${steps.map((step, i) => `<li class="flex min-h-14 items-center gap-3 py-3 text-sm font-semibold text-foreground"><span aria-hidden="true" class="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-extrabold text-navy-900">${i + 1}</span>${step}</li>`).join('')}</ol>`
    + `<p class="mt-6"><a href="/app/club/" class="w-full sm:w-auto ${BUTTON}">Join in the app</a></p>`;
}

export function shopPage(shell: Shell, side: Side, shop: Shop, category: string | null = null): string {
  return page(shell, { title: side === 'export' ? 'Nigerian products in bulk' : 'Group shipments', description: ABOUT[side], path: `/${side}/`, index: shop.items.length > 0 && !category, hero: hero(side, shop.open) },
    side === 'export' ? exportMain(shop, category) : importMain(shop));
}

export function itemPage(shell: Shell, side: Side, shop: Shop, item: ShopItem): string {
  const facts: [string, string][] = side === 'export'
    ? [['Comes from', item.origin_state ?? ''], ['Smallest order', minimum(item)]]
    : [['Price', price(item)], ['Smallest order', minimum(item)]];
  const [first, ...rest] = item.pictures;
  const big = (one: Picture, lead: boolean) => `<img src="${esc(picturePath(side, one.path))}" alt="${esc(item.name)}" ${lead ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="aspect-square w-full rounded-3xl bg-card-muted object-cover">`;
  const about = item.description.replace(/\s+/g, ' ').trim();
  return page(shell, { title: item.name, description: about ? about.slice(0, 160) : ABOUT[side], path: detailPath(side, item.ref), ...(first ? { image: `${shell.site}${picturePath(side, first.path)}` } : {}) },
    `<p><a href="/${side}/" class="inline-flex min-h-11 items-center text-sm font-bold text-orange-text ${FOCUS}">‹ ${TEXT[side].back}</a></p><div class="mt-2 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-10"><div>`
    + (first ? `${big(first, true)}${rest.length ? `<div class="mt-3 grid grid-cols-2 gap-3">${rest.map((one) => big(one, false)).join('')}</div>` : ''}` : `<span class="flex aspect-square w-full items-center justify-center rounded-3xl bg-navy-900 text-orange-400">${icon(BOX, 'size-16')}</span>`)
    + `</div><div><p class="text-sm text-muted-foreground">${esc(item.category)}</p><h1 class="mt-1 break-words text-2xl font-extrabold tracking-tight text-foreground lg:text-4xl">${esc(item.name)}</h1>`
    + `<dl class="mt-4 divide-y divide-border ${CARD} px-4 text-sm">${facts.filter(([, value]) => value).map(([name, value]) => `<div class="flex justify-between gap-4 py-3"><dt class="text-muted-foreground">${name}</dt><dd class="text-right font-bold text-foreground">${esc(value)}</dd></div>`).join('')}</dl>`
    + (side === 'import' && progress(item) ? `<div class="mt-4">${bar(item)}<p class="mt-1.5 text-sm text-muted-foreground">${esc(progress(item))}</p></div>` : '')
    + (about ? `<p class="mt-4 whitespace-pre-line break-words text-foreground">${esc(item.description.trim())}</p>` : '')
    + (side === 'export' && !shop.open ? '<p class="mt-4 text-sm font-bold text-foreground">Export is not open. Nothing is sold here yet.</p>' : '') + note
    + `<p class="mt-5"><a href="/app/club/item/?id=${encodeURIComponent(item.ref)}" class="w-full sm:w-auto ${BUTTON}">${side === 'import' ? 'Order in the app' : 'Open the app'}</a></p></div></div>`);
}

export function shopSitemap(site: string, side: Side, shop: Shop): string {
  const paths = shop.page && shop.items.length ? [`/${side}/`, ...shop.items.map((item) => detailPath(side, item.ref))] : [];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${esc(site + path)}</loc></url>`).join('')}</urlset>`;
}
