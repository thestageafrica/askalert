/** Scenario 622: suspend, ban, restore, one feature paused, and appeals (migration 538). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { addQuote, makeWorld, newBuyer, seedLead } from '../p13x-fixtures.mjs';
import { paidJob, row, rpc } from '../p44-fixtures.mjs';
import { attach, person, plugOff, plugOn, referrer, sender, service } from '../p45-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Account states: one guard refuses a stopped person everywhere, a pause stops only its feature, appeals, roles, payouts that wait';
export const ownDatabase = true;

const on = (ctx, value) => ctx.admin.query("update public.feature_switches set enabled = $1 where key = 'account_enforcement'", [value]);
const act = (ctx, who, user, action, { reason = action === 'restore' ? 'resolved' : 'abuse', note = 'Seen in the chat report', days = null, features = [], link = '' } = {}) =>
  rpc(ctx, who, 'select public.admin_account_action($1, $2, $3, $4, $5, $6, $7) as r', [user.userId, action, reason, note, days, features, link]);
const view = (ctx, who, user) => rpc(ctx, who, 'select public.admin_account_view($1) as r', [user.userId]);
/** An API call as the live gateway makes it: the check before the request, then the function. `age` is how old the token is, in seconds. */
const api = (ctx, who, path, sql, params = [], age = 0) => ctx.as({ role: 'authenticated', sub: who.userId }, async (c) => {
  const { rows } = await c.query('select extract(epoch from now())::bigint as t');
  await c.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true)",
    [JSON.stringify({ role: 'authenticated', sub: who.userId, aal: 'aal2', iat: Number(rows[0].t) - age }), path]);
  await c.query('select public.request_second_step()');
  return (await c.query(sql, params)).rows[0]?.r;
});
const buyer = async (ctx) => ({ userId: await newBuyer(ctx.admin) });
const request = (ctx, who) => ctx.admin.query(`insert into public.requests (buyer_user_id, category_slug, area_slug) values ($1, 'repairs', 'lagos:lekki')`, [who.userId]);
const paused = (promise) => assert.rejects(promise, (e) => /feature_paused/.test(e.message));
const lift = (ctx) => ctx.admin.query('delete from public.account_states');

export async function setup(ctx) {
  const staff = {};
  for (const role of ['admin_super', 'admin_support', 'admin_operations', 'admin_finance', 'admin_readonly']) staff[role] = await createAdmin(ctx.admin, role);
  return { boss: staff.admin_super, support: staff.admin_support, staff };
}

export const tests = [
  {
    name: 'each role does only what it may, and nobody acts on staff or on themselves',
    async run(ctx) {
      const a = await buyer(ctx);
      for (const role of ['admin_operations', 'admin_finance', 'admin_readonly']) {
        await assert.rejects(act(ctx, ctx.staff[role], a, 'suspend', { days: 3 }), /not_authorised/, role);
        assert.equal((await view(ctx, ctx.staff[role], a)).can_act, false);
      }
      await assert.rejects(view(ctx, a, a), /not_authorised/);
      await assert.rejects(act(ctx, a, a, 'restore'), /not_authorised/);
      await assert.rejects(act(ctx, ctx.support, a, 'ban'), /super_admin_required/);
      await assert.rejects(act(ctx, ctx.support, a, 'suspend', { days: 8 }), /too_long_for_role/);
      await assert.rejects(act(ctx, ctx.support, a, 'suspend'), /too_long_for_role/);
      await assert.rejects(act(ctx, ctx.support, a, 'restrict', { days: 31, features: ['chat'] }), /too_long_for_role/);
      await assert.rejects(act(ctx, ctx.boss, ctx.support, 'suspend', { days: 1 }), /staff_account/);
      await assert.rejects(act(ctx, ctx.boss, ctx.boss, 'ban'), /not_yourself/);
      await assert.rejects(act(ctx, ctx.boss, a, 'restrict', { days: 3, features: ['money'] }), /choose_features/);
      await assert.rejects(act(ctx, ctx.boss, a, 'ban', { reason: 'other', note: '' }), /note_required/);
      await assert.rejects(act(ctx, ctx.boss, a, 'ban', { reason: 'because' }), /reason_invalid/);
      await assert.rejects(act(ctx, ctx.boss, a, 'restore'), /nothing_to_restore/);
      await assert.rejects(act(ctx, ctx.support, a, 'suspend', { days: 7, link: 'javascript:alert(1)' }), /check constraint|link_invalid/);
      await act(ctx, ctx.support, a, 'suspend', { days: 7, link: 'https://admin.askalert.app/requests/detail/?id=1' });
      assert.equal((await view(ctx, ctx.support, a)).history[0].link, 'https://admin.askalert.app/requests/detail/?id=1');
      await act(ctx, ctx.support, a, 'restore');
      await act(ctx, ctx.boss, a, 'ban');
      await assert.rejects(act(ctx, ctx.support, a, 'restore'), /super_admin_required/);
      await act(ctx, ctx.boss, a, 'restore');
      const v = await view(ctx, ctx.boss, a);
      assert.equal(v.state, 'active');
      assert.deepEqual(v.history.map((h) => [h.action, h.by]), [['restore', 'Super admin'], ['ban', 'Super admin'], ['restore', 'Support'], ['suspend', 'Support']]);
      const { n } = await row(ctx, "select count(*)::int as n from public.audit_log where record_id = $1 and action like 'account\\_%'", [a.userId]);
      assert.equal(n, 4);
    },
  },
  {
    name: 'with the switch off an action is only recorded; preview counts what it would stop',
    async run(ctx) {
      const a = await buyer(ctx);
      await act(ctx, ctx.boss, a, 'suspend', { days: 5 });
      await request(ctx, a);
      assert.equal((await rpc(ctx, a, 'select public.my_account_state() as r')).state, 'active');
      assert.equal(await row(ctx, 'select 1 from public.account_session_cutoffs where user_id = $1', [a.userId]), undefined);
      assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'account.notice'", [a.userId])).n, 0);
      await assert.rejects(rpc(ctx, ctx.support, "select public.admin_set_account_preview(true, 'Trial run') as r"), /super_admin_required/);
      assert.equal((await rpc(ctx, ctx.boss, "select public.admin_set_account_preview(true, 'Trial run') as r")).mode, 'preview');
      await request(ctx, a);
      await request(ctx, a);
      assert.deepEqual((await rpc(ctx, ctx.boss, 'select public.admin_account_mode() as r')).would_block, [{ what: 'create_request', times: 2, people: 1 }]);
      await rpc(ctx, ctx.boss, "select public.admin_set_account_preview(false, 'Trial done') as r");
      await lift(ctx);
    },
  },
  {
    name: 'a suspended person: the token they hold, a new sign-in, files and edge functions are all refused; only the appeal opens',
    async run(ctx) {
      await on(ctx, true);
      const a = await buyer(ctx);
      const page = ['/rpc/buyer_saved_vendors', 'select public.buyer_saved_vendors() as r'];
      await api(ctx, a, ...page, [], 60);
      await act(ctx, ctx.boss, a, 'suspend', { days: 5, reason: 'unusual_activity' });
      for (const age of [60, 0]) await assert.rejects(api(ctx, a, ...page, [], age), /second_step_required/, `token ${age}s old`);
      const step = async () => (await row(ctx, "select public.second_step_state($1, null, 'aal2', false) as r", [a.userId])).r;
      assert.deepEqual(await step(), { ok: false, need: 'account' });
      // Every table a feature writes to refuses them too, whoever carries the call.
      await assert.rejects(request(ctx, a), /account_paused/);
      const mine = await api(ctx, a, '/rpc/my_account_state', 'select public.my_account_state() as r');
      assert.deepEqual([mine.state, mine.reason, mine.appeal], ['suspended', 'unusual activity on your account', null]);
      assert.ok(mine.until);
      // It ends by itself.
      await ctx.admin.query("update public.account_states set until = now() - interval '1 minute' where user_id = $1", [a.userId]);
      await api(ctx, a, ...page, []);
      await request(ctx, a);
      assert.deepEqual(await step(), { ok: true, need: null });
      await lift(ctx);
    },
  },
  {
    name: 'an appeal: one for each case, short and with the person\'s own photos; overturned gives the account back and says why',
    async run(ctx) {
      const a = await buyer(ctx);
      const b = await buyer(ctx);
      const { case_id: ban } = await act(ctx, ctx.boss, a, 'ban');
      const text = 'It was my brother using my phone. Please look at the chat again.';
      const send = (who, body, photos = [], id = ban) => api(ctx, who, '/rpc/my_appeal_send', 'select public.my_appeal_send($1, $2, $3) as r', [id, body, photos]);
      await assert.rejects(send(a, 'too short'), /appeal_length/);
      await assert.rejects(send(a, 'x'.repeat(1001)), /appeal_length/);
      await assert.rejects(send(a, text, [`${b.userId}/${randomUUID()}.jpg`]), /appeal_photos/);
      await assert.rejects(send(b, text), /case_closed/);
      const photo = `${a.userId}/${randomUUID()}.jpg`;
      const put = (who, name) => ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query("insert into storage.objects (bucket_id, name) values ('appeal-photos', $1)", [name]));
      await put(a, photo);
      await assert.rejects(put(b, `${b.userId}/${randomUUID()}.jpg`), /row-level security/);
      await assert.rejects(put(a, `${b.userId}/${randomUUID()}.jpg`), /row-level security/);
      await send(a, text, [photo]);
      await assert.rejects(send(a, text), /appeal_exists/);
      const list = await rpc(ctx, ctx.support, 'select public.admin_appeals() as r');
      assert.deepEqual([list.open, list.rows[0].body, list.rows[0].action, list.can_overturn_ban], [1, text, 'ban', false]);
      const answer = 'We looked again and you are right. Your account is open.';
      const decide = (who, overturn = true, words = answer) => rpc(ctx, who, 'select public.admin_decide_appeal($1, $2, $3) as r', [list.rows[0].id, overturn, words]);
      await assert.rejects(decide(ctx.support), /super_admin_required/);
      await assert.rejects(decide(ctx.staff.admin_operations), /not_authorised/);
      await assert.rejects(decide(ctx.boss, true, 'ok'), /answer_required/);
      await decide(ctx.boss);
      await assert.rejects(decide(ctx.boss), /appeal_closed/);
      assert.equal((await rpc(ctx, a, 'select public.my_account_state() as r')).state, 'active');
      await request(ctx, a);
      const told = await row(ctx, "select title, body from public.notifications where user_id = $1 and event_type = 'account.notice' order by created_at desc, id limit 1", [a.userId]);
      assert.ok(told.title);
      assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and body = $2", [a.userId, answer])).n, 1);
      const mail = await row(ctx, "select kind, email_status, body from public.plan_notices where user_id = $1 and dedupe_key like 'appeal_done:%'", [a.userId]);
      assert.deepEqual([mail.kind, mail.email_status, mail.body], ['account', 'queued', answer]);
      // Upheld: the account stays closed and the person reads the answer.
      const { case_id: again } = await act(ctx, ctx.boss, a, 'suspend', { days: 3 });
      await send(a, text, [], again);
      const next = (await rpc(ctx, ctx.support, 'select public.admin_appeals() as r')).rows[0];
      assert.equal(next.earlier, 1);
      await rpc(ctx, ctx.support, 'select public.admin_decide_appeal($1, false, $2) as r', [next.id, 'We looked again. The suspension stays until its end date.']);
      const mine = await rpc(ctx, a, 'select public.my_account_state() as r');
      assert.deepEqual([mine.state, mine.appeal.status], ['suspended', 'upheld']);
      await lift(ctx);
    },
  },
  {
    name: 'a pause stops its own feature and nothing else, says until when, and lifting it opens the feature again',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const { vendor, quoteId } = await addQuote(ctx, world, { type: 'fixed', amount: 4500000 });
      const a = { userId: world.buyer };
      await act(ctx, ctx.support, a, 'restrict', { days: 14, features: ['create_request', 'reviews'] });
      await assert.rejects(request(ctx, a), (e) => /feature_paused/.test(e.message) && JSON.parse(e.detail).feature === 'create_request' && Boolean(JSON.parse(e.detail).until));
      await api(ctx, a, '/rpc/buyer_saved_vendors', 'select public.buyer_saved_vendors() as r');
      const chat = (await row(ctx, `insert into public.conversations (kind, request_id) values ('buyer_vendor', $1) returning id`, [world.created.request_id])).id;
      await ctx.admin.query(`insert into public.conversation_participants (conversation_id, role, user_id, vendor_profile_id, participant_key) values ($1, 'buyer', $2::uuid, null, 'buyer:' || $2), ($1, 'vendor', null, $3::uuid, 'vendor:' || $3)`, [chat, a.userId, vendor.profileId]);
      const say = (role) => ctx.admin.query(`insert into public.messages (conversation_id, sender_role, channel, direction, kind, body) values ($1, $2, 'app', 'in', 'text', 'Hello')`, [chat, role]);
      await say('buyer');
      const mine = await rpc(ctx, a, 'select public.my_account_state() as r');
      assert.deepEqual([mine.state, mine.restrictions.map((r) => r.name).sort()], ['active', ['Reviews', 'Sending requests']]);
      const open = (await view(ctx, ctx.support, a)).restrictions;
      await assert.rejects(rpc(ctx, ctx.staff.admin_operations, "select public.admin_lift_restriction($1, 'All settled now') as r", [open[0].id]), /not_authorised/);
      for (const r of open) await rpc(ctx, ctx.support, "select public.admin_lift_restriction($1, 'All settled now') as r", [r.id]);
      await request(ctx, a);
      // The others, one by one.
      await act(ctx, ctx.support, a, 'restrict', { days: 2, features: ['chat', 'ask_direct', 'upload'] });
      await paused(say('buyer'));
      await say('vendor');
      await paused(ctx.admin.query('insert into public.request_direct_vendors (request_id, vendor_profile_id) values ($1, $2)', [world.created.request_id, vendor.profileId]));
      await paused(ctx.admin.query('insert into public.chat_attachments (conversation_id, uploader_user_id, storage_path) values ($1, $2, $3)', [chat, a.userId, `${chat}/${randomUUID()}.jpg`]));
      await request(ctx, a);
      await act(ctx, ctx.support, a, 'restore');
      await say('buyer');
      assert.deepEqual((await view(ctx, ctx.support, a)).restrictions, []);
      // A vendor who may not quote can still chat.
      await act(ctx, ctx.support, vendor, 'restrict', { days: 2, features: ['quotes'] });
      const lead = await seedLead(ctx.admin, (await makeWorld(ctx)).created, vendor.profileId);
      await paused(rpc(ctx, vendor, "select public.vendor_send_quote($1, 'custom', 4000000, '{}'::jsonb, 'P13x', null, 48, 'app') as r", [lead]));
      await say('vendor');
      await act(ctx, ctx.support, vendor, 'restore');
      assert.ok(quoteId);
    },
  },
  {
    name: 'Plug Track paused: no code joins either way, and the page says so',
    async run(ctx) {
      await plugOn(ctx);
      const a = await referrer(ctx);
      const code = a.code ?? (await row(ctx, 'select code from public.plug_codes where user_id = $1', [a.userId])).code;
      await act(ctx, ctx.support, a, 'restrict', { days: 2, features: ['plug'] });
      await paused(rpc(ctx, a, "select public.my_plug_track('buyer') as r"));
      assert.equal(await attach(ctx, await person(ctx), code), 'invalid');
      await act(ctx, ctx.support, a, 'restore');
      await rpc(ctx, a, "select public.my_plug_track('buyer') as r");
      assert.equal(await attach(ctx, await person(ctx), code), 'applied');
      await plugOff(ctx);
    },
  },
  {
    name: 'a stopped vendor: no leads, not offered to buyers, payouts wait with the same amount, and go again when staff decide',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const vendor = x.vendor;
      const payout = () => row(ctx, 'select id, status, amount_minor, payout_fee_minor from public.payouts where payment_id = $1', [x.payment.payment_id]);
      const before = await payout();
      await ctx.admin.query("update public.payouts set eligible_at = timezone('utc', now()) - interval '1 day', frozen = false where id = $1", [before.id]);
      const open = async () => (await row(ctx, 'select public.ask_vendor_open($1, $2) as r', [(await buyer(ctx)).userId, vendor.profileId])).r;
      await ctx.admin.query("update public.vendor_profiles set category_slugs = case when cardinality(category_slugs) = 0 then array['repairs'] else category_slugs end where id = $1", [vendor.profileId]);
      assert.equal(await open(), true);
      await act(ctx, ctx.boss, vendor, 'suspend', { days: 30 });
      assert.equal(await open(), false);
      assert.deepEqual(await service(ctx, "select public.create_vendor_lead(null, null, $1, '{}'::jsonb, $2) as r", [`lead:622:${randomUUID()}`, vendor.profileId]).catch((e) => e.message), await service(ctx, "select public.create_vendor_lead(null, null, $1, '{}'::jsonb, $2) as r", [`lead:622:${randomUUID()}`, vendor.profileId]).catch((e) => e.message));
      const go = () => ctx.admin.query("update public.payouts set status = 'processing' where id = $1", [before.id]);
      await assert.rejects(go(), /vendor_suspended/);
      assert.deepEqual(await payout(), before);
      const v = await view(ctx, ctx.boss, vendor);
      assert.deepEqual([v.waiting_payouts.count, v.waiting_payouts.amount_minor], [1, before.amount_minor]);
      await assert.rejects(rpc(ctx, ctx.support, "select public.admin_account_payouts($1, true, 'Owed for work done') as r", [vendor.userId]), /super_admin_required/);
      await rpc(ctx, ctx.boss, "select public.admin_account_payouts($1, true, 'Owed for work done') as r", [vendor.userId]);
      await go();
      assert.deepEqual(await payout(), { ...before, status: 'processing' });
      await ctx.admin.query("update public.payouts set status = 'pending' where id = $1", [before.id]);
      await rpc(ctx, ctx.boss, "select public.admin_account_payouts($1, false, 'Wait after all') as r", [vendor.userId]);
      await assert.rejects(go(), /vendor_suspended/);
      await act(ctx, ctx.boss, vendor, 'restore');
      assert.equal(await open(), true);
      // Payouts alone can wait, with the account open.
      await act(ctx, ctx.support, vendor, 'restrict', { days: 2, features: ['payouts'] });
      await assert.rejects(go(), /vendor_suspended/);
      assert.equal(await open(), true);
      await act(ctx, ctx.support, vendor, 'restore');
      await go();
    },
  },
  {
    name: 'on WhatsApp: one polite notice for each case, then silence, and nothing for an open account',
    async run(ctx) {
      const a = await person(ctx, { verified: true });
      const identity = await sender(ctx);
      const id = identity.id ?? identity;
      await ctx.admin.query('update public.whatsapp_identities set user_id = $2 where id = $1', [id, a.userId]);
      const check = () => service(ctx, 'select public.account_whatsapp_check($1) as r', [id]);
      assert.equal(await check(), null);
      await act(ctx, ctx.boss, a, 'suspend', { days: 4 });
      const first = await check();
      assert.match(first.notice, /suspended until \d+ \w+ \d{4}, so this message was not passed on/);
      assert.deepEqual(await check(), { state: 'suspended' });
      await act(ctx, ctx.boss, a, 'ban');
      assert.match((await check()).notice, /account is closed/);
      assert.deepEqual(await check(), { state: 'banned' });
      await act(ctx, ctx.boss, a, 'restore');
      assert.equal(await check(), null);
      await assert.rejects(rpc(ctx, a, 'select public.account_whatsapp_check($1) as r', [id]), /permission denied/);
    },
  },
  {
    name: 'the tables and helpers are closed to people, and the rollback puts every function back',
    async run(ctx) {
      const a = await buyer(ctx);
      for (const t of ['account_states', 'account_restrictions', 'account_actions', 'account_appeals', 'account_would_block', 'account_whatsapp_notices']) {
        await assert.rejects(ctx.as({ role: 'authenticated', sub: a.userId }, (c) => c.query(`select 1 from public.${t}`)), /permission denied/, t);
      }
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.my_account_state()')), /permission denied/);
      const sql = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000538_account_states${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      const read = async () => (await ctx.admin.query(`select p.oid::regprocedure::text as f, md5(replace(p.prosrc, chr(13), '')) as m from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)).rows.map((r) => `${r.f} ${r.m}`);
      await ctx.admin.query('delete from storage.objects where bucket_id = \'appeal-photos\'');
      const before = await read();
      await laterOff(ctx);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      const down = await read();
      assert.equal(down.filter((x) => /account_allows|account_guard|account_vendor_open/.test(x)).length, 0);
      const left = (await ctx.admin.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'account_(allows|guard|vendor_open|is_blocked)\\('")).rows;
      assert.deepEqual(left, []);
      await ctx.admin.query(sql('migrations', '.sql'));
      await laterOn(ctx);
      assert.deepEqual(await read(), before);
    },
  },
];

