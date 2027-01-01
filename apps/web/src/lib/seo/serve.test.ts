import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAIN, type Frame } from '../blog/frame';
import type { BlogEnv } from '../blog/serve';
import { SITE_RULES, handleHealth, handlePage, rewrite } from './serve';

const SITE = 'https://www.askalert.com';
const data = (title: string, words: string) => `self.__next_f.push([1,"c:{\\"metadata\\":[[\\"$\\",\\"title\\",\\"0\\",{\\"children\\":\\"${title}\\"}],[\\"$\\",\\"meta\\",\\"1\\",{\\"name\\":\\"description\\",\\"content\\":\\"${words}\\"}]]}"])`;
const PAGE = `<html><head><title>Plans | AskAlert</title><meta name="description" content="Prices &amp; more"/><link rel="canonical" href="${SITE}/plans/"/><meta property="og:title" content="Plans | AskAlert"/><meta property="og:description" content="Monthly prices"/><meta property="og:image" content="${SITE}/og/plans-v2.png"/></head><body><p>Plans | AskAlert</p><script>${data('Plans | AskAlert', 'Prices & more')}</script></body></html>`;
const seo: NonNullable<Frame['seo']> = { title_template: '%s · AskAlert', description: 'Site words', share_image: '', pages: { plans: { title: 'Prices "now" $& </script>', description: 'New words' } }, google: 'g_1', bing: '' };
const frame = (more: Partial<Frame>): Frame => ({ ...PLAIN, ...more });
const env: BlogEnv = { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'k', NEXT_PUBLIC_SITE_URL: SITE, ASSETS: { fetch: async (asked) => { const path = new URL(typeof asked === 'string' ? asked : asked.url).pathname; return path === '/sitemap.xml' ? new Response(`<loc>${SITE}/plans/</loc>`) : new Response(PAGE, { headers: { 'content-type': 'text/html', etag: '"1"' } }); } } };
const answers = (value: unknown, ok = true) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(value), { status: ok ? 200 : 500 }));
const sent = { menu: { blog: false, import: false, export: false }, contact: {}, indexnow_key: '', analytics_id: 'G-ABC1234567', seo };
const get = () => handlePage('plans', new Request(`${SITE}/plans/`), env, () => undefined);
afterEach(() => vi.unstubAllGlobals());

describe('the saved SEO words on the built pages', () => {
  it('changes the words in the head and in the data React reads, and nothing else', () => {
    const html = rewrite(PAGE, 'plans', frame({ seo }), 'https://img/');
    const safe = 'Prices &quot;now&quot; $&amp; &lt;/script&gt; · AskAlert';
    expect(html).toContain(`<title>${safe}</title>`);
    expect(html).toContain(`<meta property="og:title" content="${safe}"/>`);
    expect(html).toContain('<meta property="og:description" content="New words"/>');
    expect(html).toContain('<p>Plans | AskAlert</p>');
    expect(html).toContain('google-site-verification');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    // The data still reads as JavaScript, and holds the new words.
    const pushed: unknown[] = [];
    new Function('self', /<script>([\s\S]*?)<\/script>/.exec(html)![1]!)({ __next_f: { push: (row: unknown[]) => pushed.push(row[1]) } });
    const meta = (JSON.parse(String(pushed[0]).slice(2)) as { metadata: [string, string, string, Record<string, string>][] }).metadata;
    expect([meta[0]![3].children, meta[1]![3].content]).toEqual(['Prices "now" $& </script> · AskAlert', 'New words']);
  });
  it('gives the file as it is while the switches are off, or when the database does not answer', async () => {
    answers({ ...sent, seo: null, analytics_id: '' });
    expect(await (await get()).text()).toBe(PAGE);
    answers(null, false);
    expect((await get()).headers.get('etag')).toBe('"1"');
  });
  it('lets the analytics script in only with an id, and keeps nothing in the browser', async () => {
    answers(sent);
    const res = await get();
    expect(res.headers.get('content-security-policy')).toContain('https://www.googletagmanager.com');
    expect(res.headers.get('etag')).toBeNull();
    expect(await res.text()).toContain("analytics_storage:'denied'");
    answers({ ...sent, analytics_id: '' });
    const quiet = await get();
    expect(quiet.headers.get('content-security-policy')).not.toContain('googletagmanager');
    expect(await quiet.text()).not.toContain('gtag');
  });
  it('keeps the same page rules as the rest of the site', () => {
    const block = readFileSync(new URL('../../../public/_headers', import.meta.url), 'utf8').split(/\r?\n\r?\n/)[0]!;
    const rules = Object.fromEntries(block.split(/\r?\n/).slice(1).map((line) => [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
    expect(SITE_RULES).toEqual(rules);
  });
  it('tells Admin what each page says now', async () => {
    answers(sent);
    const health = (await (await handleHealth(new Request(`${SITE}/seo/health.json`), env, () => undefined)).json()) as { pages: { key: string; title: string; in_sitemap: boolean; canonical: string }[] };
    const plans = health.pages.find((page) => page.key === 'plans')!;
    expect([plans.title, plans.in_sitemap, plans.canonical]).toEqual(['Prices "now" $& </script> · AskAlert', true, `${SITE}/plans/`]);
    expect(health.pages.find((page) => page.key === 'contact')!.in_sitemap).toBe(false);
  });
});
