/**
 * The SEO words of the static public pages (Admin, Website, SEO). The pages are built once, so their titles are fixed in the files.
 * While site_seo_enabled is on, this small function reads the file, swaps the title, the description and the share picture for what
 * staff saved, and adds the search engines' proof and analytics. Anything that goes wrong gives the file as it is.
 * React reads the same words again from the data at the end of the file, so they are changed there too.
 *   GET /seo/health.json   what each page really says now, for the SEO page in Admin
 */
import { publicSite } from '@askalert/core';
import { readFrame, seoTags, withAnalytics, type Frame } from '../blog/frame';
import { answer, ask, type BlogEnv } from '../blog/serve';
import { escapeRich as esc } from '../../../../../packages/core/src/rich-text';

export const SITE_PAGES = { home: '/', how_it_works: '/how-it-works/', plans: '/plans/', contact: '/contact/' } as const;
export type SitePage = keyof typeof SITE_PAGES;
type Wait = (work: Promise<unknown>) => void;
/** The rules of public/_headers, for the answers this function changes. A test keeps the two the same. */
export const SITE_RULES: Record<string, string> = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
  'content-security-policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self' https://wa.me; img-src 'self' data: blob: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com https://challenges.cloudflare.com; frame-src 'self' https://challenges.cloudflare.com; worker-src 'self' blob:; connect-src 'self' https: wss: https://cloudflareinsights.com; manifest-src 'self'; upgrade-insecure-requests",
};

const plain = (value: string) => value.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tag = (page: string, name: string) => plain(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(page)?.[1] ?? '');
/** As the words stand in the data at the end of the file: JSON inside a JSON string. */
const inData = (value: string) => JSON.stringify(JSON.stringify(value).slice(1, -1)).slice(1, -1).replace(/</g, '\\\\u003c');

export function rewrite(page: string, key: SitePage, frame: Frame, images: string): string {
  const own = frame.seo?.pages[key];
  let out = page;
  const swap = (names: string[], next: string, title = false) => {
    for (const was of new Set([title ? plain(/<title>([^<]*)<\/title>/.exec(page)?.[1] ?? '') : '', ...names.map((name) => tag(page, name))].filter(Boolean))) {
      out = out.replaceAll(`content="${esc(was).replace(/&#39;/g, '&#x27;')}"`, () => `content="${esc(next)}"`).replaceAll(`\\"content\\":\\"${inData(was)}\\"`, () => `\\"content\\":\\"${inData(next)}\\"`);
      if (title) out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(next)}</title>`).replaceAll(`\\"title\\",\\"0\\",{\\"children\\":\\"${inData(was)}\\"`, () => `\\"title\\",\\"0\\",{\\"children\\":\\"${inData(next)}\\"`);
    }
  };
  if (frame.seo) {
    // A page's own title is used as it is typed on the homepage, and inside the pattern elsewhere.
    if (own?.title) swap(['og:title', 'twitter:title'], key === 'home' ? own.title : frame.seo.title_template.replace('%s', () => own.title!), true);
    const description = own?.description || (key === 'home' ? frame.seo.description : '');
    if (description) swap(['description', 'og:description', 'twitter:description'], description);
    const picture = own?.share_image || frame.seo.share_image;
    if (picture) swap(['og:image', 'twitter:image'], images + picture);
  }
  const tags = seoTags(frame);
  return tags ? out.replace('</head>', () => `${tags}</head>`) : out;
}

const frameOf = (env: BlogEnv, origin: string, waitUntil: Wait) => readFrame(origin, () => ask(env, 'public_site_frame'), waitUntil);
const imagesOf = (env: BlogEnv) => `${env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/content-media/`;

export async function handlePage(key: SitePage, request: Request, env: BlogEnv, waitUntil: Wait): Promise<Response> {
  const file = () => env.ASSETS!.fetch(request);
  if (request.method !== 'GET' && request.method !== 'HEAD') return file();
  try {
    const url = new URL(request.url);
    // The database has a moment to answer, and the page never waits longer for it.
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500));
    const frame = await Promise.race([frameOf(env, url.origin, waitUntil), late]);
    if (!frame || (!frame.seo && !frame.analytics_id)) return await file();
    const was = await env.ASSETS!.fetch(`${url.origin}${SITE_PAGES[key]}`);
    if (was.status !== 200 || !(was.headers.get('content-type') ?? '').includes('text/html')) return await file();
    const headers = new Headers(was.headers);
    for (const name of ['etag', 'last-modified', 'content-length', 'content-encoding']) headers.delete(name);
    for (const [name, value] of Object.entries(SITE_RULES)) headers.set(name, value);
    headers.set('content-security-policy', withAnalytics(SITE_RULES['content-security-policy']!, frame));
    headers.set('cache-control', 'public, max-age=0, must-revalidate');
    return new Response(rewrite(await was.text(), key, frame, imagesOf(env)), { headers });
  } catch {
    return file();
  }
}

/** Reads the real pages, as a search engine would get them. Everything in it is public already. */
export async function handleHealth(request: Request, env: BlogEnv, waitUntil: Wait): Promise<Response> {
  const { origin } = new URL(request.url);
  const site = publicSite(env.NEXT_PUBLIC_SITE_URL);
  const frame = await frameOf(env, origin, waitUntil);
  const file = async (path: string) => { const res = await env.ASSETS!.fetch(`${origin}${path}`).catch(() => null); return res?.ok ? res.text() : ''; };
  const map = await file('/sitemap.xml');
  const pages = await Promise.all((Object.keys(SITE_PAGES) as SitePage[]).map(async (key) => {
    const text = rewrite(await file(SITE_PAGES[key]), key, frame, imagesOf(env));
    const canonical = plain(/<link rel="canonical" href="([^"]*)"/.exec(text)?.[1] ?? '');
    return { key, path: SITE_PAGES[key], title: plain(/<title>([^<]*)<\/title>/.exec(text)?.[1] ?? ''), description: tag(text, 'description'), image: tag(text, 'og:image'), canonical, noindex: /noindex/.test(tag(text, 'robots')), in_sitemap: map.includes(`<loc>${site}${SITE_PAGES[key]}</loc>`), pages_dev: /\.pages\.dev/.test(text) };
  }));
  const res = answer(JSON.stringify({ site, setting_ok: !/pages\.dev/.test(env.NEXT_PUBLIC_SITE_URL ?? ''), sitemap: map !== '', sitemap_pages_dev: /\.pages\.dev/.test(map), blog: frame.menu.blog, pages }), 'application/json', 200, 'no-store');
  res.headers.set('access-control-allow-origin', '*');
  return res;
}
