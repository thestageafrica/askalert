/** The HTML of the public blog. Every value is escaped, and a post's text goes through the one safe renderer. Plain links, almost no script. */
import { escapeRich as esc, renderRich } from '../../../../../packages/core/src/rich-text';

export type Category = 'news' | 'tips' | 'vendor_stories' | 'plug';
export type PostCard = { slug: string; title: string; excerpt: string; category: Category; cover: string; cover_alt: string; minutes: number; featured: boolean; published_at: string | null };
export type PostFull = PostCard & { body: string; tags: string[]; byline: string; seo_title: string; seo_description: string; share_image: string; updated_at: string; related: PostCard[] };
export type Shell = { site: string; images: string; links: string; htmlClass: string };

export const CATEGORY_NAME: Record<Category, string> = { news: 'News', tips: 'Tips', vendor_stories: 'Vendor stories', plug: 'Plug Track' };
/** The pill on a card. */
export const CATEGORY_LOOK: Record<Category, string> = { news: 'bg-success/15 text-foreground', tips: 'bg-chart-2/15 text-foreground', vendor_stories: 'bg-card-muted text-foreground', plug: 'bg-orange-500/20 text-foreground' };

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const QUIET = `inline-flex min-h-11 items-center text-sm font-semibold text-surface/80 hover:text-surface ${FOCUS}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
const json = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
const address = (category: Category | null, page = 1) => {
  const query = [category && category !== 'plug' ? `category=${category}` : '', page > 1 ? `page=${page}` : ''].filter(Boolean).join('&');
  return `/blog/${category === 'plug' ? 'plug/' : ''}${query ? `?${query}` : ''}`;
};

export type Head = { title: string; description: string; path: string; image?: string; type?: 'website' | 'article'; index?: boolean; data?: object; /** A band across the whole width, above the text. */ hero?: string };
export function page(shell: Shell, head: Head, main: string): string {
  const url = `${shell.site}${head.path}`;
  const image = head.image || `${shell.site}/og.png`;
  const og = { 'og:type': head.type ?? 'website', 'og:site_name': 'AskAlert', 'og:locale': 'en_NG', 'og:title': head.title, 'og:description': head.description, 'og:url': url, 'og:image': image };
  const twitter = { 'twitter:card': 'summary_large_image', 'twitter:title': head.title, 'twitter:description': head.description, 'twitter:image': image };
  return `<!doctype html><html lang="en" class="${esc(shell.htmlClass)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(head.title)} | AskAlert</title>`
    + `<meta name="description" content="${esc(head.description)}">${head.index === false ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url)}">`}`
    + Object.entries(og).map(([name, value]) => `<meta property="${name}" content="${esc(value)}">`).join('') + Object.entries(twitter).map(([name, value]) => `<meta name="${name}" content="${esc(value)}">`).join('')
    + `<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" href="/icons/icon-192.png" sizes="192x192">${shell.links}`
    + `<script>try{if(localStorage.getItem('askalert-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}</script>${head.data ? `<script type="application/ld+json">${json(head.data)}</script>` : ''}</head>`
    + `<body class="min-h-screen bg-background font-sans text-foreground antialiased"><a href="#main" class="sr-only focus:not-sr-only">Skip to the text</a>`
    + `<header class="sticky top-0 z-40 border-b border-surface/10 bg-navy-950"><div class="mx-auto flex min-h-[4.25rem] w-full max-w-6xl items-center justify-between gap-3 px-4 py-3"><a href="/" class="shrink-0 rounded-full ${FOCUS}"><img src="/brand/askalert-logo-reversed.png" alt="AskAlert" class="h-8 w-auto"></a>`
    + `<nav aria-label="Primary" class="flex items-center gap-4"><a href="/blog/" class="${QUIET}">Blog</a><a href="/plans/" class="hidden sm:inline-flex ${QUIET}">Plans</a><a href="/app/" class="inline-flex min-h-11 items-center rounded-full bg-orange-500 px-5 text-sm font-bold text-navy-900 ${FOCUS}">Open AskAlert</a></nav></div></header>`
    + `<main id="main">${head.hero ?? ''}<div class="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 lg:pt-12">${main}</div></main>`
    + `<footer class="border-t border-border bg-navy-950 text-surface"><div class="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-5 px-4 py-8">${[['/', 'Home'], ['/plans/', 'Plans'], ['/terms/', 'Terms'], ['/privacy/', 'Privacy'], ['/contact/', 'Contact']].map(([href, label]) => `<a href="${href}" class="${QUIET}">${label}</a>`).join('')}<p class="w-full pt-4 text-sm text-surface/60">© 2026 AskAlert Technologies Limited</p></div></footer></body></html>`;
}

const pill = (category: Category) => `<span class="inline-flex rounded-full px-3 py-1 text-xs font-bold ${CATEGORY_LOOK[category]}">${CATEGORY_NAME[category]}</span>`;
const picture = (shell: Shell, post: PostCard, first: boolean) => (post.cover
  ? `<img src="${esc(shell.images + post.cover)}" alt="${esc(post.cover_alt)}" width="1280" height="720" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="aspect-video w-full rounded-3xl bg-card-muted object-cover">`
  : '<span class="block aspect-video w-full rounded-3xl bg-navy-950"></span>');
const card = (shell: Shell, post: PostCard, level: 'h2' | 'h3', first = false) => `<li class="min-w-0"><a href="/blog/${esc(post.slug)}/" class="group block rounded-3xl ${FOCUS}">${picture(shell, post, first)}<span class="mt-3 block">${pill(post.category)}</span>`
  + `<${level} class="mt-2 break-words text-lg font-extrabold leading-snug text-foreground group-hover:underline">${esc(post.title)}</${level}><p class="mt-1 break-words text-sm text-muted-foreground">${esc(post.excerpt)}</p><p class="mt-1 text-sm text-muted-foreground">${post.minutes} min read</p></a></li>`;
const GRID = 'grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3';

export function listPage(shell: Shell, view: { posts: PostCard[]; more: boolean; category: Category | null; page: number; plug: boolean }): string {
  const names: (Category | null)[] = [null, 'news', 'tips', 'vendor_stories', ...(view.plug ? (['plug'] as const) : [])];
  const title = view.category === 'plug' ? 'Plug Track posts' : view.category ? CATEGORY_NAME[view.category] : 'Latest from AskAlert';
  const description = view.category === 'plug' ? 'How Plug Track works, and what is new in it.' : 'News, tips and vendor stories from AskAlert in Lagos.';
  const chip = (name: Category | null) => `<li><a href="${address(name)}"${name === view.category ? ' aria-current="page"' : ''} class="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold ${FOCUS} ${name === view.category ? 'border-orange-500 bg-orange-500/15 text-foreground' : 'border-border text-foreground hover:border-orange-500'}">${name ? CATEGORY_NAME[name] : 'All'}</a></li>`;
  const step = (to: number, words: string) => `<a href="${address(view.category, to)}" class="inline-flex min-h-11 items-center rounded-full border border-border px-5 text-sm font-bold text-foreground ${FOCUS}">${words}</a>`;
  return page(shell, { title: view.page > 1 ? `${title}, page ${view.page}` : title, description, path: address(view.category, view.page), index: view.posts.length > 0 },
    `<h1 class="text-3xl font-extrabold tracking-tight text-foreground lg:text-4xl">${title}</h1><p class="mt-2 text-muted-foreground">${description}</p><nav aria-label="Kinds of post"><ul class="mt-5 flex flex-wrap gap-2">${names.map(chip).join('')}</ul></nav>`
    + (view.posts.length ? `<ul class="mt-8 ${GRID}">${view.posts.map((post, i) => card(shell, post, 'h2', i === 0)).join('')}</ul>` : '<p class="mt-8 rounded-3xl border border-border p-6 text-muted-foreground">There are no posts here yet.</p>')
    + (view.page > 1 || view.more ? `<nav aria-label="Pages" class="mt-10 flex flex-wrap gap-3">${view.page > 1 ? step(view.page - 1, 'Newer posts') : ''}${view.more ? step(view.page + 1, 'Older posts') : ''}</nav>` : ''));
}

export function postPage(shell: Shell, post: PostFull, preview: boolean): string {
  const url = `${shell.site}/blog/${post.slug}/`;
  const image = post.share_image || post.cover ? `${shell.images}${post.share_image || post.cover}` : `${shell.site}/og.png`;
  const description = post.seo_description || post.excerpt;
  const published = post.published_at ?? post.updated_at;
  const words = encodeURIComponent(`${post.title} ${url}`);
  const share = [['WhatsApp', `https://wa.me/?text=${words}`], ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`], ['X', `https://x.com/intent/post?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(url)}`]] as const;
  const button = `inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold text-foreground hover:border-orange-500 ${FOCUS}`;
  const data = {
    '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, description, image, datePublished: published, dateModified: post.updated_at, author: { '@type': 'Person', name: post.byline }, articleSection: CATEGORY_NAME[post.category], keywords: post.tags.join(', '),
    publisher: { '@type': 'Organization', name: 'AskAlert', logo: { '@type': 'ImageObject', url: `${shell.site}/icons/icon-512.png` } }, mainEntityOfPage: url,
  };
  return page(shell, { title: post.seo_title || post.title, description, path: `/blog/${post.slug}/`, image, type: 'article', index: !preview, ...(preview ? {} : { data }) },
    `${preview ? '<p role="status" class="mb-6 rounded-2xl border border-orange-500 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">This is a preview. The post is not out yet, and this link ends after 7 days.</p>' : ''}<article class="mx-auto max-w-3xl">`
    + `<p class="flex flex-wrap items-center gap-3">${pill(post.category)}<a href="${address(post.category === 'plug' ? 'plug' : null)}" class="inline-flex min-h-11 items-center text-sm font-semibold text-orange-text underline underline-offset-2">All posts</a></p>`
    + `<h1 class="mt-3 break-words text-3xl font-extrabold tracking-tight text-foreground lg:text-4xl">${esc(post.title)}</h1><p class="mt-3 text-sm text-muted-foreground">By ${esc(post.byline || 'AskAlert')} · <time datetime="${esc(published)}">${day(published)}</time> · ${post.minutes} min read</p>`
    + `<div class="mt-6">${picture(shell, post, true)}</div><div class="rich mt-6 text-base text-foreground">${renderRich(post.body, { mode: 'web', siteUrl: shell.site, imageUrl: (path) => shell.images + path })}</div>`
    + (post.tags.length ? `<ul aria-label="Tags" class="mt-6 flex flex-wrap gap-2">${post.tags.map((tag) => `<li class="rounded-full bg-card-muted px-3 py-1 text-xs text-foreground">${esc(tag)}</li>`).join('')}</ul>` : '')
    + (preview ? '' : `<section aria-label="Share this post" class="mt-8 border-t border-border pt-6"><h2 class="text-base font-extrabold">Share this post</h2><p class="mt-3 flex flex-wrap gap-2">${share.map(([name, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="${button}">${name}</a>`).join('')}<button type="button" id="copy" class="${button}">Copy link</button></p></section>`)
    + `</article>${post.related.length ? `<section aria-labelledby="more" class="mt-12"><h2 id="more" class="text-xl font-extrabold">Read next</h2><ul class="mt-5 ${GRID}">${post.related.map((next) => card(shell, next, 'h3')).join('')}</ul></section>` : ''}`
    + (preview ? '' : `<script>(function(){fetch('/blog/seen/?post=${post.slug}',{method:'POST',keepalive:true}).catch(function(){});var b=document.getElementById('copy');b.onclick=function(){navigator.clipboard.writeText(${json({ url })}.url).then(function(){b.textContent='Copied'},function(){b.textContent='Copy the address bar'})}})()</script>`));
}

export const messagePage = (shell: Shell, title: string, words: string): string =>
  page(shell, { title, description: words, path: '/blog/', index: false }, `<div class="mx-auto max-w-xl py-16 text-center"><h1 class="text-3xl font-extrabold text-foreground">${esc(title)}</h1><p class="mt-3 text-muted-foreground">${esc(words)}</p><p class="mt-6"><a href="/" class="inline-flex min-h-11 items-center rounded-full bg-orange-500 px-6 text-sm font-bold text-navy-900 ${FOCUS}">Go to AskAlert</a></p></div>`);

export function sitemapXml(site: string, posts: { slug: string; updated_at: string }[]): string {
  const rows = posts.length ? [{ path: '/blog/', at: posts.map((post) => post.updated_at).sort().at(-1)! }, ...posts.map((post) => ({ path: `/blog/${post.slug}/`, at: post.updated_at }))] : [];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${rows.map((row) => `<url><loc>${esc(site + row.path)}</loc><lastmod>${esc(new Date(row.at).toISOString())}</lastmod></url>`).join('')}</urlset>`;
}
