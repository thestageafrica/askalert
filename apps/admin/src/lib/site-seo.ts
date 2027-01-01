/** Admin, Website, SEO (migration 559): what the server gives, and the health list made from the real public pages. */
import { z } from 'zod';
import { publicSite } from '@askalert/core';

export const SEO_PAGES = [
  { key: 'home', label: 'Home', path: '/' }, { key: 'how_it_works', label: 'How it works', path: '/how-it-works/' }, { key: 'plans', label: 'Plans', path: '/plans/' }, { key: 'contact', label: 'Contact', path: '/contact/' }, { key: 'blog', label: 'Blog', path: '/blog/' },
] as const;
export const PUBLIC_SITE = publicSite(process.env.NEXT_PUBLIC_SITE_URL);
const own = z.object({ title: z.string(), description: z.string(), share_image: z.string() }).partial();
export const seoSchema = z.object({
  title_template: z.string(), description: z.string(), share_image: z.string(), pages: z.record(own), google_verification: z.string(), bing_verification: z.string(), analytics_id: z.string(), indexnow_key: z.string(),
  can_edit: z.boolean(), is_super: z.boolean(), on: z.boolean(), analytics_on: z.boolean(), blog_on: z.boolean(),
  posts: z.array(z.object({ id: z.string(), slug: z.string(), title: z.string(), seo_title: z.string(), description: z.string(), image: z.boolean(), noindex: z.boolean() })),
});
export type SiteSeo = z.infer<typeof seoSchema>;
export type SeoDraft = Pick<SiteSeo, 'title_template' | 'description' | 'share_image' | 'pages' | 'google_verification' | 'bing_verification' | 'analytics_id' | 'indexnow_key'>;
export const draftOf = (seo: SiteSeo): SeoDraft => ({ title_template: seo.title_template, description: seo.description, share_image: seo.share_image, pages: seo.pages, google_verification: seo.google_verification, bing_verification: seo.bing_verification, analytics_id: seo.analytics_id, indexnow_key: seo.indexnow_key });
export const healthSchema = z.object({
  site: z.string(), setting_ok: z.boolean(), sitemap: z.boolean(), sitemap_pages_dev: z.boolean(), blog: z.boolean(),
  pages: z.array(z.object({ key: z.string(), path: z.string(), title: z.string(), description: z.string(), image: z.string(), canonical: z.string(), noindex: z.boolean(), in_sitemap: z.boolean(), pages_dev: z.boolean() })),
});
export type SeoHealth = z.infer<typeof healthSchema>;

/** People paste the whole tag Google gives them: only its code is kept. */
export const proofOf = (typed: string): string => /content="([^"]*)"/.exec(typed)?.[1] ?? typed.trim();
export function seoProblem(key: keyof SeoDraft, value: string): string | null {
  if (key === 'title_template' && !value.includes('%s')) return 'Keep %s: the title of each page goes there.';
  if (key === 'google_verification' && !/^[\w=-]{0,100}$/.test(value)) return 'Use the code inside the tag, letters and numbers only.';
  if (key === 'bing_verification' && !/^[A-Za-z0-9]{0,64}$/.test(value)) return 'Use the code inside the tag, letters and numbers only.';
  if (key === 'analytics_id' && value && !/^G-[A-Z0-9]{6,14}$/.test(value)) return 'It looks like G-ABC1234567.';
  if (key === 'indexnow_key' && value && !/^[A-Za-z0-9-]{8,128}$/.test(value)) return 'Use 8 to 128 letters and numbers.';
  return null;
}

export type Finding = { level: 'fix' | 'look'; where: string; words: string };
/** What is wrong now, the important things first. */
export function findings(health: SeoHealth, posts: SiteSeo['posts']): Finding[] {
  const out: Finding[] = [];
  const add = (level: Finding['level'], where: string, words: string) => out.push({ level, where, words });
  if (!health.setting_ok) add('fix', 'Cloudflare', 'NEXT_PUBLIC_SITE_URL still has a pages.dev address. Links use askalert.com anyway, but set it to the real address.');
  if (!health.sitemap) add('fix', 'Sitemap', 'The sitemap did not open.');
  if (health.sitemap_pages_dev) add('fix', 'Sitemap', 'The sitemap has a pages.dev address in it.');
  const rows = [...health.pages.map((page) => ({ where: page.path, title: page.title, description: page.description, image: page.image !== '' })),
    ...posts.filter((post) => !post.noindex).map((post) => ({ where: `/blog/${post.slug}/`, title: `${post.seo_title || post.title} | AskAlert`, description: post.description, image: post.image }))];
  for (const page of health.pages) {
    if (page.noindex) add('fix', page.path, 'This page tells search engines to leave it out.');
    if (!page.in_sitemap) add('fix', page.path, 'This page is missing from the sitemap.');
    if (page.pages_dev) add('fix', page.path, 'A pages.dev address is in this page.');
    if (page.canonical !== `${health.site}${page.path}`) add('fix', page.path, 'Its canonical address is not its own address.');
  }
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (!row.title) add('fix', row.where, 'It has no title.');
    else if (row.title.length > 65) add('look', row.where, `Its title is long (${row.title.length}). Google cuts it at about 60.`);
    if (!row.description) add('fix', row.where, 'It has no description.');
    else if (row.description.length > 165) add('look', row.where, `Its description is long (${row.description.length}). Google cuts it at about 155.`);
    if (!row.image) add('fix', row.where, 'It has no share picture.');
    const twin = seen.get(row.title.toLowerCase());
    if (row.title && twin) add('fix', row.where, `It has the same title as ${twin}.`);
    else seen.set(row.title.toLowerCase(), row.where);
  }
  return out.sort((a, b) => Number(a.level === 'look') - Number(b.level === 'look'));
}
