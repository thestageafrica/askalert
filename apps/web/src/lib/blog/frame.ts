/**
 * What the pages made by Cloudflare functions share with the rest of the public site: the same header, phone menu and footer as
 * site-header.tsx and site-footer.tsx, and the SEO words staff saved (public_site_frame, migration 559). Kept at Cloudflare for
 * 5 minutes. When the database does not answer, the last copy is used for a day, and after that the plain frame below.
 */
import { z } from 'zod';
import { escapeRich as esc } from '../../../../../packages/core/src/rich-text';

const text = (max: number) => z.string().max(max).optional().catch(undefined);
const https = z.string().regex(/^https:\/\/[^\s<>"]{4,200}$/).optional().catch(undefined);
const pageSeo = z.object({ title: z.string(), description: z.string(), share_image: z.string() }).partial();
const frameSchema = z.object({
  menu: z.object({ blog: z.boolean(), import: z.boolean(), export: z.boolean() }),
  contact: z.object({
    legal_name: text(120), rc_number: text(12), whatsapp: z.string().regex(/^\+[1-9][0-9]{7,14}$/).optional().catch(undefined), phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/).optional().catch(undefined),
    support_email: z.string().email().optional().catch(undefined), office_address: text(300), opening_hours: text(120), reply_time: text(120), instagram: https, x: https, facebook: https, linkedin: https, tiktok: https, youtube: https,
  }).nullable().transform((contact) => contact ?? {}),
  indexnow_key: z.string().regex(/^[A-Za-z0-9-]{0,128}$/).catch(''),
  analytics_id: z.string().regex(/^(G-[A-Z0-9]{6,14})?$/).catch(''),
  seo: z.object({ title_template: z.string(), description: z.string(), share_image: z.string(), pages: z.record(pageSeo), google: z.string().regex(/^[\w=-]{0,100}$/).catch(''), bing: z.string().regex(/^[A-Za-z0-9]{0,64}$/).catch('') }).nullable(),
});
/** `at` is when the database gave it, so that no page made from it is kept longer than 5 minutes from then. */
export type Frame = z.infer<typeof frameSchema> & { at: number };
export const PLAIN: Frame = { at: 0, menu: { blog: false, import: false, export: false }, contact: {}, indexnow_key: '', analytics_id: '', seo: null };

const FRESH_MS = 300_000;
type Ask = () => Promise<unknown>;
const store = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

export async function readFrame(origin: string, ask: Ask, waitUntil: (work: Promise<unknown>) => void): Promise<Frame> {
  const key = `${origin}/blog/kept-frame`;
  const kept = await store()?.match(key).catch(() => undefined);
  const copy = kept ? ((await kept.json()) as { at: number; frame: unknown }) : null;
  const old = frameSchema.safeParse(copy?.frame);
  if (copy && old.success && Date.now() - copy.at < FRESH_MS) return { ...old.data, at: copy.at };
  try {
    const frame = frameSchema.parse(await ask());
    const put = store()?.put(key, new Response(JSON.stringify({ at: Date.now(), frame }), { headers: { 'cache-control': 'public, max-age=86400' } }));
    if (put) waitUntil(put);
    return { ...frame, at: Date.now() };
  } catch {
    return old.success ? { ...old.data, at: copy?.at ?? 0 } : PLAIN;
  }
}

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950';
const icon = (paths: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const logo = `<img src="/brand/askalert-logo-reversed.png" alt="AskAlert" width="120" height="32" class="h-8 w-auto">`;
const extras = (frame: Frame) => [...(frame.menu.import ? [['/import/', 'Import']] : []), ...(frame.menu.export ? [['/export/', 'Export']] : []), ...(frame.menu.blog ? [['/blog/', 'Blog']] : [])] as [string, string][];

export function headerHtml(frame: Frame, path: string): string {
  const more = extras(frame);
  const phone: [string, string][] = [['/how-it-works/', 'How it works'], ['/#categories', 'Categories'], ['/#plans', 'Plans'], ['/#vendors', 'For vendors'], ...more, ['/#about', 'About'], ['/#faq', 'FAQ']];
  const bar = more.length ? phone.filter(([, label]) => label !== 'About') : phone;
  const here = (href: string) => (!href.includes('#') && path.startsWith(href) ? ' aria-current="page"' : '');
  return `<header class="sticky top-0 z-50 w-full border-b border-surface/10 bg-navy-950/95 backdrop-blur-md"><a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-orange-500 focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-navy-900 ${FOCUS}">Skip to the page</a>`
    + `<div class="mx-auto flex h-[4.5rem] w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8"><a href="/" aria-label="AskAlert home" class="inline-flex min-h-11 shrink-0 items-center rounded-full ${FOCUS}">${logo}</a>`
    + `<nav class="hidden items-center gap-1 lg:flex" aria-label="Main">${bar.map(([href, label]) => `<a href="${href}"${here(href)} class="inline-flex min-h-11 items-center rounded-full px-3.5 text-[0.95rem] font-semibold text-surface/80 transition hover:bg-surface/10 hover:text-surface aria-[current=page]:bg-surface/10 aria-[current=page]:text-surface ${FOCUS}">${label}</a>`).join('')}</nav>`
    + `<div class="flex items-center gap-2"><a data-out href="/auth/sign-in/" class="hidden min-h-11 items-center rounded-full px-4 text-[0.95rem] font-semibold text-surface/85 transition hover:bg-surface/10 hover:text-surface sm:inline-flex ${FOCUS}">Sign in</a>`
    + `<a data-start href="/auth/sign-up/" class="hidden min-h-11 items-center rounded-full border border-surface/35 px-5 text-[0.95rem] font-bold text-surface transition hover:border-orange-400 hover:bg-orange-500 hover:text-navy-900 sm:inline-flex ${FOCUS}">Get started</a>`
    + `<button type="button" id="menu-open" aria-haspopup="dialog" class="inline-flex size-11 items-center justify-center rounded-full border border-surface/20 text-surface transition hover:bg-surface/10 lg:hidden ${FOCUS}"><span class="sr-only">Open menu</span>${icon('<path d="M4 7h16M4 12h16M4 17h16"/>')}</button></div></div></header>`
    + `<dialog id="site-menu" aria-label="Menu" class="m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-navy-950 p-0 text-surface"><div class="flex min-h-full flex-col"><div class="flex h-[4.5rem] shrink-0 items-center justify-between px-4 sm:px-6"><a href="/" aria-label="AskAlert home" class="inline-flex min-h-11 items-center rounded-full ${FOCUS}">${logo}</a>`
    + `<form method="dialog"><button class="inline-flex size-11 items-center justify-center rounded-full border border-surface/20 hover:bg-surface/10 ${FOCUS}"><span class="sr-only">Close menu</span>${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></form></div>`
    + `<nav aria-label="Main" class="flex flex-1 flex-col px-4 pb-8 pt-4 sm:px-6">${phone.map(([href, label]) => `<a href="${href}"${here(href)} class="flex min-h-14 items-center border-b border-surface/10 text-2xl font-extrabold tracking-tight ${FOCUS}">${label}</a>`).join('')}`
    + `<div class="mt-auto grid gap-3 pt-8"><a data-start href="/auth/sign-up/" class="flex min-h-14 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-orange-400 text-base font-extrabold text-navy-900 ${FOCUS}">Get started</a><a data-out href="/auth/sign-in/" class="flex min-h-14 items-center justify-center rounded-full border border-surface/30 text-base font-bold ${FOCUS}">Sign in</a></div></nav></div></dialog>`;
}

/** The phone menu, and "Open AskAlert" in place of Sign in for a person whose browser has a session. It reads only whether the key is there. */
export const FRAME_SCRIPT = `<script>(function(){var d=document,m=d.getElementById('site-menu');d.getElementById('menu-open').onclick=function(){m.showModal();d.body.style.overflow='hidden'};m.onclose=function(){d.body.style.overflow=''};`
  + `try{if(Object.keys(localStorage).some(function(k){return /^sb-.*-auth-token$/.test(k)})){d.querySelectorAll('[data-out]').forEach(function(a){a.remove()});d.querySelectorAll('[data-start]').forEach(function(a){a.href='/app/';a.textContent='Open AskAlert'})}}catch(e){}})()</script>`;

const phoneWords = (value: string) => value.replace(/^\+234(\d{3})(\d{3})(\d{4})$/, '+234 $1 $2 $3');
const SOCIALS = [['instagram', 'Instagram'], ['x', 'X'], ['facebook', 'Facebook'], ['linkedin', 'LinkedIn'], ['tiktok', 'TikTok'], ['youtube', 'YouTube']] as const;

export function footerHtml(frame: Frame): string {
  const c = frame.contact;
  const link = 'inline-flex min-h-11 items-center rounded text-[15px] text-surface/75 transition hover:text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';
  const head = (words: string) => `<p class="text-xs font-extrabold uppercase tracking-[0.18em] text-orange-400">${words}</p>`;
  const a = (href: string, words: string, out = false) => `<a href="${esc(href)}"${out ? ' target="_blank" rel="noopener noreferrer"' : ''} class="${link}">${esc(words)}</a>`;
  const list = (name: string, rows: string[]) => `<nav aria-label="${name}">${head(name)}<ul class="mt-3">${rows.map((row) => `<li>${row}</li>`).join('')}</ul></nav>`;
  const line = (words?: string) => (words ? `<p class="py-1.5 text-[15px] text-surface/75">${esc(words)}</p>` : '');
  const contact = [c.whatsapp ? a(`https://wa.me/${c.whatsapp.slice(1)}?text=${encodeURIComponent('Hi AskAlert, I need help.')}`, `WhatsApp ${phoneWords(c.whatsapp)}`, true) : '', c.phone ? a(`tel:${c.phone}`, `Call ${phoneWords(c.phone)}`) : '', c.support_email ? a(`mailto:${c.support_email}`, c.support_email) : '', line(c.office_address), line(c.opening_hours), line(c.reply_time)].join('');
  const socials = SOCIALS.flatMap(([key, label]) => (c[key] ? [`<li>${a(c[key], label, true)}</li>`] : [])).join('');
  return `<footer class="relative overflow-hidden bg-navy-950 text-surface"><div aria-hidden="true" class="pointer-events-none absolute -bottom-40 left-1/3 size-[32rem] rounded-full bg-orange-500/10 blur-[120px]"></div><div class="relative mx-auto w-full max-w-7xl px-4 pb-8 pt-16 sm:px-6 lg:px-8"><div class="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.3fr]">`
    + `<div><a href="/" aria-label="AskAlert home" class="inline-flex min-h-11 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400">${logo}</a><p class="mt-4 text-lg font-extrabold text-surface">Ask. Alert. Delivered.</p><p class="mt-1 text-[15px] text-surface/70">Lagos, Nigeria</p></div>`
    + list('Product', [a('/how-it-works/', 'How it works'), a('/plans/', 'Plans'), a('/#vendors', 'For vendors'), ...extras(frame).map(([href, label]) => a(href, label === 'Blog' ? label : `Ivy Club ${label}`))])
    + list('Trust', [a('/terms/', 'Terms'), a('/privacy/', 'Privacy'), a('/#get-app', 'Install AskAlert'), a('/contact/', 'Contact')])
    + (contact || socials ? `<div>${head('Contact')}<div class="mt-3 flex flex-col">${contact}</div>${socials ? `<ul class="mt-3 flex flex-wrap gap-x-4">${socials}</ul>` : ''}</div>` : '')
    + `</div><div class="mt-14 flex flex-col gap-2 border-t border-surface/10 pt-6 text-[13px] text-surface/60 sm:flex-row sm:justify-between"><p>© ${new Date().getFullYear()} ${esc(c.legal_name ?? 'AskAlert Technologies Limited')}${c.rc_number ? ` · ${esc(c.rc_number)}` : ''}</p><p>Verified vendors · Lagos, Nigeria</p></div></div></footer>`;
}

/** Search engine proof and Google Analytics. Analytics keeps nothing in the browser: every kind of storage is refused before it starts. */
export function seoTags(frame: Frame): string {
  const { seo, analytics_id: id } = frame;
  return (seo?.google ? `<meta name="google-site-verification" content="${esc(seo.google)}">` : '') + (seo?.bing ? `<meta name="msvalidate.01" content="${esc(seo.bing)}">` : '')
    + (id ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(id)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('consent','default',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});gtag('js',new Date());gtag('config','${esc(id)}')</script>` : '');
}
/** The page rules let Google's script in only while an id is set and its switch is on. */
export const withAnalytics = (policy: string, frame: Frame): string => (frame.analytics_id ? policy.replace("script-src 'self'", "script-src 'self' https://www.googletagmanager.com").replace("connect-src 'self'", "connect-src 'self' https://*.google-analytics.com https://*.googletagmanager.com") : policy);
