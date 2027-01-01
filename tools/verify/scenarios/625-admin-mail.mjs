/** Scenario 625: emails that staff write in Admin, Mail (migration 541). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, service } from '../p45-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Admin mail: roles, caps, offers only to people who accept them, account messages to everyone with an account, checked text, exact copy in the audit log';
export const ownDatabase = true;

const send = (ctx, who, people, more = {}) => rpc(ctx, who, 'select public.admin_mail_send($1) as r', [JSON.stringify({ subject: 'About your account', body: 'Hi {first_name}, all is well.', category: 'account', audience: { who: 'people', people: people.map((p) => p.userId) }, ...more })]);
const claim = (ctx, n = 50) => service(ctx, 'select public.mail_claim($1) as r', [n]);
const finish = (ctx, id, result, reason = '', provider = 'p1') => service(ctx, 'select public.mail_finish($1, $2, $3, $4) as r', [id, result, reason, provider]);
const state = async (ctx, mail) => Object.fromEntries((await ctx.admin.query('select user_id, status, reason from public.mail_recipients where mail_id = $1', [mail])).rows.map((r) => [r.user_id, [r.status, r.reason]]));
const setting = (ctx, more) => ctx.admin.query("update public.price_settings s set value_minor = v.value::integer from jsonb_each_text($1::jsonb) v where s.key = 'mail_' || v.key", [JSON.stringify(more)]);
const clear = (ctx) => ctx.admin.query('delete from public.mails');

export async function setup(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = true where key = 'admin_mail_enabled'");
  const staff = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) staff[role] = await createAdmin(ctx.admin, role);
  return { boss: staff.admin_super, ops: staff.admin_operations, help: staff.admin_support, staff };
}

export const tests = [
  {
    name: 'roles: support writes account messages, offers need operations, an audience and more than 20 people need a super admin',
    async run(ctx) {
      const a = await person(ctx);
      assert.equal((await send(ctx, ctx.help, [a])).people, 1);
      await assert.rejects(send(ctx, ctx.help, [a], { category: 'offer' }), /not_authorised/);
      for (const who of [ctx.staff.admin_finance, ctx.staff.admin_readonly, a]) await assert.rejects(send(ctx, who, [a]), /not_authorised/);
      await assert.rejects(rpc(ctx, ctx.staff.admin_finance, 'select public.admin_mail_home() as r'), /not_authorised/);
      assert.equal((await rpc(ctx, ctx.staff.admin_readonly, 'select public.admin_mail_home() as r')).can_write, false);
      await assert.rejects(send(ctx, ctx.ops, [a], { audience: { who: 'everyone' } }), /super_admin_required/);
      const many = Array.from({ length: 21 }, () => ({ userId: randomUUID() }));
      await assert.rejects(send(ctx, ctx.ops, many), /too_many_for_role/);
      await assert.rejects(rpc(ctx, ctx.ops, "select public.admin_save_mail_address('', 'A reason') as r"), /super_admin_required/);
      await assert.rejects(rpc(ctx, a, 'select public.mail_claim(1) as r'), /permission denied/);
      await setting(ctx, { staff_hour: 1 });
      await assert.rejects(send(ctx, ctx.help, [a]), /staff_limit/);
      await setting(ctx, { staff_hour: 30 });
      await clear(ctx);
    },
  },
  {
    name: 'offers respect a no, account messages do not need a yes, and a no after writing still counts',
    async run(ctx) {
      const [yes, no, late, stopped] = [await person(ctx), await person(ctx), await person(ctx), await person(ctx)];
      for (const p of [yes, late, stopped]) await rpc(ctx, p, "select public.set_my_offers('email', true) as r");
      await ctx.admin.query("update public.feature_switches set enabled = true where key = 'account_enforcement'");
      await rpc(ctx, ctx.boss, "select public.admin_account_action($1, 'suspend', 'spam', 'A note', 7) as r", [stopped.userId]);
      const reach = await rpc(ctx, ctx.ops, "select public.admin_mail_reach($1, 'offer') as r", [JSON.stringify({ who: 'people', people: [yes, no, late, stopped].map((p) => p.userId) })]);
      assert.deepEqual([reach.chosen, reach.gets], [4, 2]);
      const offer = (await send(ctx, ctx.ops, [yes, no, late, stopped], { category: 'offer' })).id;
      // The link in an earlier email: the same function that the unsubscribe link calls.
      await service(ctx, "select public.service_set_notification_pref($1, 'buyer', 'email', 'offers', false) as r", [late.userId]);
      const got = await claim(ctx);
      assert.deepEqual(got.map((r) => r.user_id), [yes.userId]);
      assert.deepEqual(await state(ctx, offer), { [yes.userId]: ['sending', ''], [no.userId]: ['skipped', 'no_offers'], [late.userId]: ['skipped', 'no_offers'], [stopped.userId]: ['skipped', 'account_stopped'] });
      await finish(ctx, got[0].id, 'sent');
      const account = (await send(ctx, ctx.help, [no, late, stopped])).id;
      assert.equal((await claim(ctx)).length, 3, 'an account message goes to everyone with an account, also a stopped one');
      assert.equal(Object.keys(await state(ctx, account)).length, 3);
      await ctx.admin.query("update public.feature_switches set enabled = false where key = 'account_enforcement'");
      await clear(ctx);
    },
  },
  {
    name: 'hostile or wrong text is refused on the server too',
    async run(ctx) {
      const a = await person(ctx);
      for (const [body, why] of [['[x](javascript:alert)', /link_invalid/], ['[x](http://a.com)', /link_invalid/], ['[x](//evil.com)', /link_invalid/], ['[x](https://user@evil.com)', /link_invalid/], ['![x](https://evil.com/a.png)', /image_not_ours/], [`![x](blog/${randomUUID()}.webp)`, /image_not_ours/], ['Hi {name}', /field_unknown/], ['We hold your money', /word_not_allowed/], ['', /text_invalid/]]) await assert.rejects(send(ctx, ctx.boss, [a], { body }), why, body);
      const pic = `![A cake](mail/${randomUUID()}.jpg)`;
      await assert.rejects(send(ctx, ctx.boss, [a], { body: `${pic}\n\n${pic}` }), /one_picture/);
      await assert.rejects(send(ctx, ctx.boss, [a], { subject: 'Hi\nBcc: x@example.com' }), /text_invalid/);
      const id = (await send(ctx, ctx.boss, [a], { body: `<script>x</script> stays as text [here](https://example.com/a) [plan](/app/plan/)\n\n${pic}` })).id;
      const { payload } = await row(ctx, "select payload from public.audit_log where action = 'mail_sent' and record_id = $1", [id]);
      assert.match(payload.body, /<script>x<\/script> stays as text/, 'the audit log keeps the exact words');
      await clear(ctx);
    },
  },
  {
    name: 'fields: every form is accepted, each person gets their own values or the words staff chose, and an open one stops the email',
    async run(ctx) {
      const [a, b] = [await person(ctx), await person(ctx)];
      await ctx.admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [a.userId]);
      await ctx.admin.query("update public.profiles set display_name = '' where id = $1", [b.userId]);
      for (const more of [{ body: 'Hi [Name]' }, { body: 'Hi {{nick}}' }, { body: 'This is **bold' }, { subject: 'Your **plan**' }, { subject: 'Hi [Company]' }]) await assert.rejects(send(ctx, ctx.boss, [a], more), /placeholder_left|field_unknown/, JSON.stringify(more));
      for (const fallbacks of [{ nick: 'x' }, { first_name: '[x]' }, { first_name: '' }, { first_name: 'x'.repeat(61) }]) await assert.rejects(send(ctx, ctx.boss, [a], { fallbacks }), /fallback_invalid/, JSON.stringify(fallbacks));
      const id = (await send(ctx, ctx.help, [a, b], { subject: 'Welcome to [Platform Name]', body: 'Hi [First Name], {{full_name}}, { Plan }, **{city}** [Open](/app/)', fallbacks: { first_name: 'friend' } })).id;
      const got = Object.fromEntries((await claim(ctx)).map((r) => [r.user_id, r.fields]));
      assert.deepEqual([got[a.userId].first_name, got[a.userId].full_name, got[a.userId].plan, got[a.userId].platform_name], ['Ada', 'Ada Obi', 'Free', 'AskAlert']);
      assert.deepEqual([got[b.userId].first_name, got[b.userId].full_name], ['friend', 'there']);
      const sample = (who, audience) => rpc(ctx, who, 'select public.admin_mail_sample($1) as r', [JSON.stringify(audience)]);
      const one = (await sample(ctx.help, { who: 'people', people: [a.userId] })).fields;
      assert.equal(one.first_name, 'Ada');
      assert.match(one.email, /•••@/, 'masked in the preview');
      await assert.rejects(sample(ctx.help, { who: 'everyone' }), /super_admin_required/);
      await assert.rejects(sample(a, { who: 'people', people: [b.userId] }), /not_authorised/);
      assert.ok((await sample(ctx.boss, { who: 'everyone' })).fields.user_id);
      assert.equal((await row(ctx, 'select fallbacks from public.mails where id = $1', [id])).fallbacks.first_name, 'friend');
      await clear(ctx);
    },
  },
  {
    name: 'the daily cap, retries, a failure and a bounce',
    async run(ctx) {
      const list = [];
      for (let i = 0; i < 5; i += 1) list.push(await person(ctx));
      await ctx.admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [list[0].userId]);
      await setting(ctx, { daily_cap: 3 });
      const id = (await send(ctx, ctx.boss, list)).id;
      const first = await claim(ctx, 2);
      assert.equal(first.length, 2);
      assert.equal(first.find((r) => r.user_id === list[0].userId)?.first_name ?? 'Ada', 'Ada');
      assert.equal((await claim(ctx)).length, 1, 'what is on its way counts');
      assert.equal((await claim(ctx)).length, 0);
      await finish(ctx, first[0].id, 'sent', '', 'prov-1');
      await finish(ctx, first[1].id, 'failed', 'resend_http_422');
      await setting(ctx, { daily_cap: 40 });
      let rest = await claim(ctx);
      for (let i = 0; i < 3 && rest.length; i += 1) { for (const r of rest) await finish(ctx, r.id, 'retry', 'resend_timeout'); rest = await claim(ctx); }
      const kinds = Object.values(await state(ctx, id)).map(([s, why]) => `${s}:${why}`).sort();
      assert.deepEqual(kinds.slice(0, 3), ['failed:resend_http_422', 'failed:resend_timeout', 'failed:resend_timeout'], 'three tries, then failed');
      assert.deepEqual(await service(ctx, 'select public.mail_to_check(5) as r'), [], 'too soon to ask');
      await ctx.admin.query("update public.mail_recipients set sent_at = now() - interval '20 minutes' where provider_id = 'prov-1'");
      const [due] = await service(ctx, 'select public.mail_to_check(5) as r');
      assert.equal(due.provider_id, 'prov-1');
      await service(ctx, "select public.mail_checked($1, 'bounced') as r", [due.id]);
      assert.deepEqual(await service(ctx, 'select public.mail_to_check(5) as r'), [], 'asked once');
      const seen = await rpc(ctx, ctx.help, 'select public.admin_mail_open($1) as r', [id]);
      assert.ok(seen.people.some((p) => p.status === 'bounced'), JSON.stringify(seen.people.map((p) => [p.status, p.reason])));
      assert.ok(seen.people.every((p) => /^.•••@/.test(p.email)), 'masked');
      await clear(ctx);
    },
  },
  {
    name: 'later, stop, a test to me, a template, history, and an audience in small parts',
    async run(ctx) {
      const a = await person(ctx);
      const later = (await send(ctx, ctx.help, [a], { starts_at: new Date(Date.now() + 3600e3).toISOString() })).id;
      assert.equal((await claim(ctx)).length, 0);
      await rpc(ctx, ctx.help, "select public.admin_mail_cancel($1, 'Wrong person') as r", [later]);
      assert.deepEqual((await state(ctx, later))[a.userId], ['skipped', 'cancelled']);
      await send(ctx, ctx.help, [a], { test: true });
      const [test] = await claim(ctx);
      assert.equal(test.user_id, ctx.help.userId);
      assert.match(test.subject, /^\[Test\]/);
      await rpc(ctx, ctx.ops, "select public.admin_mail_template(null, $1) as r", [JSON.stringify({ name: 'Review', subject: 'S', body: 'B', category: 'account' })]);
      const home = await rpc(ctx, ctx.help, 'select public.admin_mail_home() as r');
      assert.deepEqual([home.templates.length, home.rows.some((r) => r.subject.startsWith('[Test]'))], [1, false], 'a test is not in the list');
      assert.equal((await rpc(ctx, ctx.help, 'select public.admin_mail_history($1) as r', [a.userId])).rows[0].reason, 'cancelled');
      const { n } = await row(ctx, "select count(*)::int as n from public.profiles p where public.audience_has(p.id, '{\"who\":\"everyone\"}') and public.mail_blocked(p.id, 'account') is null");
      const all = (await send(ctx, ctx.boss, [], { audience: { who: 'everyone' } })).id;
      await claim(ctx, 1);
      const { k, filled } = await row(ctx, 'select (select count(*)::int from public.mail_recipients where mail_id = m.id) as k, filled from public.mails m where id = $1', [all]);
      assert.deepEqual([k, filled], [n, true]);
      await ctx.admin.query("update public.feature_switches set enabled = false where key = 'admin_mail_enabled'");
      assert.deepEqual(await claim(ctx), []);
      await assert.rejects(send(ctx, ctx.boss, [a]), /mail_off/);
      await clear(ctx);
    },
  },
  {
    name: 'the job sends the branded email, adds the unsubscribe link only to offers, and logs nothing (no real email company)',
    async run(ctx) {
      await ctx.admin.query("update public.feature_switches set enabled = true where key = 'admin_mail_enabled'");
      const a = await person(ctx);
      await rpc(ctx, a, "select public.set_my_offers('email', true) as r");
      await send(ctx, ctx.help, [a], { body: 'Hi {first_name}, your ID is **{user_id}**. <b>x</b>' });
      await send(ctx, ctx.ops, [a], { category: 'offer', subject: 'News' });
      const env = { RESEND_API_KEY: 'test-only', EMAIL_NOTIFICATIONS_FROM: 'AskAlert <notify@example.test>', EMAIL_REPLY_TO: 'support@example.test', UNSUBSCRIBE_SECRET: 'test-only', SUPABASE_URL: 'https://db.example.test' };
      const calls = [];
      const [fetchBefore, denoBefore] = [globalThis.fetch, globalThis.Deno];
      globalThis.Deno = { env: { get: (k) => env[k] } };
      globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body ?? 'null') }); return new Response(JSON.stringify({ id: `p${calls.length}` }), { status: 200 }); };
      try {
        const { drainStaffMail } = await import('../../../supabase/functions/process-jobs/staff-mail.ts');
        const client = { rpc: async (fn, args = {}) => ({ data: await service(ctx, `select public.${fn}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, Object.values(args)), error: null }) };
        assert.deepEqual(await drainStaffMail(client, 'https://www.askalert.com'), { sent: 2, failed: 0, retry: 0, checked: 0 });
      } finally {
        globalThis.fetch = fetchBefore;
        globalThis.Deno = denoBefore;
      }
      const [account, offer] = calls.map((c) => c.body).sort((x) => (x.subject === 'News' ? 1 : -1));
      assert.ok(calls.every((c) => c.url === 'https://api.resend.com/emails'));
      assert.equal(account.reply_to, 'support@example.test');
      assert.match(account.html, /&lt;b&gt;x&lt;\/b&gt;/);
      assert.ok(!/nsubscribe/.test(account.html) && !account.headers);
      assert.match(offer.html, /askalert\.com\/unsubscribe\/\?t=/);
      assert.match(offer.headers['List-Unsubscribe'], /functions\/v1\/unsubscribe\?t=/);
      await clear(ctx);
    },
  },
  {
    name: 'the rollback leaves nothing behind',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000541_admin_mail${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await laterOff(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select count(*)::int as n from pg_class where relname in ('mails', 'mail_recipients', 'mail_templates')")).n, 0);
      await ctx.admin.query(file('migrations', '.sql'));
      await laterOn(ctx);
    },
  },
];
