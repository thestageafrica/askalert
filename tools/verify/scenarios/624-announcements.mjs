/** Scenario 624: announcements in the app and on WhatsApp (migration 540). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, service } from '../p45-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Announcements: reach, small batches, the 24-hour window, offers only by choice, popup limits, checked links, roles';
export const ownDatabase = true;

const flip = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
const run = (ctx) => service(ctx, 'select public.announcement_run() as r');
const save = (ctx, who, more = {}, id = null) => rpc(ctx, who, 'select public.admin_save_announcement($1, $2) as r', [id, JSON.stringify({ title: 'Invite friends', body: 'Share your code.', kinds: ['bell'], category: 'offer', audience: { who: 'everyone' }, link: 'plug', ...more })]);
const act = (ctx, who, id, what) => rpc(ctx, who, 'select public.admin_announcement_act($1, $2) as r', [id, what]);
const one = (ctx, id) => row(ctx, 'select * from public.announcements where id = $1', [id]);
const mine = (ctx, who, mode = 'buyer') => rpc(ctx, who, 'select public.my_announcements($1) as r', [mode]);
const tap = (ctx, who, id, what) => rpc(ctx, who, 'select public.announcement_tap($1, $2) as r', [id, what]);
/** A person whose WhatsApp window is open or closed, and who accepts offers or not. */
const texter = async (ctx, { open = true, offers = true, stopped = false } = {}) => {
  const who = await person(ctx);
  await ctx.admin.query(`insert into public.whatsapp_identities (user_id, phone_e164, phone_hash, last_inbound_at, opted_out_at) values ($1, $2, $3, timezone('utc', now()) - $4::interval, case when $5 then now() end)`,
    [who.userId, `+23480${Math.floor(1e7 + Math.random() * 8e7)}`, randomUUID(), open ? '1 hour' : '25 hours', stopped]);
  if (offers) await rpc(ctx, who, "select public.set_my_offers('whatsapp', true) as r");
  return who;
};
const wa = async (ctx, id) => (await ctx.admin.query("select i.user_id, o.payload ->> 'body' as body, o.payload ->> 'serviceWindowOnly' as only from public.whatsapp_outbox o join public.whatsapp_identities i on i.id = o.identity_id where o.idempotency_key like $1", [`announcement:${id}:%`])).rows;
const bells = async (ctx, id) => (await row(ctx, 'select count(*)::int as n from public.notifications where dedupe_key like $1', [`announcement:${id}:%`])).n;
const clear = async (ctx) => { await ctx.admin.query('delete from public.announcements'); await ctx.admin.query('delete from public.announcement_people'); };
const people = (...list) => ({ who: 'people', people: list.map((p) => p.userId) });

export async function setup(ctx) {
  await flip(ctx, 'announcements_enabled', true);
  const staff = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) staff[role] = await createAdmin(ctx.admin, role);
  return { boss: staff.admin_super, ops: staff.admin_operations, staff };
}

export const tests = [
  {
    name: 'roles: a super admin and operations write, support only looks, others see nothing',
    async run(ctx) {
      const list = (who) => rpc(ctx, who, 'select public.admin_announcements() as r');
      const id = await save(ctx, ctx.ops);
      for (const role of ['admin_support', 'admin_readonly', 'admin_finance']) {
        await assert.rejects(save(ctx, ctx.staff[role]), /not_authorised/, role);
        await assert.rejects(act(ctx, ctx.staff[role], id, 'send'), /not_authorised/, role);
      }
      assert.equal((await list(ctx.staff.admin_support)).can_write, false);
      await assert.rejects(list(ctx.staff.admin_finance), /not_authorised/);
      await assert.rejects(list(await person(ctx)), /not_authorised/);
      await assert.rejects(rpc(ctx, ctx.ops, "select public.admin_save_announcement_sites(array['askalert.com'], 'A reason') as r"), /super_admin_required/);
      assert.equal((await row(ctx, "select payload ->> 'title' as t from public.audit_log where action = 'announcement_created' and record_id = $1", [id])).t, 'Invite friends');
      await clear(ctx);
    },
  },
  {
    name: 'links are checked on the server',
    async run(ctx) {
      for (const link of ['http://example.com', 'javascript:alert(1)', 'https://user@evil.com/', 'https://10.0.0.1/', 'https://localhost/', '/app/plug/', 'https://example.com/"onclick', 'https://a.com@evil.com', 'nowhere']) await assert.rejects(save(ctx, ctx.boss, { link }), /link_invalid/, link);
      for (const link of ['', 'plug', 'blog', 'blog:my-first-post', 'https://example.com/path?x=1']) await save(ctx, ctx.boss, { link });
      await assert.rejects(save(ctx, ctx.boss, { kinds: ['fax'] }), /kinds_invalid/);
      await assert.rejects(save(ctx, ctx.boss, { audience: { who: 'enemies' } }), /audience_invalid/);
      await assert.rejects(save(ctx, ctx.boss, { image_path: `announcement/${randomUUID()}.webp`, image_alt: 'A gift' }), /photo_missing_file/);
      await clear(ctx);
    },
  },
  {
    name: 'the estimate is the same as a count, and what goes out matches it',
    async run(ctx) {
      const all = [await texter(ctx), await texter(ctx, { open: false }), await texter(ctx, { offers: false }), await texter(ctx, { stopped: true }), await person(ctx)];
      const audience = people(...all);
      const reach = await rpc(ctx, ctx.staff.admin_support, 'select public.admin_announcement_reach($1, $2) as r', [JSON.stringify(audience), 'offer']);
      assert.deepEqual([reach.app, reach.whatsapp], [5, 1]);
      assert.equal((await rpc(ctx, ctx.boss, 'select public.admin_announcement_reach($1, $2) as r', [JSON.stringify(audience), 'service'])).whatsapp, 2, 'a service notice needs no choice, only the open window and no STOP');
      const { n } = await row(ctx, 'select count(*)::int as n from public.profiles where deleted_at is null and deletion_requested_at is null');
      assert.equal((await rpc(ctx, ctx.boss, `select public.admin_announcement_reach('{"who":"everyone"}', 'offer') as r`)).app, n);

      const promoOff = await save(ctx, ctx.boss, { kinds: ['bell', 'whatsapp'], audience });
      await act(ctx, ctx.boss, promoOff, 'send');
      await run(ctx);
      assert.deepEqual([await bells(ctx, promoOff), (await wa(ctx, promoOff)).length], [5, 0], 'no offer on WhatsApp while its switch is off; the bell still comes');

      await flip(ctx, 'announcements_whatsapp_promo', true);
      const on = await save(ctx, ctx.boss, { kinds: ['bell', 'whatsapp'], audience });
      await act(ctx, ctx.boss, on, 'send');
      await run(ctx);
      const sent = await wa(ctx, on);
      assert.deepEqual(sent.map((s) => s.user_id), [all[0].userId]);
      assert.match(sent[0].body, /https:\/\/www\.askalert\.com\/app\/plug\/[\s\S]*Reply STOP/);
      assert.equal(sent[0].only, 'true');
      const a = await one(ctx, on);
      assert.deepEqual([a.in_app, a.on_whatsapp, a.reach_app, a.reach_whatsapp, a.sent_all], [5, 1, 5, 1, true]);

      const again = await save(ctx, ctx.boss, { kinds: ['whatsapp'], category: 'service', audience });
      await act(ctx, ctx.boss, again, 'send');
      await run(ctx);
      assert.deepEqual((await wa(ctx, again)).map((s) => s.user_id), [all[2].userId], 'one announcement on WhatsApp for each person a day');
      await flip(ctx, 'announcements_whatsapp_promo', false);
      await clear(ctx);
    },
  },
  {
    name: 'batches: only so many people at a time, nobody twice, and pause stops the rest',
    async run(ctx) {
      await ctx.admin.query("update public.price_settings set value_minor = 10 where key = 'announcement_batch'");
      const list = [];
      for (let i = 0; i < 25; i += 1) list.push(await person(ctx));
      const id = await save(ctx, ctx.boss, { audience: people(...list) });
      await act(ctx, ctx.boss, id, 'send');
      assert.equal(await run(ctx), 10);
      assert.equal(await bells(ctx, id), 10);
      await act(ctx, ctx.ops, id, 'pause');
      assert.equal(await run(ctx), 0);
      await act(ctx, ctx.ops, id, 'resume');
      assert.deepEqual([await run(ctx), await run(ctx)], [10, 5]);
      await run(ctx);
      assert.equal(await bells(ctx, id), 25);
      assert.equal((await one(ctx, id)).status, 'ended');
      await ctx.admin.query("update public.price_settings set value_minor = 200 where key = 'announcement_batch'");
      await clear(ctx);
    },
  },
  {
    name: 'a popup shows once for each announcement and once in three days; a banner stays until it is closed',
    async run(ctx) {
      const a = await person(ctx);
      const audience = people(a);
      const first = await save(ctx, ctx.boss, { kinds: ['popup'], title: 'First', audience });
      const second = await save(ctx, ctx.boss, { kinds: ['popup', 'banner'], title: 'Second', audience, link: 'https://example.com/more' });
      await act(ctx, ctx.boss, first, 'send');
      assert.equal((await mine(ctx, a)).popup.title, 'First');
      assert.equal((await mine(ctx, await person(ctx))).popup, null, 'not for others');
      await tap(ctx, a, first, 'popup');
      assert.equal((await mine(ctx, a)).popup, null);
      await act(ctx, ctx.boss, second, 'send');
      let now = await mine(ctx, a);
      assert.deepEqual([now.popup, now.banner.title, now.banner.url], [null, 'Second', `/leaving/?a=${second}`], 'the second popup waits three days');
      await ctx.admin.query("update public.announcement_people set popup_at = now() - interval '4 days'");
      now = await mine(ctx, a);
      assert.equal(now.popup.title, 'Second');
      await tap(ctx, a, second, 'popup');
      await tap(ctx, a, second, 'closed');
      await tap(ctx, a, second, 'closed');
      assert.deepEqual(await mine(ctx, a), { banner: null, popup: null });
      const r = await one(ctx, second);
      assert.deepEqual([r.seen, r.clicked, r.dismissed], [1, 0, 1], 'each person counts once');
      assert.ok(r.ends_at, 'a popup always has an end');
      await clear(ctx);
    },
  },
  {
    name: 'another site: a step in between unless the site is on the list',
    async run(ctx) {
      const a = await person(ctx);
      const ask = (id) => rpc(ctx, a, 'select public.announcement_leaving($1) as r', [id]);
      const out = await save(ctx, ctx.boss, { link: 'https://example.com/more', audience: people(a) });
      assert.equal((await ask(out)).found, false, 'a draft opens nothing');
      await act(ctx, ctx.boss, out, 'send');
      assert.deepEqual(await ask(out), { url: 'https://example.com/more', site: 'example.com', found: true, known: false });
      const known = await save(ctx, ctx.boss, { link: 'https://www.whatsapp.com/channel/abc', audience: people(a) });
      await act(ctx, ctx.boss, known, 'send');
      assert.equal((await ask(known)).known, true);
      const trick = await save(ctx, ctx.boss, { link: 'https://evilwhatsapp.com/', audience: people(a) });
      await act(ctx, ctx.boss, trick, 'send');
      assert.equal((await ask(trick)).known, false);
      await clear(ctx);
    },
  },
  {
    name: 'segments, a second person for a large one, a planned start, and a test to me',
    async run(ctx) {
      const [fresh, old] = [await person(ctx), await person(ctx)];
      await ctx.admin.query("update public.profiles set created_at = now() - interval '60 days' where id = $1", [old.userId]);
      await ctx.admin.query("update auth.users set created_at = now() - interval '60 days', last_sign_in_at = now() - interval '40 days' where id = $1", [old.userId]);
      await ctx.admin.query("insert into public.requests (buyer_user_id, category_slug, area_slug) values ($1, 'repairs', 'lagos:lekki')", [fresh.userId]);
      const has = async (who, a) => (await row(ctx, 'select public.audience_has($1, $2) as r', [who.userId, JSON.stringify({ who: 'everyone', ...a })])).r;
      assert.deepEqual([await has(fresh, { joined_days: 7 }), await has(old, { joined_days: 7 }), await has(old, { inactive_days: 30 }), await has(fresh, { inactive_days: 30 })], [true, false, true, false]);
      assert.deepEqual([await has(fresh, { area: 'lagos:lekki', category: 'repairs' }), await has(old, { area: 'lagos:lekki' }), await has(ctx.boss, { who: 'staff' }), await has(old, { who: 'staff' })], [true, false, true, false]);
      await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'announcement_approval_over'");
      const id = await save(ctx, ctx.ops, { audience: people(fresh, old) });
      assert.equal((await act(ctx, ctx.ops, id, 'send')).status, 'waiting');
      await assert.rejects(act(ctx, ctx.ops, id, 'approve'), /second_person_required/);
      assert.equal((await act(ctx, ctx.boss, id, 'approve')).status, 'live');
      await assert.rejects(save(ctx, ctx.ops, {}, id), /announcement_started/);
      const later = await save(ctx, ctx.ops, { audience: people(fresh), kinds: ['popup'], starts_at: new Date(Date.now() + 3600e3).toISOString() });
      assert.equal((await act(ctx, ctx.ops, later, 'send')).status, 'scheduled');
      assert.equal((await mine(ctx, fresh)).popup, null);
      await ctx.admin.query("update public.announcements set starts_at = now() - interval '1 minute' where id = $1", [later]);
      await run(ctx);
      assert.equal((await mine(ctx, fresh)).popup.title, 'Invite friends');
      const draft = await save(ctx, ctx.ops, { kinds: ['popup', 'bell'], title: 'Only a test' });
      await act(ctx, ctx.ops, draft, 'test');
      assert.equal((await mine(ctx, ctx.ops)).popup.title, 'Only a test');
      assert.equal((await one(ctx, draft)).status, 'draft');
      await flip(ctx, 'announcements_enabled', false);
      await assert.rejects(act(ctx, ctx.ops, draft, 'send'), /announcements_off/);
      assert.deepEqual(await mine(ctx, fresh), { banner: null, popup: null });
      await flip(ctx, 'announcements_enabled', true);
      await clear(ctx);
    },
  },
  {
    name: 'offers and news are off until the person says yes; the link in an email turns them off for both modes',
    async run(ctx) {
      const a = await person(ctx);
      const get = () => rpc(ctx, a, 'select public.my_offers() as r');
      assert.deepEqual(await get(), { email: false, whatsapp: false });
      await ctx.admin.query("insert into public.consents (user_id, type, version, granted, granted_at, source) values ($1, 'marketing', 'v1', true, now(), 'sign_up')", [a.userId]);
      assert.equal((await get()).email, true, 'the box they ticked at sign-up counts');
      await service(ctx, "select public.service_set_notification_pref($1, 'buyer', 'email', 'offers', false) as r", [a.userId]);
      assert.equal((await get()).email, false);
      await rpc(ctx, a, "select public.set_my_offers('email', true) as r");
      assert.deepEqual(await get(), { email: true, whatsapp: false });
      await assert.rejects(rpc(ctx, a, "select public.service_set_notification_pref($1, 'buyer', 'email', 'offers', false) as r", [a.userId]), /permission denied/);
    },
  },
  {
    name: 'the rollback leaves nothing behind',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000540_announcements${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await laterOff(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^(admin_)?announcement|^audience_(has|clean|reach)|my_offers|^mask_email'")).n, 0);
      await ctx.admin.query(file('migrations', '.sql'));
      await laterOn(ctx);
      assert.equal((await row(ctx, "select enabled from public.feature_switches where key = 'announcements_enabled'")).enabled, false);
    },
  },
];
