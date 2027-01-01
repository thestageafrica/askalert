/** Scenario 644: Trash, categories, moved addresses, search, and the site SEO settings (migration 559). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { service } from '../p45-fixtures.mjs';

export const title = 'Blog manager and SEO: Trash for 30 days, categories that move their posts, old addresses that keep working, search, SEO words behind a switch';
export const ownDatabase = true;

const COVER = `blog/${randomUUID()}.webp`;
const post = (more = {}) => ({ title: 'Five questions to ask first', excerpt: 'What to ask before you hire someone to mend your AC.', body: 'Ask three vendors for a price before you agree to anything. '.repeat(10), category: 'tips', tags: ['AC'], cover: COVER, cover_alt: 'A technician', byline: 'Ngozi', ...more });
const save = (ctx, who, id, p) => rpc(ctx, who, 'select public.admin_post_save($1, $2) as r', [id, JSON.stringify(p)]);
const anon = (ctx, sql, args = []) => ctx.as({ role: 'anon' }, async (c) => (await c.query(sql, args)).rows[0].r);
const list = (ctx, category = null, page = 1, q = null) => anon(ctx, 'select public.blog_list($1, $2, $3) as r', [category, page, q]);
const slugs = (r) => r.posts.map((p) => p.slug);
const turn = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
const out = async (ctx, more) => { const made = await save(ctx, ctx.boss, null, post(more)); await rpc(ctx, ctx.boss, "select public.admin_post_status($1, 'publish', 'Checked it') as r", [made.id]); return made; };
const ids = (ctx, who, fn, list) => rpc(ctx, who, `select public.${fn}($1) as r`, [list]);
const cat = (ctx, who, ...args) => rpc(ctx, who, `select public.admin_blog_category(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args);
const seo = (ctx, who, p) => rpc(ctx, who, 'select public.admin_save_site_seo($1) as r', [JSON.stringify(p)]);

export async function setup(ctx) {
  await ctx.admin.query("insert into storage.objects (bucket_id, name) values ('content-media', $1)", [COVER]);
  await turn(ctx, 'blog_enabled', true);
  return { boss: await createAdmin(ctx.admin, 'admin_super'), writer: await createAdmin(ctx.admin, 'admin_content_writer'), ops: await createAdmin(ctx.admin, 'admin_operations'), look: await createAdmin(ctx.admin, 'admin_readonly') };
}

export const tests = [
  {
    name: 'Trash: gone for readers at once, back as it was, for good only from Trash and only by a super admin, and by itself after 30 days',
    async run(ctx) {
      const [a, b] = [await out(ctx, { title: 'Alpha post title' }), await out(ctx, { title: 'Beta post title' })];
      const draft = await save(ctx, ctx.writer, null, post({ title: 'A writer draft' }));
      await assert.rejects(ids(ctx, ctx.writer, 'admin_posts_trash', [a.id]), /post_unknown/);
      await assert.rejects(ids(ctx, ctx.ops, 'admin_posts_trash', [a.id]), /not_authorised/);
      await assert.rejects(ids(ctx, ctx.boss, 'admin_posts_trash', []), /posts_invalid/);
      await assert.rejects(ids(ctx, ctx.boss, 'admin_posts_purge', [a.id]), /not_in_trash/);
      assert.equal(await ids(ctx, ctx.writer, 'admin_posts_trash', [draft.id]), 1);
      await assert.rejects(ids(ctx, ctx.writer, 'admin_posts_purge', [draft.id]), /not_authorised/);
      assert.equal(await ids(ctx, ctx.boss, 'admin_posts_trash', [a.id, b.id]), 2);
      assert.deepEqual(slugs(await list(ctx)), []);
      await assert.rejects(save(ctx, ctx.boss, a.id, post({ version: 3 })), /post_locked/);
      const desk = await rpc(ctx, ctx.boss, 'select public.admin_posts() as r');
      assert.deepEqual([desk.rows.length, desk.counts.trashed], [0, 3]);
      assert.equal((await rpc(ctx, ctx.boss, "select public.admin_posts('trashed') as r")).rows.length, 3);
      await ids(ctx, ctx.boss, 'admin_posts_untrash', [a.id]);
      assert.deepEqual(slugs(await list(ctx)), ['alpha-post-title'], 'a published post is published again');
      await ids(ctx, ctx.boss, 'admin_posts_purge', [b.id]);
      await ctx.admin.query("update public.posts set trashed_at = now() - interval '31 days' where id = $1", [draft.id]);
      await service(ctx, 'select public.blog_cleanup() as r');
      assert.equal((await row(ctx, 'select count(*)::int as n from public.posts')).n, 1);
      const { n } = await row(ctx, "select count(*)::int as n from public.audit_log where action in ('post_trashed', 'post_untrashed', 'post_deleted')");
      assert.equal(n, 6);
    },
  },
  {
    name: 'categories: add, rename, order; one with posts asks where they go; Plug Track stays',
    async run(ctx) {
      await assert.rejects(cat(ctx, ctx.writer, 'add', null, 'Guides'), /not_authorised/);
      await cat(ctx, ctx.boss, 'add', null, 'Home guides');
      await assert.rejects(cat(ctx, ctx.boss, 'add', null, 'home GUIDES'), /category_taken/);
      await assert.rejects(cat(ctx, ctx.boss, 'add', null, '<b>'), /category_name_invalid/);
      const made = await out(ctx, { title: 'A guide to power', category: 'home-guides' });
      await cat(ctx, ctx.boss, 'rename', 'home-guides', 'Guides');
      const seen = await list(ctx, 'home-guides');
      assert.deepEqual([slugs(seen), seen.posts[0].category_name, seen.total], [[made.slug], 'Guides', 1]);
      assert.deepEqual(seen.categories.map((c) => c.slug), ['tips', 'home-guides'], 'only those with posts');
      await rpc(ctx, ctx.boss, "select public.admin_blog_category('order', p_order => $1) as r", [['home-guides', 'tips', 'news', 'vendor_stories', 'plug']]);
      assert.equal((await list(ctx)).categories[0].slug, 'home-guides');
      await assert.rejects(rpc(ctx, ctx.boss, "select public.admin_blog_category('order', p_order => $1) as r", [['tips']]), /category_invalid/);
      await assert.rejects(cat(ctx, ctx.boss, 'delete', 'plug'), /category_needed/);
      await assert.rejects(cat(ctx, ctx.boss, 'delete', 'home-guides'), /category_in_use/);
      await cat(ctx, ctx.boss, 'delete', 'home-guides', null, 'news');
      assert.deepEqual(slugs(await list(ctx, 'news')), [made.slug]);
      await assert.rejects(save(ctx, ctx.boss, null, post({ category: 'home-guides' })), /category_invalid/);
    },
  },
  {
    name: 'a moved post: the old address leads to the new one, nobody else can take it, and a saved copy never moves it by itself',
    async run(ctx) {
      const made = await out(ctx, { title: 'How to pick a plumber' });
      const version = async () => (await row(ctx, 'select version from public.posts where id = $1', [made.id])).version;
      await rpc(ctx, ctx.boss, 'select public.admin_post_save($1, $2) as r', [made.id, JSON.stringify(post({ title: 'How to pick a plumber', slug: 'choose-a-plumber', version: await version() }))]);
      assert.equal(await anon(ctx, "select public.blog_moved('how-to-pick-a-plumber') as r"), 'choose-a-plumber');
      assert.equal(await anon(ctx, "select public.blog_moved('not-a-post') as r"), null);
      assert.notEqual((await save(ctx, ctx.boss, null, post({ title: 'How to pick a plumber' }))).slug, 'how-to-pick-a-plumber');
      await rpc(ctx, ctx.boss, 'select public.admin_post_save($1, $2) as r', [made.id, JSON.stringify(post({ title: 'How to pick a plumber', slug: 'how-to-pick-a-plumber', version: await version() }))]);
      assert.equal(await anon(ctx, "select public.blog_moved('choose-a-plumber') as r"), 'how-to-pick-a-plumber', 'back again, without a loop');
      assert.equal(await anon(ctx, "select public.blog_moved('how-to-pick-a-plumber') as r"), null);
      await assert.rejects(rpc(ctx, ctx.boss, 'select public.admin_post_save($1, $2) as r', [made.id, JSON.stringify(post({ canonical: 'http://x.com', version: await version() }))]), /canonical_invalid/);
      await rpc(ctx, ctx.boss, 'select public.admin_post_save($1, $2) as r', [made.id, JSON.stringify(post({ title: 'How to pick a plumber', noindex: true, version: await version() }))]);
      const full = await anon(ctx, "select public.blog_post('how-to-pick-a-plumber') as r");
      assert.deepEqual([full.noindex, full.canonical], [true, '']);
      assert.ok(!(await anon(ctx, 'select public.blog_sitemap() as r')).some((p) => p.slug === 'how-to-pick-a-plumber'));
    },
  },
  {
    name: 'search finds words in the title, tags and text, and treats signs as plain text',
    async run(ctx) {
      assert.deepEqual(slugs(await list(ctx, null, 1, 'PLUMBER')), ['how-to-pick-a-plumber']);
      assert.ok((await list(ctx, null, 1, 'three vendors')).total >= 3);
      assert.deepEqual(slugs(await list(ctx, null, 1, 'nothing like this')), []);
      assert.equal((await list(ctx, null, 1, '%')).total, (await list(ctx)).total, 'a percent sign is not a wildcard, and alone it asks for nothing');
      await turn(ctx, 'blog_enabled', false);
      const off = await list(ctx, null, 1, 'plumber');
      assert.deepEqual([off.on, off.total, off.posts, off.categories], [false, 0, [], []]);
      await turn(ctx, 'blog_enabled', true);
    },
  },
  {
    name: 'site SEO: roles, checks, the audit log, and nothing public until a super admin turns it on',
    async run(ctx) {
      await assert.rejects(seo(ctx, ctx.look, { description: 'x' }), /not_authorised/);
      await assert.rejects(rpc(ctx, ctx.writer, 'select public.admin_site_seo() as r'), /not_authorised/);
      assert.equal((await rpc(ctx, ctx.look, 'select public.admin_site_seo() as r')).can_edit, false);
      for (const bad of [{ title_template: 'AskAlert' }, { nick: 'x' }, { analytics_id: 'UA-1' }, { google_verification: '"><script>' }, { indexnow_key: 'x' }, { pages: { terms: { title: 'x' } } }, { pages: { home: { body: 'x' } } }, { pages: { home: { title: 'x'.repeat(101) } } }]) await assert.rejects(seo(ctx, ctx.ops, bad), /seo_invalid/, JSON.stringify(bad));
      await assert.rejects(seo(ctx, ctx.ops, { description: 'We hold your money' }), /word_not_allowed/);
      await seo(ctx, ctx.ops, { pages: { home: { title: 'Find vendors in Lagos' }, plans: { title: '' } }, google_verification: 'abc_123', analytics_id: 'G-ABC1234567', indexnow_key: 'a1b2c3d4e5' });
      assert.equal((await seo(ctx, ctx.ops, { google_verification: 'abc_123' })).changed, false);
      let frame = await anon(ctx, 'select public.public_site_frame() as r');
      assert.deepEqual([frame.seo, frame.analytics_id, frame.menu.blog, frame.menu.import], [null, '', true, false]);
      await turn(ctx, 'site_seo_enabled', true);
      await turn(ctx, 'site_analytics_enabled', true);
      frame = await anon(ctx, 'select public.public_site_frame() as r');
      assert.deepEqual([frame.seo.pages, frame.seo.google, frame.analytics_id], [{ home: { title: 'Find vendors in Lagos' } }, 'abc_123', 'G-ABC1234567']);
      assert.ok(!JSON.stringify(frame).includes('updated_by'));
      assert.deepEqual((await row(ctx, "select payload -> 'fields' as f from public.audit_log where action = 'site_seo_changed'")).f, ['analytics_id', 'google_verification', 'indexnow_key', 'pages']);
    },
  },
  {
    name: 'IndexNow: with a key, a new, moved or removed address waits once; only the server reads the list',
    async run(ctx) {
      await ctx.admin.query('delete from public.index_pings');
      const made = await out(ctx, { title: 'Told to Bing at once' });
      await ids(ctx, ctx.boss, 'admin_posts_trash', [made.id]);
      await assert.rejects(anon(ctx, 'select public.index_ping_claim(5) as r'), /permission denied/);
      const due = await service(ctx, 'select public.index_ping_claim(50) as r');
      assert.deepEqual([due.key, due.paths], ['a1b2c3d4e5', ['/blog/told-to-bing-at-once/']]);
      assert.deepEqual((await service(ctx, 'select public.index_ping_claim(50) as r')).paths, [], 'not twice');
      await service(ctx, 'select public.index_ping_done($1) as r', [due.ids]);
      await seo(ctx, ctx.ops, { indexnow_key: '' });
      await out(ctx, { title: 'Nobody is told now' });
      assert.equal((await row(ctx, 'select count(*)::int as n from public.index_pings')).n, 0);
    },
  },
  {
    name: 'the rollback keeps the posts, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000559_blog_manager_and_seo${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await cat(ctx, ctx.boss, 'add', null, 'Extra one');
      await save(ctx, ctx.boss, null, post({ title: 'In a newer category', category: 'extra-one' }));
      const n = (await row(ctx, 'select count(*)::int as n from public.posts')).n;
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.deepEqual(await row(ctx, "select count(*)::int as n, count(*) filter (where category = 'news' and title = 'In a newer category')::int as news from public.posts"), { n, news: 1 });
      assert.ok((await anon(ctx, 'select public.blog_list(null, 1) as r')).posts.length > 0);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok((await list(ctx)).total > 0);
    },
  },
];
