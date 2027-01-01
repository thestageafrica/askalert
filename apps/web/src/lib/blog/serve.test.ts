import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostFull } from './pages';
import { handleBlog, type BlogEnv } from './serve';

const SITE = 'https://www.askalert.com';
const PIC = 'blog/11111111-1111-4111-8111-111111111111.webp';
const post: PostFull = {
  slug: 'ask-first', title: 'Ask <script>alert(1)</script> first', excerpt: 'What to "ask"', category: 'tips', cover: PIC, cover_alt: '" onerror="alert(1)', minutes: 3, featured: false, published_at: '2026-12-31T08:00:00Z', updated_at: '2026-12-31T09:00:00Z',
  body: '## Start\n\n<img src=x onerror=alert(1)> [bad](javascript:alert(1)) [good](https://example.com/a)\n\n![x](https://evil.test/a.png)', tags: ['</script>'], byline: 'Ngozi', seo_title: '', seo_description: '', share_image: '', related: [],
};
const env: BlogEnv = { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'k', NEXT_PUBLIC_SITE_URL: SITE, ASSETS: { fetch: async () => new Response('<html lang="en" class="font_x"><link rel="stylesheet" href="/_next/static/css/abc123.css" data-precedence="next"/>') } };
const calls: string[] = [];
// The menu and footer are asked for on every page; they have their own checks below.
const asked = () => calls.filter((fn) => fn !== 'public_site_frame');
const kinds = [{ slug: 'tips', name: 'Tips' }, { slug: 'home-guides', name: 'Home <guides>' }];
const frame = { menu: { blog: true, import: true, export: false }, contact: { support_email: 'help@askalert.com', whatsapp: '+2348026047303', instagram: 'javascript:alert(1)' }, indexnow_key: 'a1b2c3d4', analytics_id: '', seo: { title_template: '%s · AskAlert', description: '', share_image: '', pages: { blog: { title: 'Lagos home advice' } }, google: 'proof_1', bing: '' } };
function database(answers: Record<string, unknown>) {
  calls.length = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    const fn = url.split('/').at(-1)!;
    calls.push(fn);
    return fn in answers ? new Response(JSON.stringify(answers[fn])) : new Response('', { status: 500 });
  });
}
const waits: Promise<unknown>[] = [];
const get = (path: string, init: RequestInit = {}) => handleBlog(new Request(`${SITE}${path}`, init), env, (work) => void waits.push(work));
afterEach(() => vi.unstubAllGlobals());

describe('the public blog', () => {
  it('makes a post safe, with its styles, share tags and structured data', async () => {
    database({ blog_post: post });
    const res = await get('/blog/ask-first/');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('/_next/static/css/abc123.css');
    expect(html).toContain('<link rel="canonical" href="https://www.askalert.com/blog/ask-first/">');
    expect(html).toContain(`<meta property="og:image" content="https://db.test/storage/v1/object/public/content-media/${PIC}">`);
    expect(html).not.toMatch(/<script>alert|<img src=x|href="javascript|evil\.test[^)]*"|" onerror="/);
    expect(html.match(/application\/ld\+json/g)).toHaveLength(2);
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as Record<string, unknown>;
    expect([data['@type'], data.headline, data.keywords]).toEqual(['Article', post.title, '</script>']);
    expect(res.headers.get('content-security-policy')).toContain("object-src 'none'");
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('gives a 404 for an unknown post, and for everything while the blog or Plug is off', async () => {
    database({ blog_post: null, blog_list: { on: false, plug: false, posts: [] }, blog_sitemap: [] });
    expect((await get('/blog/none/')).status).toBe(404);
    expect((await get('/blog/')).status).toBe(404);
    expect((await get('/blog/Bad%20Name/')).status).toBe(404);
    expect(await (await get('/blog/latest.json')).json()).toEqual({ on: false, posts: [] });
    expect(await (await get('/blog/sitemap.xml')).text()).not.toContain('<url>');
    database({ blog_list: { on: true, plug: false, posts: [] } });
    expect((await get('/blog/plug/')).status).toBe(404);
    expect(await (await get('/blog/')).text()).not.toContain('Plug Track');
    expect((await get('/blog')).headers.get('location')).toBe('/blog/');
  });

  it('keeps a page for 5 minutes, and shows the last copy when the database does not answer', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', { default: { match: async (key: string) => store.get(key)?.clone(), put: async (key: string, res: Response) => void store.set(key, res) } });
    database({ blog_list: { on: true, plug: true, posts: [post] } });
    await get('/blog/');
    await Promise.all(waits);
    await get('/blog/');
    expect(asked()).toEqual(['blog_list']);
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000 });
    database({});
    const old = await get('/blog/');
    expect([old.status, asked().length]).toEqual([200, 1]);
    expect((await get('/blog/other/')).status).toBe(503);
    vi.useRealTimers();
  });

  it('has the same menu and footer as the site, and the saved SEO words on the blog page', async () => {
    database({ blog_list: { on: true, plug: false, posts: [post], total: 30, categories: kinds }, public_site_frame: frame });
    const html = await (await get('/blog/')).text();
    for (const part of ['href="/import/"', 'id="site-menu"', 'help@askalert.com', '+234 802 604 7303', '<title>Lagos home advice · AskAlert</title>', 'google-site-verification" content="proof_1"', 'Home &lt;guides&gt;', 'aria-label="Page 3"', 'href="/blog/?category=home-guides"', 'name="q"']) expect(html, part).toContain(part);
    expect(html).not.toContain('href="/export/"');
    expect(html).not.toContain('javascript:alert');
    expect(await (await get('/blog/indexnow.txt')).text()).toBe('a1b2c3d4');
  });

  it('searches, keeps search pages out of search engines, and refuses a category that is not there', async () => {
    database({ blog_list: { on: true, plug: false, posts: [], total: 0, categories: kinds } });
    const html = await (await get('/blog/?q=%22%3E%3Cscript%3E')).text();
    expect(html).toContain('No post has those words.');
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).not.toContain('"><script>');
    expect((await get('/blog/?category=nothing')).status).toBe(404);
    expect((await get('/blog/?category=tips')).status).toBe(200);
  });

  it('leads an old address to the new one, and gives a feed', async () => {
    database({ blog_post: null, blog_moved: 'ask-first', blog_list: { on: true, plug: false, posts: [post], total: 1, categories: kinds } });
    const moved = await get('/blog/old-name/');
    expect([moved.status, moved.headers.get('location')]).toEqual([301, '/blog/ask-first/']);
    const feed = await get('/blog/rss.xml');
    expect(feed.headers.get('content-type')).toContain('rss+xml');
    expect(await feed.text()).toContain('<title>Ask &lt;script&gt;');
  });

  it('lists the parts of a long post, and keeps a noindex post out', async () => {
    database({ blog_post: { ...post, noindex: true, canonical: '', minutes: 6, body: '## First part\n\nText\n\n## Second & last\n\nText\n\n## First part\n\nText' } });
    const html = await (await get('/blog/ask-first/')).text();
    for (const part of ['In this post', 'id="first-part"', 'href="#second-last"', 'id="first-part-3"', 'content="noindex"']) expect(html, part).toContain(part);
  });

  it('never keeps a preview, and marks it', async () => {
    database({ blog_preview: post });
    const res = await get('/blog/preview/?k=abc');
    expect([res.headers.get('cache-control'), res.headers.get('x-robots-tag'), res.headers.get('referrer-policy')]).toEqual(['no-store', 'noindex', 'no-referrer']);
    const html = await res.text();
    expect(html).toContain('This is a preview');
    expect(html).not.toContain('/blog/seen/');
  });

  it('counts a view from our own page only', async () => {
    database({ blog_view: null });
    expect((await get('/blog/seen/?post=ask-first', { method: 'POST', headers: { origin: 'https://evil.test' } })).status).toBe(403);
    expect(calls).toEqual([]);
    expect((await get('/blog/seen/?post=ask-first', { method: 'POST', headers: { origin: SITE } })).status).toBe(204);
    expect(calls).toEqual(['blog_view']);
  });
});
