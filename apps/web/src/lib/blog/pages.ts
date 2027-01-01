/** The HTML of the public blog. Every value is escaped, and a post's text goes through the one safe renderer. Plain links, almost no script. */
import { escapeRich as esc, renderRich } from '../../../../../packages/core/src/rich-text';
import { FRAME_SCRIPT, footerHtml, headerHtml, seoTags, type Frame } from './frame';

export type PostCard = { slug: string; title: string; excerpt: string; category: string; category_name?: string; cover: string; cover_alt: string; minutes: number; featured: boolean; published_at: string | null };
export type PostFull = PostCard & { body: string; tags: string[]; byline: string; seo_title: string; seo_description: string; share_image: string; updated_at: string; canonical?: string; noindex?: boolean; related: PostCard[] };
export type Kind = { slug: string; name: string };
export type Shell = { site: string; images: string; links: string; htmlClass: string; frame: Frame };

const NAMES: Record<string, string> = { news: 'News', tips: 'Tips', vendor_stories: 'Vendor stories', plug: 'Plug Track' };
/** The name staff gave the category. The fixed names are for a database from before migration 559. */
export const categoryName = (post: { category: string; category_name?: string }): string => post.category_name ?? NAMES[post.category] ?? 'News';
const LOOKS: Record<string, string> = { news: 'bg-success/15 text-foreground', tips: 'bg-chart-2/15 text-foreground', vendor_stories: 'bg-card-muted text-foreground', plug: 'bg-orange-500/20 text-foreground' };
/** The pill on a card. */
export const categoryLook = (slug: string): string => LOOKS[slug] ?? 'bg-orange-500/12 text-foreground';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const LIFT = 'border border-border/70 bg-card shadow-sm transition hover:-translate-y-1 hover:shadow-[0_24px_50px_-24px_var(--glow-orange-strong)]';
const WRAP = 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8';
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
const json = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
const address = (category: string | null, page = 1, query = '') => {
  const asked = [category && category !== 'plug' ? `category=${encodeURIComponent(category)}` : '', query ? `q=${encodeURIComponent(query)}` : '', page > 1 ? `page=${page}` : ''].filter(Boolean).join('&');
  return `/blog/${category === 'plug' ? 'plug/' : ''}${asked ? `?${asked}` : ''}`;
};

/** The navy band at the top of every page that is not the homepage, as on How it works. */
export const band = (inside: string, tall = false): string => `<section class="relative overflow-hidden bg-navy-950 text-surface ${tall ? 'pb-32 pt-12 sm:pb-44 sm:pt-16' : 'pb-14 pt-12 sm:pb-20 sm:pt-16'}"><div aria-hidden="true" class="site-drift-a pointer-events-none absolute inset-0 bg-[radial-gradient(26rem_26rem_at_6%_28%,color-mix(in_srgb,var(--color-orange-500)_24%,transparent),transparent_70%)]"></div><div aria-hidden="true" class="site-drift-b pointer-events-none absolute inset-0 bg-[radial-gradient(24rem_24rem_at_96%_84%,color-mix(in_srgb,var(--chart-2)_28%,transparent),transparent_70%)]"></div><div class="relative ${WRAP}">${inside}</div></section>`;

export type Head = { title: string; description: string; path: string; image?: string; type?: 'website' | 'article'; index?: boolean; data?: object[]; /** Another site had it first. */ canonical?: string; /** A band across the whole width, above the text. */ hero?: string; feed?: boolean };
export function page(shell: Shell, head: Head, main: string): string {
  const url = `${shell.site}${head.path}`;
  const { seo } = shell.frame;
  const image = head.image || (seo?.share_image ? shell.images + seo.share_image : `${shell.site}/og/blog-v2.png`);
  const title = (seo?.title_template ?? '%s | AskAlert').replace('%s', () => head.title);
  const og = { 'og:type': head.type ?? 'website', 'og:site_name': 'AskAlert', 'og:locale': 'en_NG', 'og:title': head.title, 'og:description': head.description, 'og:url': url, 'og:image': image };
  const twitter = { 'twitter:card': 'summary_large_image', 'twitter:title': head.title, 'twitter:description': head.description, 'twitter:image': image };
  return `<!doctype html><html lang="en" class="${esc(shell.htmlClass)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>`
    + `<meta name="description" content="${esc(head.description)}">${head.index === false ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(head.canonical || url)}">`}${head.feed ? '<link rel="alternate" type="application/rss+xml" title="AskAlert blog" href="/blog/rss.xml">' : ''}${seoTags(shell.frame)}`
    + Object.entries(og).map(([name, value]) => `<meta property="${name}" content="${esc(value)}">`).join('') + Object.entries(twitter).map(([name, value]) => `<meta name="${name}" content="${esc(value)}">`).join('')
    + `<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" href="/icons/icon-192.png" sizes="192x192">${shell.links}`
    + `<script>try{if(localStorage.getItem('askalert-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}</script>${(head.data ?? []).map((one) => `<script type="application/ld+json">${json(one)}</script>`).join('')}</head>`
    + `<body class="min-h-screen bg-background font-sans text-foreground antialiased">${headerHtml(shell.frame, head.path)}<main id="main">${head.hero ?? ''}<div class="${WRAP} pb-20 pt-10 lg:pt-14">${main}</div></main>${footerHtml(shell.frame)}${FRAME_SCRIPT}</body></html>`;
}

const pill = (post: PostCard) => `<span class="inline-flex w-fit rounded-full px-3 py-1 text-xs font-bold ${categoryLook(post.category)}">${esc(categoryName(post))}</span>`;
const meta = (post: PostCard) => [post.published_at ? `<time datetime="${esc(post.published_at)}">${day(post.published_at)}</time>` : '', `${post.minutes} min read`].filter(Boolean).join(' · ');
const image = (shell: Shell, post: PostCard, first: boolean, classes: string) => (post.cover
  ? `<img src="${esc(shell.images + post.cover)}" alt="${esc(post.cover_alt)}" width="1280" height="720" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="w-full bg-card-muted object-cover ${classes}">`
  : `<span class="block w-full bg-navy-950 ${classes}"></span>`);
const ZOOM = 'transition duration-500 group-hover:scale-[1.03]';
const UNDER = 'group-hover:underline group-hover:decoration-orange-500 group-hover:underline-offset-4';
const card = (shell: Shell, post: PostCard, level: 'h2' | 'h3', first = false) => `<li class="min-w-0"><a href="/blog/${esc(post.slug)}/" class="group flex h-full flex-col overflow-hidden rounded-[1.75rem] ${LIFT} ${FOCUS}"><span class="block overflow-hidden">${image(shell, post, first, `aspect-video ${ZOOM}`)}</span><span class="flex flex-1 flex-col p-5 sm:p-6">${pill(post)}`
  + `<${level} class="mt-3 break-words text-lg font-extrabold leading-snug tracking-tight text-foreground ${UNDER}">${esc(post.title)}</${level}><span class="mt-2 line-clamp-2 break-words text-sm text-muted-foreground">${esc(post.excerpt)}</span><span class="mt-auto block pt-4 text-sm text-muted-foreground">${meta(post)}</span></span></a></li>`;
/** The newest or pinned post, wide, on the first page. */
const lead = (shell: Shell, post: PostCard) => `<a href="/blog/${esc(post.slug)}/" class="group grid overflow-hidden rounded-[2rem] lg:grid-cols-[1.25fr_1fr] ${LIFT} ${FOCUS}"><span class="block overflow-hidden">${image(shell, post, true, `aspect-video lg:h-full ${ZOOM}`)}</span><span class="flex flex-col justify-center p-6 sm:p-8 lg:p-10">${pill(post)}`
  + `<h2 class="mt-4 break-words text-2xl font-extrabold leading-tight tracking-tight text-foreground sm:text-3xl ${UNDER}">${esc(post.title)}</h2><span class="mt-3 line-clamp-3 break-words text-muted-foreground">${esc(post.excerpt)}</span><span class="mt-5 block text-sm text-muted-foreground">${meta(post)}</span></span></a>`;
const GRID = 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3';

export type ListView = { posts: PostCard[]; total: number; kinds: Kind[]; category: string | null; page: number; query: string };
export function listPage(shell: Shell, view: ListView): string {
  const { category, query } = view;
  const own = !category && !query ? shell.frame.seo?.pages.blog : undefined;
  const name = view.kinds.find((kind) => kind.slug === category)?.name ?? (category ? categoryName({ category }) : '');
  const title = query ? `Posts about “${query}”` : category === 'plug' ? 'Plug Track posts' : name || 'Latest from AskAlert';
  const description = own?.description || (category === 'plug' ? 'How Plug Track works, and what is new in it.' : category ? `${name} from AskAlert in Lagos, Nigeria.` : 'News, tips and vendor stories from AskAlert in Lagos, Nigeria.');
  const pages = Math.min(Math.max(Math.ceil(view.total / 12), 1), 50);
  const tab = (slug: string | null, words: string) => `<li class="shrink-0"><a href="${esc(address(slug, 1, query))}"${slug === category ? ' aria-current="page"' : ''} class="inline-flex min-h-11 items-center rounded-full border px-5 text-sm font-bold transition ${FOCUS} ${slug === category ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground hover:border-orange-500'}">${esc(words)}</a></li>`;
  const go = (to: number, words: string, label: string) => `<a href="${esc(address(category, to, query))}" aria-label="${label}"${to === view.page ? ' aria-current="page"' : ''} class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-4 text-sm font-bold ${FOCUS} ${to === view.page ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border text-foreground hover:border-orange-500'}">${words}</a>`;
  // The first, the last, and the ones around this one.
  const numbers = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - view.page) <= 1);
  const wide = view.page === 1 && !category && !query && view.posts.length > 2 ? view.posts[0] : undefined;
  const rest = wide ? view.posts.slice(1) : view.posts;
  const seoTitle = own?.title || title;
  const hero = band(`<p class="text-xs font-extrabold uppercase tracking-[0.2em] text-orange-400">The AskAlert blog</p><h1 class="mt-3 max-w-3xl text-balance break-words text-4xl font-extrabold tracking-tight sm:text-5xl">${esc(title)}</h1><p class="mt-4 max-w-xl text-lg text-surface/80">${esc(query ? (view.total === 1 ? '1 post found.' : `${view.total} posts found.`) : category ? description : 'News, tips and vendor stories from AskAlert in Lagos, Nigeria.')}</p>`
    + `<form action="/blog/" method="get" role="search" class="mt-8 flex max-w-xl items-center gap-2 rounded-full border border-surface/20 bg-surface/10 p-1.5 pl-5 backdrop-blur focus-within:border-orange-400"><label for="q" class="sr-only">Search the blog</label><input id="q" name="q" type="search" maxlength="60" value="${esc(query)}" placeholder="Search the blog" class="min-h-11 min-w-0 flex-1 bg-transparent text-base text-surface placeholder:text-surface/60 focus:outline-none"><button class="inline-flex min-h-11 shrink-0 items-center rounded-full bg-orange-500 px-6 text-sm font-extrabold text-navy-900 hover:bg-orange-400 ${FOCUS}">Search</button></form>`);
  return page(shell, { title: view.page > 1 ? `${seoTitle}, page ${view.page}` : seoTitle, description, path: address(category, view.page, query), index: view.posts.length > 0 && !query, hero, feed: true, ...(own?.share_image ? { image: shell.images + own.share_image } : {}), ...(query ? {} : { data: [crumbs(shell, category ? [[name || title, address(category)]] : [])] }) },
    (view.kinds.length > 1 ? `<nav aria-label="Categories"><ul class="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">${tab(null, 'All')}${view.kinds.map((kind) => tab(kind.slug, kind.name)).join('')}</ul></nav>` : '')
    + (wide ? `<div class="mt-8">${lead(shell, wide)}</div>` : '')
    + (rest.length ? `<ul class="mt-8 ${GRID}">${rest.map((post, i) => card(shell, post, 'h2', i === 0 && !wide)).join('')}</ul>`
      : `<div class="mt-8 rounded-[1.75rem] border border-border bg-card p-8 text-center"><p class="text-lg font-extrabold text-foreground">${query ? 'No post has those words.' : 'There are no posts here yet.'}</p>${query || category ? `<p class="mt-4"><a href="/blog/" class="inline-flex min-h-11 items-center rounded-full bg-orange-500 px-6 text-sm font-bold text-navy-900 ${FOCUS}">See all posts</a></p>` : ''}</div>`)
    + (pages > 1 ? `<nav aria-label="Pages" class="mt-12 flex flex-wrap items-center justify-center gap-2">${view.page > 1 ? go(view.page - 1, '← Newer', 'Newer posts') : ''}${numbers.map((n, i) => `${i && n - numbers[i - 1]! > 1 ? '<span aria-hidden="true" class="px-1 text-muted-foreground">…</span>' : ''}${go(n, String(n), `Page ${n}`)}`).join('')}${view.page < pages ? go(view.page + 1, 'Older →', 'Older posts') : ''}</nav>` : ''));
}

const crumbs = (shell: Shell, more: [string, string][]) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: ([['Home', '/'], ['Blog', '/blog/'], ...more] as [string, string][]).map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: shell.site + path })) });
const plain = (markup: string) => markup.replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Gives each heading of the text an address, for the list of contents. */
export function withContents(markup: string): { markup: string; heads: { id: string; words: string }[] } {
  const heads: { id: string; words: string }[] = [];
  const next = markup.replace(/<(h2|h3)>([\s\S]*?)<\/\1>/g, (_all, level: string, inside: string) => {
    const words = plain(inside).trim();
    const base = words.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'part';
    const id = `${base}${heads.some((head) => head.id === base) ? `-${heads.length + 1}` : ''}`;
    heads.push({ id, words });
    return `<${level} id="${id}" class="scroll-mt-24">${inside}</${level}>`;
  });
  return { markup: next, heads };
}

const LONG_MINUTES = 3;
export function postPage(shell: Shell, post: PostFull, preview: boolean): string {
  const url = `${shell.site}/blog/${post.slug}/`;
  const shared = post.share_image || post.cover ? `${shell.images}${post.share_image || post.cover}` : undefined;
  const description = post.seo_description || post.excerpt;
  const published = post.published_at ?? post.updated_at;
  const words = encodeURIComponent(`${post.title} ${url}`);
  const share = [['WhatsApp', `https://wa.me/?text=${words}`], ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`], ['X', `https://x.com/intent/post?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(url)}`], ['LinkedIn', `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`]] as const;
  const button = `inline-flex min-h-11 items-center rounded-full border border-border bg-card px-5 text-sm font-bold text-foreground transition hover:border-orange-500 ${FOCUS}`;
  const data = {
    '@context': 'https://schema.org', '@type': 'Article', headline: post.title, description, image: shared ?? `${shell.site}/og/blog-v2.png`, datePublished: published, dateModified: post.updated_at, author: { '@type': 'Person', name: post.byline || 'AskAlert' }, articleSection: categoryName(post), keywords: post.tags.join(', '),
    publisher: { '@type': 'Organization', name: 'AskAlert', logo: { '@type': 'ImageObject', url: `${shell.site}/icons/icon-512.png` } }, mainEntityOfPage: url,
  };
  const body = withContents(renderRich(post.body, { mode: 'web', siteUrl: shell.site, imageUrl: (path) => shell.images + path }));
  const contents = post.minutes >= LONG_MINUTES && body.heads.length >= 3 ? body.heads.map((head) => `<li><a href="#${head.id}" class="flex min-h-11 items-center rounded text-sm font-semibold text-muted-foreground hover:text-foreground ${FOCUS}">${esc(head.words)}</a></li>`).join('') : '';
  const hero = band(`<div class="mx-auto max-w-3xl"><nav aria-label="Where you are" class="flex flex-wrap items-center gap-2 text-sm font-semibold text-surface/75"><a href="/blog/" class="inline-flex min-h-11 items-center hover:text-surface ${FOCUS}">Blog</a><span aria-hidden="true">›</span><a href="${esc(address(post.category))}" class="inline-flex min-h-11 items-center hover:text-surface ${FOCUS}">${esc(categoryName(post))}</a></nav>`
    + `<h1 class="mt-3 text-balance break-words text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">${esc(post.title)}</h1><p class="mt-5 text-surface/80">By ${esc(post.byline || 'AskAlert')} · <time datetime="${esc(published)}">${day(published)}</time> · ${post.minutes} min read</p></div>`, true);
  return page(shell, { title: post.seo_title || post.title, description, path: `/blog/${post.slug}/`, ...(shared ? { image: shared } : {}), ...(post.canonical ? { canonical: post.canonical } : {}), type: 'article', index: !preview && !post.noindex, hero, feed: true, ...(preview ? {} : { data: [data, crumbs(shell, [[categoryName(post), address(post.category)], [post.title, `/blog/${post.slug}/`]])] }) },
    `<div class="mx-auto -mt-28 max-w-4xl sm:-mt-40">${image(shell, post, true, 'relative aspect-video rounded-[1.75rem] shadow-xl')}</div>${preview ? '<p role="status" class="mx-auto mt-6 max-w-3xl rounded-2xl border border-orange-500 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">This is a preview. The post is not out yet, and this link ends after a few days.</p>' : ''}`
    + `<div class="mx-auto mt-10 ${contents ? 'grid max-w-5xl gap-10 lg:grid-cols-[minmax(0,1fr)_16rem]' : 'max-w-3xl'}"><article class="min-w-0">${contents ? `<details class="mb-8 rounded-2xl border border-border bg-card px-5 lg:hidden"><summary class="flex min-h-14 cursor-pointer items-center text-sm font-extrabold text-foreground ${FOCUS}">In this post</summary><ol class="pb-4">${contents}</ol></details>` : ''}`
    + `<div class="rich text-[1.0625rem] text-foreground">${body.markup}</div>`
    + (post.tags.length ? `<ul aria-label="Tags" class="mt-8 flex flex-wrap gap-2">${post.tags.map((tag) => `<li><a href="${esc(address(null, 1, tag))}" class="inline-flex min-h-11 items-center rounded-full bg-card-muted px-4 text-sm text-foreground hover:underline ${FOCUS}">${esc(tag)}</a></li>`).join('')}</ul>` : '')
    + (preview ? '' : `<section aria-labelledby="share" class="mt-10 border-t border-border pt-6"><h2 id="share" class="text-base font-extrabold">Share this post</h2><p class="mt-3 flex flex-wrap gap-2">${share.map(([name, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="${button}">${name}</a>`).join('')}<button type="button" id="copy" class="${button}">Copy link</button></p></section>`)
    + `</article>${contents ? `<aside class="hidden lg:block"><nav aria-label="In this post" class="sticky top-28 rounded-[1.5rem] border border-border/70 bg-card p-5"><p class="text-xs font-extrabold uppercase tracking-[0.18em] text-orange-text">In this post</p><ol class="mt-2">${contents}</ol></nav></aside>` : ''}</div>`
    + (post.related.length ? `<section aria-labelledby="more" class="mt-16 border-t border-border pt-12"><div class="flex flex-wrap items-end justify-between gap-4"><h2 id="more" class="text-2xl font-extrabold tracking-tight">Read next</h2><a href="/blog/" class="${button}">All posts</a></div><ul class="mt-6 ${GRID}">${post.related.map((next) => card(shell, next, 'h3')).join('')}</ul></section>` : '')
    + (preview ? '' : `<script>(function(){fetch('/blog/seen/?post=${post.slug}',{method:'POST',keepalive:true}).catch(function(){});var b=document.getElementById('copy');b.onclick=function(){navigator.clipboard.writeText(${json({ url })}.url).then(function(){b.textContent='Copied'},function(){b.textContent='Copy the address bar'})}})()</script>`));
}

export const messagePage = (shell: Shell, title: string, words: string): string =>
  page(shell, { title, description: words, path: '/blog/', index: false }, `<div class="mx-auto max-w-xl py-16 text-center"><h1 class="text-3xl font-extrabold text-foreground">${esc(title)}</h1><p class="mt-3 text-muted-foreground">${esc(words)}</p><p class="mt-6"><a href="/" class="inline-flex min-h-11 items-center rounded-full bg-orange-500 px-6 text-sm font-bold text-navy-900 ${FOCUS}">Go to AskAlert</a></p></div>`);

export function sitemapXml(site: string, posts: { slug: string; updated_at: string }[]): string {
  const rows = posts.length ? [{ path: '/blog/', at: posts.map((post) => post.updated_at).sort().at(-1)! }, ...posts.map((post) => ({ path: `/blog/${post.slug}/`, at: post.updated_at }))] : [];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${rows.map((row) => `<url><loc>${esc(site + row.path)}</loc><lastmod>${esc(new Date(row.at).toISOString())}</lastmod></url>`).join('')}</urlset>`;
}

export function rssXml(shell: Shell, posts: PostCard[]): string {
  const rows = posts.map((post) => `<item><title>${esc(post.title)}</title><link>${esc(`${shell.site}/blog/${post.slug}/`)}</link><guid isPermaLink="true">${esc(`${shell.site}/blog/${post.slug}/`)}</guid><description>${esc(post.excerpt)}</description><category>${esc(categoryName(post))}</category>${post.published_at ? `<pubDate>${new Date(post.published_at).toUTCString()}</pubDate>` : ''}</item>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>AskAlert blog</title><link>${esc(shell.site)}/blog/</link><description>News, tips and vendor stories from AskAlert in Lagos, Nigeria.</description><language>en-ng</language><atom:link href="${esc(shell.site)}/blog/rss.xml" rel="self" type="application/rss+xml"/>${rows}</channel></rss>`;
}
