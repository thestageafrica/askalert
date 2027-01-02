/** Scenario 626: posts, the content writer role, and what the public and the apps read (migration 542). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, plugOff, plugOn, service } from '../p45-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Blog: a writer drafts and sends for review, a super admin publishes, Plug Track posts hide while Plug is off, one small read value for each person';
export const ownDatabase = true;

const COVER = `blog/${randomUUID()}.webp`;
const BODY = `Ask three vendors for a price before you agree to anything. ${'It costs nothing and it saves you money. '.repeat(20)}`;
const post = (more = {}) => ({ title: 'Five questions to ask first', excerpt: 'What to ask before you hire someone to mend your AC.', body: BODY, category: 'tips', tags: ['AC', 'home care'], cover: COVER, cover_alt: 'A technician at an AC', byline: 'Ngozi', ...more });
const save = (ctx, who, id, p, auto = false) => rpc(ctx, who, 'select public.admin_post_save($1, $2, $3) as r', [id, JSON.stringify(p), auto]);
const step = (ctx, who, id, action, reason = 'Checked it', at = null) => rpc(ctx, who, 'select public.admin_post_status($1, $2, $3, $4) as r', [id, action, reason, at]);
const anon = (ctx, sql, args = []) => ctx.as({ role: 'anon' }, async (c) => (await c.query(sql, args)).rows[0].r);
const list = async (ctx, category = null) => (await anon(ctx, 'select public.blog_list($1, 1) as r', [category])).posts.map((p) => p.slug);
const turn = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);

export async function setup(ctx) {
  await ctx.admin.query("insert into storage.objects (bucket_id, name) values ('content-media', $1)", [COVER]);
  await turn(ctx, 'blog_enabled', true);
  await plugOff(ctx);
  const made = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_content_writer']) made[role] = await createAdmin(ctx.admin, role);
  return { boss: made.admin_super, writer: made.admin_content_writer, other: await createAdmin(ctx.admin, 'admin_content_writer'), made };
}

export const tests = [
  {
    name: 'a writer drafts and sends for review, cannot publish, and sees only their own posts',
    async run(ctx) {
      const made = await save(ctx, ctx.writer, null, post());
      assert.deepEqual([made.slug, made.status, made.problem], ['five-questions-to-ask-first', 'draft', null]);
      await assert.rejects(step(ctx, ctx.writer, made.id, 'publish'), /not_authorised/);
      await assert.rejects(step(ctx, ctx.writer, made.id, 'schedule', '', new Date(Date.now() + 3600e3).toISOString()), /not_authorised/);
      await assert.rejects(rpc(ctx, ctx.writer, "select public.admin_save_blog_settings(true, 'A reason') as r"), /not_authorised/);
      const again = await save(ctx, ctx.writer, made.id, post({ version: made.version, featured: true, pinned: true }));
      const { featured, pinned } = await row(ctx, 'select featured, pinned from public.posts where id = $1', [made.id]);
      assert.deepEqual([featured, pinned], [false, false], 'only a super admin puts a post on top');
      await step(ctx, ctx.writer, made.id, 'submit');
      await assert.rejects(save(ctx, ctx.writer, made.id, post({ version: again.version + 1 })), /post_locked/);
      assert.deepEqual((await rpc(ctx, ctx.other, 'select public.admin_posts() as r')).rows, []);
      await assert.rejects(rpc(ctx, ctx.other, 'select public.admin_post_open($1) as r', [made.id]), /post_unknown/);
      await assert.rejects(rpc(ctx, ctx.other, 'select public.admin_post_preview($1) as r', [made.id]), /post_unknown/);
      await assert.rejects(anon(ctx, 'select public.admin_posts() as r'), /permission denied/);
      assert.deepEqual(await list(ctx), []);
      const desk = await rpc(ctx, ctx.boss, 'select public.admin_posts() as r');
      assert.deepEqual(desk.counts, { review: 1 });
      await step(ctx, ctx.boss, made.id, 'publish');
      assert.deepEqual(await list(ctx), [made.slug]);
      await assert.rejects(step(ctx, ctx.writer, made.id, 'unpublish'), /not_authorised/);
      await assert.rejects(step(ctx, ctx.boss, made.id, 'unpublish', ''), /note_required/);
      await rpc(ctx, ctx.boss, "select public.admin_save_blog_settings(true, 'We trust them') as r");
      const mine = await save(ctx, ctx.writer, null, post({ title: 'By the writer alone' }));
      assert.equal((await step(ctx, ctx.writer, mine.id, 'publish')).status, 'published');
      await rpc(ctx, ctx.boss, "select public.admin_save_blog_settings(false, 'Back to review') as r");
      const { n } = await row(ctx, "select count(*)::int as n from public.audit_log where table_name = 'posts' and action = 'post_publish'");
      assert.equal(n, 2);
    },
  },
  {
    name: 'a writer is staff with no other door open: every other admin function refuses them',
    async run(ctx) {
      const { rows } = await ctx.admin.query(`select p.oid::regprocedure::text as sig, p.proname, (select coalesce(string_agg('null::' || format_type(t, null), ', ' order by o), '') from unnest(p.proargtypes) with ordinality u(t, o)) as args
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\\_%' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')`);
      const theirs = new Set(['admin_posts', 'admin_post_open', 'admin_post_save', 'admin_post_revision', 'admin_post_status', 'admin_post_preview', 'admin_save_blog_settings', 'admin_list_my_roles', 'admin_posts_trash', 'admin_posts_untrash',
        // Every member of staff: push notices on their own devices, and a bell that answers "not allowed" without the permission.
        'admin_push_save', 'admin_push_remove', 'admin_security_bell']);
      const got = [];
      for (const f of rows) {
        if (theirs.has(f.proname)) continue;
        // These look at the question first, so they get a real one below.
        if (['admin_club_list', 'admin_mail_reach', 'admin_review_vendor'].includes(f.proname)) continue;
        // A refusal is an error. An empty answer gives nothing away either.
        try { const r = await rpc(ctx, ctx.writer, `select to_jsonb(x) as r from public.${f.proname}(${f.args}) x limit 1`); if (r !== null && r !== undefined && JSON.stringify(r) !== '[]' && r !== false) got.push(`${f.sig}: ${JSON.stringify(r).slice(0, 80)}`); } catch (error) { if (!/not_authorised|not_authorized|permission.denied|not authori[sz]ed|forbidden|not_admin|admin_required|admin only|_required/i.test(error.message)) got.push(`${f.sig}: ${error.message}`); }
      }
      assert.deepEqual(got, []);
      assert.deepEqual(await rpc(ctx, ctx.writer, 'select public.admin_security_bell() as r'), { allowed: false });
      await assert.rejects(rpc(ctx, ctx.writer, `select public.admin_mail_reach('{"who":"people","people":["${ctx.boss.userId}"]}', 'account') as r`), /not_authorised/);
      await assert.rejects(rpc(ctx, ctx.writer, "select public.admin_club_list('members', '{}', 10, false) as r"), /not_authorised|permission/);
      for (const action of ['approve', 'reject', 'suspend', 'request_info']) await assert.rejects(rpc(ctx, ctx.writer, 'select to_jsonb(public.admin_review_vendor($1, $2, $3)) as r', [ctx.boss.userId, action, 'A reason']), /not_authorised|not_admin|permission/);
      assert.ok(rows.length > 100);
      assert.deepEqual((await rpc(ctx, ctx.writer, 'select array_agg(role) as r from public.admin_list_my_roles()')), ['admin_content_writer']);
      await assert.rejects(rpc(ctx, ctx.writer, 'select count(*) as r from public.posts'), /permission denied/);
      const own = (name) => rpc(ctx, ctx.writer, 'select public.can_upload_content($1) as r', [name]);
      assert.deepEqual([await own(`blog/${randomUUID()}.webp`), await own(`mail/${randomUUID()}.jpg`), await own(`announcement/${randomUUID()}.webp`)], [true, false, false]);
    },
  },
  {
    name: 'the text is checked before it goes out, and a clash of two editors is caught',
    async run(ctx) {
      const made = await save(ctx, ctx.boss, null, { title: 'Hi' });
      assert.equal(made.problem, 'title_short');
      await assert.rejects(step(ctx, ctx.boss, made.id, 'publish'), /title_short/);
      let version = made.version;
      for (const [more, why] of [[{ cover: '' }, 'cover_needed'], [{ cover: `blog/${randomUUID()}.webp` }, 'cover_needed'], [{ cover_alt: '' }, 'cover_alt_needed'], [{ body: `${BODY} [x](javascript:alert)` }, 'link_invalid'], [{ body: `${BODY} ![x](https://evil.com/a.png)` }, 'image_not_ours'], [{ body: `${BODY} ![](${COVER})` }, 'picture_alt_needed'], [{ title: 'We hold your money' }, 'word_not_allowed']]) {
        const next = await save(ctx, ctx.boss, made.id, post({ ...more, version }));
        version = next.version;
        assert.equal(next.problem, why);
        await assert.rejects(step(ctx, ctx.boss, made.id, 'publish'), new RegExp(why));
      }
      await assert.rejects(save(ctx, ctx.boss, made.id, post({ cover: 'https://evil.com/a.webp', version })), /image_not_ours/);
      await assert.rejects(save(ctx, ctx.boss, made.id, post({ version: version - 1 })), /post_changed/);
      const ok = await save(ctx, ctx.boss, made.id, post({ version, title: 'A good title now', slug: 'my-own-words' }));
      await step(ctx, ctx.boss, made.id, 'publish');
      const later = await save(ctx, ctx.boss, made.id, post({ version: ok.version + 1, title: 'Another title', slug: 'other' }));
      assert.equal(later.slug, 'other', 'a super admin may move a post that was out; the old address leads to it (scenario 644)');
      await assert.rejects(save(ctx, ctx.boss, made.id, post({ version: later.version, cover: '' })), /cover_needed/);
      await assert.rejects(save(ctx, ctx.boss, made.id, post({ version: later.version }), true), /post_locked/);
      await step(ctx, ctx.boss, made.id, 'archive');
    },
  },
  {
    name: 'the last 10 copies are kept, and saving by itself keeps one every 10 minutes at most',
    async run(ctx) {
      let now = await save(ctx, ctx.writer, null, post({ title: 'Copies' }));
      for (let i = 0; i < 13; i += 1) now = await save(ctx, ctx.writer, now.id, post({ title: 'Copies', body: `${BODY} ${i}`, version: now.version }));
      for (let i = 0; i < 3; i += 1) now = await save(ctx, ctx.writer, now.id, post({ title: 'Copies', body: `${BODY} auto ${i}`, version: now.version }), true);
      const open = await rpc(ctx, ctx.writer, 'select public.admin_post_open($1) as r', [now.id]);
      assert.equal(open.revisions.length, 10);
      assert.match((await rpc(ctx, ctx.writer, 'select public.admin_post_revision($1) as r', [open.revisions[0].id])).body, / 11$/);
      await assert.rejects(rpc(ctx, ctx.other, 'select public.admin_post_revision($1) as r', [open.revisions[0].id]), /post_unknown/);
    },
  },
  {
    name: 'a scheduled post comes out at its time, by the job',
    async run(ctx) {
      const made = await save(ctx, ctx.boss, null, post({ title: 'Out tomorrow' }));
      await assert.rejects(step(ctx, ctx.boss, made.id, 'schedule', '', new Date(Date.now() - 1000).toISOString()), /time_invalid/);
      await step(ctx, ctx.boss, made.id, 'schedule', '', new Date(Date.now() + 3600e3).toISOString());
      await service(ctx, 'select public.blog_publish_due() as r');
      assert.ok(!(await list(ctx)).includes(made.slug));
      await ctx.admin.query("update public.posts set publish_at = now() - interval '1 minute' where id = $1", [made.id]);
      assert.equal(await service(ctx, 'select public.blog_publish_due() as r'), 1);
      assert.ok((await list(ctx)).includes(made.slug));
      await assert.rejects(rpc(ctx, ctx.boss, 'select public.blog_publish_due() as r'), /permission denied/);
    },
  },
  {
    name: 'Plug Track posts are nowhere while Plug is off, and nothing is anywhere while the blog is off',
    async run(ctx) {
      const made = await save(ctx, ctx.boss, null, post({ title: 'How to earn credit', category: 'plug' }));
      await step(ctx, ctx.boss, made.id, 'publish');
      const buyer = await person(ctx);
      await ctx.admin.query("update public.profiles set created_at = now() - interval '1 day' where id = $1", [buyer.userId]);
      const seen = async () => [(await list(ctx)).includes(made.slug), (await list(ctx, 'plug')).length > 0, (await anon(ctx, 'select public.blog_post($1) as r', [made.slug])) !== null, (await anon(ctx, 'select public.blog_sitemap() as r')).some((p) => p.slug === made.slug), (await rpc(ctx, buyer, 'select public.my_blog() as r')).plug !== null];
      assert.deepEqual(await seen(), [false, false, false, false, false]);
      await plugOn(ctx);
      assert.deepEqual(await seen(), [true, true, true, true, true]);
      await turn(ctx, 'blog_enabled', false);
      assert.deepEqual(await seen(), [false, false, false, false, false]);
      assert.equal((await rpc(ctx, buyer, 'select public.my_blog() as r')).on, false);
      await turn(ctx, 'blog_enabled', true);
      const full = await anon(ctx, 'select public.blog_post($1) as r', [made.slug]);
      assert.ok(full.related.length >= 1 && full.related.length <= 3);
      assert.ok(!JSON.stringify(full).includes(ctx.boss.userId), 'no staff ID goes out');
      await plugOff(ctx);
    },
  },
  {
    name: 'the dot goes when the page is opened, with one row for a person; views are counted by day only',
    async run(ctx) {
      const buyer = await person(ctx);
      await ctx.admin.query("update public.profiles set created_at = now() - interval '1 day' where id = $1", [buyer.userId]);
      const before = await rpc(ctx, buyer, 'select public.my_blog() as r');
      assert.deepEqual([before.unread, before.posts.length, before.posts[0].new], [true, 2, true]);
      await rpc(ctx, buyer, 'select public.my_blog_seen() as r');
      await rpc(ctx, buyer, 'select public.my_blog_seen() as r');
      assert.equal((await rpc(ctx, buyer, 'select public.my_blog() as r')).unread, false);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.blog_seen where user_id = $1', [buyer.userId])).n, 1);
      const [slug] = await list(ctx);
      await anon(ctx, 'select public.blog_view($1) as r', [slug]);
      await anon(ctx, 'select public.blog_view($1) as r', [slug]);
      await anon(ctx, "select public.blog_view('no-such-post') as r");
      const top = await rpc(ctx, ctx.made.admin_readonly, 'select public.admin_top_posts() as r');
      assert.deepEqual([top.length, top[0].views], [1, 2]);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.post_views')).n, 1);
    },
  },
  {
    name: 'a preview link shows a draft for 7 days, and a new link ends the old one',
    async run(ctx) {
      const made = await save(ctx, ctx.writer, null, post({ title: 'Not out yet' }));
      const see = (key) => anon(ctx, 'select public.blog_preview($1) as r', [key]);
      const { key } = await rpc(ctx, ctx.writer, 'select public.admin_post_preview($1) as r', [made.id]);
      assert.equal((await see(key)).title, 'Not out yet');
      assert.equal(await see('0'.repeat(64)), null);
      const { rows } = await ctx.admin.query('select token_hash from public.post_previews');
      assert.ok(rows.every((r) => r.token_hash !== key), 'the key itself is not kept');
      const next = await rpc(ctx, ctx.writer, 'select public.admin_post_preview($1) as r', [made.id]);
      assert.equal(await see(key), null);
      await ctx.admin.query("update public.post_previews set expires_at = now() - interval '1 second'");
      assert.equal(await see(next.key), null);
      await service(ctx, 'select public.blog_cleanup() as r');
      assert.equal((await row(ctx, 'select count(*)::int as n from public.post_previews')).n, 0);
    },
  },
  {
    name: 'a super admin can invite a writer and change a role to and from writer',
    async run(ctx) {
      const invited = await service(ctx, "select public.staff_invitation_create($1, 'writer626@example.com', 'admin_content_writer', '', $2) as r", [ctx.boss.userId, 'h'.repeat(64)]);
      assert.equal(invited.ok, true, JSON.stringify(invited));
      const role = (to) => service(ctx, 'select public.staff_set_role($1, $2, $3) as r', [ctx.boss.userId, ctx.other.userId, to]);
      assert.equal((await role('admin_support')).ok, true);
      assert.equal((await role('admin_content_writer')).ok, true);
      const staff = await service(ctx, 'select public.staff_list($1) as r', [ctx.boss.userId]);
      assert.equal(staff.find((s) => s.user_id === ctx.other.userId).role, 'admin_content_writer');
      assert.equal((await service(ctx, 'select public.staff_set_active($1, $2, false) as r', [ctx.boss.userId, ctx.other.userId])).ok, true);
      await assert.rejects(rpc(ctx, ctx.other, 'select public.admin_posts() as r'), /not_authorised/);
    },
  },
  {
    name: 'the rollback leaves nothing behind',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000542_blog${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await laterOff(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select count(*)::int as n from pg_class where relname in ('posts', 'post_revisions', 'post_previews', 'post_views', 'blog_seen')")).n, 0);
      assert.equal((await row(ctx, "select count(*)::int as n from public.user_roles where role = 'admin_content_writer'")).n, 0);
      await ctx.admin.query(file('migrations', '.sql'));
      await laterOn(ctx);
    },
  },
];
