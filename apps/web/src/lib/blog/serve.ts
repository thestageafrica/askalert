/**
 * The public blog, on the server side. The web app is a static export, so a new post would need a new build. Instead this
 * small function makes the page from the database and keeps it at Cloudflare for 5 minutes, so a visit seldom reaches the database.
 * When the database does not answer, the last good copy is shown.
 *   GET  /blog/                 the list, ?category= ?q= and ?page=  GET  /blog/plug/          Plug Track posts, while Plug is on
 *   GET  /blog/<slug>/          one post                              GET  /blog/preview/?k=    a post that is not out yet, never kept
 *   GET  /blog/latest.json      three posts for the homepage          GET  /blog/sitemap.xml    for search engines
 *   GET  /blog/rss.xml          the newest posts for feed readers     GET  /blog/indexnow.txt   the key Bing asks for, while staff saved one
 *   POST /blog/seen/?post=      adds one to the day's number
 * Nothing here is logged, and no cookie is set or read.
 */
import { publicSite } from '@askalert/core';
import { readFrame, withAnalytics, type Frame } from './frame';
import { categoryName, listPage, messagePage, postPage, rssXml, sitemapXml, type Kind, type PostCard, type PostFull, type Shell } from './pages';

export type BlogEnv = { NEXT_PUBLIC_SUPABASE_URL?: string; NEXT_PUBLIC_SUPABASE_ANON_KEY?: string; NEXT_PUBLIC_SITE_URL?: string; ASSETS?: { fetch: (url: string | Request) => Promise<Response> } };
type List = { on: boolean; plug: boolean; posts: PostCard[]; total?: number; categories?: Kind[] };

const FRESH_SECONDS = 300;
const KEPT_SECONDS = 86_400;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CATEGORY = /^[a-z0-9]+([_-][a-z0-9]+)*$/;
// Files made by a function do not get the rules in public/_headers.
export const SAFE = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com; upgrade-insecure-requests",
};

export const answer = (body: string, type: string, status = 200, cache = 'public, max-age=60') => new Response(body, { status, headers: { ...SAFE, 'content-type': type, 'cache-control': cache } });
export const html = (body: string, status = 200, cache?: string) => answer(body, 'text/html; charset=utf-8', status, cache);

/** Asks the database with the public key. Throws when it does not answer, so that the last good copy is used. */
export async function ask<T>(env: BlogEnv, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` }, body: JSON.stringify(args), signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('blog_read_failed');
  return (res.status === 204 ? null : await res.json()) as T;
}

/** The site's own styles, read from one of its small pages, so the names always match this deploy. */
export async function styles(env: BlogEnv, origin: string): Promise<{ links: string; htmlClass: string }> {
  try {
    const page = await (await env.ASSETS!.fetch(`${origin}/offline/`)).text();
    return { links: [...page.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((m) => m[0]).join(''), htmlClass: /<html\b[^>]*class="([\w\s-]*)"/.exec(page)?.[1] ?? '' };
  } catch {
    return { links: '', htmlClass: '' };
  }
}

export async function shellOf(env: BlogEnv, origin: string, waitUntil: (work: Promise<unknown>) => void): Promise<Shell> {
  const [look, frame] = await Promise.all([styles(env, origin), readFrame(origin, () => ask(env, 'public_site_frame'), waitUntil)]);
  return { site: publicSite(env.NEXT_PUBLIC_SITE_URL), images: `${env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/content-media/`, frame, ...look };
}
/** Lets the analytics script run only on a page that has it. */
export const ruled = (res: Response, frame: Frame): Response => { res.headers.set('content-security-policy', withAnalytics(SAFE['content-security-policy'], frame)); return res; };

export async function handleBlog(request: Request, env: BlogEnv, waitUntil: (work: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(request.url);
  const part = url.pathname.replace(/^\/blog\/?/, '').replace(/\/$/, '');

  if (request.method === 'POST') {
    const slug = url.searchParams.get('post') ?? '';
    if (part !== 'seen' || request.headers.get('origin') !== url.origin || !SLUG.test(slug)) return answer('', 'text/plain', 403, 'no-store');
    await ask(env, 'blog_view', { p_slug: slug }).catch(() => null);
    return new Response(null, { status: 204, headers: { ...SAFE, 'cache-control': 'no-store' } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer('', 'text/plain', 405, 'no-store');
  // One address for each page.
  if (!url.pathname.endsWith('/') && !/\.(json|xml|txt)$/.test(part)) return new Response(null, { status: 301, headers: { location: `${url.pathname}/${url.search}` } });

  const shell = await shellOf(env, url.origin, waitUntil);
  const { site, images, frame } = shell;
  const missing = () => html(messagePage(shell, 'This page is not here', 'The post may have moved, or the address may have a mistake in it.'), 404);
  const broken = () => html(messagePage(shell, 'The blog did not load', 'Please try again in a minute.'), 503, 'no-store');

  if (part === 'preview') {
    try {
      const post = await ask<PostFull | null>(env, 'blog_preview', { p_key: url.searchParams.get('k') ?? '' });
      const page = post ? ruled(html(postPage(shell, post, true), 200, 'no-store'), frame) : html(messagePage(shell, 'This preview has ended', 'Ask the writer for a new link.'), 404, 'no-store');
      page.headers.set('referrer-policy', 'no-referrer');
      page.headers.set('x-robots-tag', 'noindex');
      return page;
    } catch {
      return broken();
    }
  }

  if (part === 'indexnow.txt') return frame.indexnow_key ? answer(frame.indexnow_key, 'text/plain; charset=utf-8') : answer('', 'text/plain', 404);

  const asked = url.searchParams.get('category') ?? '';
  const category = part === 'plug' ? 'plug' : part === '' && asked !== 'plug' && asked.length <= 40 && CATEGORY.test(asked) ? asked : null;
  const words = part === '' ? (url.searchParams.get('q') ?? '').replace(/[%_\\\s]+/g, ' ').trim().slice(0, 60).trim() : '';
  const page = Math.min(Math.max(Math.trunc(Number(url.searchParams.get('page')) || 1), 1), 50);
  const make = async (): Promise<Response> => {
    if (part === 'latest.json') {
      const list = await ask<List>(env, 'blog_list', { p_category: null, p_page: 1, p_query: null });
      // `on` tells the site's menu whether to show Blog; nothing is listed while the blog is off.
      if (!list.on) return answer(JSON.stringify({ on: false, posts: [] }), 'application/json');
      const top = [...list.posts].sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, 3);
      return answer(JSON.stringify({ on: true, posts: top.map((post) => ({ slug: post.slug, title: post.title, category: post.category, category_name: categoryName(post), minutes: post.minutes, cover: `${images}${post.cover}`, alt: post.cover_alt })) }), 'application/json');
    }
    if (part === 'rss.xml') {
      const list = await ask<List>(env, 'blog_list', { p_category: null, p_page: 1, p_query: null });
      return list.on ? answer(rssXml(shell, list.posts), 'application/rss+xml; charset=utf-8') : missing();
    }
    if (part === 'sitemap.xml') return answer(sitemapXml(site, await ask<{ slug: string; updated_at: string }[]>(env, 'blog_sitemap')), 'application/xml');
    if (part === '' || part === 'plug') {
      const list = await ask<List>(env, 'blog_list', { p_category: category, p_page: page, p_query: words || null });
      const kinds = list.categories ?? [];
      if (!list.on || (part === 'plug' && !list.plug) || (category && category !== 'plug' && !kinds.some((kind) => kind.slug === category))) return missing();
      return ruled(html(listPage(shell, { posts: list.posts.slice(0, 12), total: list.total ?? list.posts.length, kinds, category, page, query: words })), frame);
    }
    if (!SLUG.test(part) || part.length > 80) return missing();
    const post = await ask<PostFull | null>(env, 'blog_post', { p_slug: part });
    if (post) return ruled(html(postPage(shell, post, false)), frame);
    const now = await ask<string | null>(env, 'blog_moved', { p_slug: part }).catch(() => null);
    return now && SLUG.test(now) ? new Response(null, { status: 301, headers: { location: `/blog/${now}/` } }) : missing();
  };

  // The style names are part of the key, so a new deploy never shows an old page without its styles.
  const query = [category ? `c=${category}` : '', words ? `q=${encodeURIComponent(words.toLowerCase())}` : '', page > 1 ? `p=${page}` : '', `s=${/\/([\w-]+)\.css/.exec(shell.links)?.[1] ?? ''}`].filter(Boolean).join('&');
  const key = `${url.origin}/blog/${part.slice(0, 90)}?${query}`;
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const kept = await cache?.match(key);
  const age = kept ? (Date.now() - Number(kept.headers.get('x-made-at') ?? 0)) / 1000 : Infinity;
  const show = (copy: Response) => { const out = new Response(copy.body, copy); out.headers.set('cache-control', 'public, max-age=60'); out.headers.delete('x-made-at'); return out; };
  if (kept && age < FRESH_SECONDS) return show(kept);
  try {
    const made = await make();
    if (cache) {
      const copy = new Response(made.clone().body, made);
      copy.headers.set('x-made-at', String(frame.at || Date.now()));
      copy.headers.set('cache-control', `public, max-age=${KEPT_SECONDS}`);
      waitUntil(cache.put(key, copy));
    }
    return made;
  } catch {
    return kept ? show(kept) : part === 'latest.json' ? answer('{"on":false,"posts":[]}', 'application/json', 200, 'no-store') : broken();
  }
}
