/** Scenario 618: the WhatsApp Channel settings, the two public addresses, the click counts and the one invitation (migration 532). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor, setLocked } from '../helpers.mjs';
import { call, clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

export const title = 'WhatsApp Channel: a super admin sets the links, both public addresses read them, clicks count without a person, one invitation each';

const LINK = 'https://whatsapp.com/channel/0029VaTest_1';
const GROUP = 'https://chat.whatsapp.com/AbCdEf123';
const WHY = 'The Channel was created today';
const anon = (ctx, sql, args = []) => ctx.as({ role: 'anon' }, async (c) => (await c.query(sql, args)).rows[0]?.r);
const save = (ctx, who, key, value, why = WHY) => rpc(ctx, who, 'select public.admin_save_channel_setting($1, $2, $3) as r', [key, value, why]);
const turn = (ctx, who, on) => rpc(ctx, who, "select public.admin_set_feature_switch('channel_enabled', $1, $2) as r", [on, WHY]);
const pub = (ctx) => anon(ctx, 'select public.channel_public() as r');
const click = (ctx, src) => anon(ctx, 'select public.channel_click($1) as r', [src]);
const clicks = async (ctx) => Object.fromEntries((await ctx.admin.query('select source, clicks from public.channel_clicks')).rows.map((r) => [r.source, r.clicks]));
const window = (ctx, id, side = 'buyer') => rpc(ctx, { userId: id }, 'select public.my_whatsapp_window($1) as r', [side]);

export async function setup(ctx) {
  await clearTestCatalog(ctx.admin);
  const roles = {};
  for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) roles[role] = await createAdmin(ctx.admin, role);
  return { boss: roles.admin_super, others: [roles.admin_operations, roles.admin_support, roles.admin_readonly] };
}

const invites = (said) => said.replies.filter((r) => /Follow our WhatsApp Channel/.test(r.payload.body ?? '')).length;

export const tests = [
  {
    name: 'it starts off and empty; the public answer has no link, a click counts nothing, and a saved request brings no invitation',
    async run(ctx) {
      assert.deepEqual(await pub(ctx), { on: false, channel: null, community: null });
      await click(ctx, 'flyer');
      assert.deepEqual(await clicks(ctx), {});
      const phone = await waPhone(ctx.admin);
      assert.equal(invites(await answerCapture(phone, await phone.say('I need AC repair in Lekki'))), 0);
      assert.equal((await phone.identity()).channel_invited_at, null);
      await phone.close();
    },
  },
  {
    name: 'only a super admin changes a setting, with a reason, and only the right kind of link is taken',
    async run({ boss, others, ...ctx }) {
      for (const who of others) {
        await assert.rejects(save(ctx, who, 'channel_link', LINK), /permission_denied/);
        assert.equal((await rpc(ctx, who, 'select public.admin_channel_settings() as r')).can_edit, false);
      }
      await assert.rejects(anon(ctx, "select public.admin_save_channel_setting('channel_link', $1, $2) as r", [LINK, WHY]), /permission denied/);
      await assert.rejects(anon(ctx, 'select public.admin_channel_settings() as r'), /permission denied/);
      await assert.rejects(turn(ctx, boss, true), /channel_link_required/);
      await assert.rejects(save(ctx, boss, 'channel_link', LINK, 'short'), /reason_required/);
      for (const bad of ['http://example.com', 'http://whatsapp.com/channel/abc', 'https://whatsapp.com/other', 'https://whatsapp.com.evil.test/channel/abc', 'https://whatsapp.com/channel/', 'https://evil.test/?u=https://whatsapp.com/channel/abc', 'javascript:alert(1)']) {
        await assert.rejects(save(ctx, boss, 'channel_link', bad), /channel_link_invalid/, bad);
      }
      for (const bad of ['http://chat.whatsapp.com/abc', LINK, 'https://chat.whatsapp.com/', 'https://x.chat.whatsapp.com/abc']) await assert.rejects(save(ctx, boss, 'community_link', bad), /community_link_invalid/, bad);
      await assert.rejects(save(ctx, boss, 'invite_text', `Follow us here: ${LINK} please`), /invite_text_invalid/);
      await assert.rejects(save(ctx, boss, 'enabled', 'true'), /setting_unknown/);
      assert.deepEqual(await save(ctx, boss, 'channel_link', `  ${LINK}?x=1 `), { ok: true, changed: true });
      assert.deepEqual(await save(ctx, boss, 'channel_link', LINK), { ok: true, changed: false });
      await save(ctx, boss, 'community_link', GROUP);
      assert.deepEqual(await pub(ctx), { on: false, channel: null, community: null }, 'no link leaves while the switch is off');
      await turn(ctx, boss, true);
      assert.deepEqual(await pub(ctx), { on: true, channel: LINK, community: GROUP });
      await assert.rejects(save(ctx, boss, 'channel_link', ''), /switch_off_first/);
      await assert.rejects(ctx.admin.query("update public.channel_settings set channel_link = 'https://example.com'"), /check constraint/);
      const { history } = await rpc(ctx, boss, 'select public.admin_channel_settings() as r');
      assert.deepEqual(history.map((h) => [h.setting, h.old, h.new, h.reason]), [['channel_enabled', 'off', 'on', WHY], ['community_link', '', GROUP, WHY], ['channel_link', '', LINK, WHY]]);
    },
  },
  {
    name: 'a click adds one for its place; an unknown place is "other"; 5,000 a day is the most; nothing about the visitor is kept',
    async run({ boss, ...ctx }) {
      for (const src of ['flyer', 'flyer', 'home', 'evil', null, "x'); drop"]) await click(ctx, src);
      assert.deepEqual(await clicks(ctx), { flyer: 2, home: 1, other: 3 });
      const columns = (await ctx.admin.query("select column_name as c from information_schema.columns where table_name = 'channel_clicks' order by 1")).rows.map((r) => r.c);
      assert.deepEqual(columns, ['clicks', 'day', 'source']);
      await ctx.admin.query("update public.channel_clicks set clicks = 4999 where source = 'flyer'");
      await click(ctx, 'flyer');
      await click(ctx, 'flyer');
      assert.equal((await clicks(ctx)).flyer, 5000);
      const seen = (await rpc(ctx, boss, 'select public.admin_channel_settings() as r')).clicks;
      assert.deepEqual(seen.map((c) => [c.source, c.clicks]), [['flyer', 5000], ['home', 1], ['other', 3]]);
      for (const table of ['channel_settings', 'channel_changes', 'channel_clicks', 'channel_invites']) await assert.rejects(call(ctx.as, boss, `select * from public.${table}`), /permission denied/, table);
    },
  },
  {
    name: 'WhatsApp: one invitation after the request is saved, never a second, none to a number that is not on the pilot list, none after STOP',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      const first = await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
      assert.equal(invites(first), 1);
      assert.match(first.replies.at(-1).payload.body, /askalert\.com\/channel\?src=welcome/, 'it is the last message, after the answer');
      assert.doesNotMatch(first.replies.at(-1).payload.body, /whatsapp\.com\/channel/);
      assert.ok((await phone.identity()).channel_invited_at);
      const again = (await phone.identity()).id;
      assert.equal(await ctx.as({ role: 'service_role' }, async (c) => (await c.query('select public.channel_whatsapp_invite($1) as r', [again])).rows[0].r), null, 'never a second');
      await phone.close();
      const outside = await waPhone(ctx.admin, { config: { replyMode: 'allowlist', allowlist: ['+2348000000001'] } });
      const said = await answerCapture(outside, await outside.say('I need AC repair in Lekki')).catch(() => ({ replies: [] }));
      assert.equal(invites(said), 0);
      await outside.close();
      const id = again;
      await ctx.admin.query('update public.whatsapp_identities set channel_invited_at = null where id = $1', [id]);
      const ask = () => ctx.as({ role: 'service_role' }, async (c) => (await c.query('select public.channel_whatsapp_invite($1) as r', [id])).rows[0].r);
      await ctx.admin.query('update public.whatsapp_identities set opted_out_at = now() where id = $1', [id]);
      assert.equal(await ask(), null);
      await ctx.admin.query("update public.whatsapp_identities set opted_out_at = null, last_inbound_at = now() - interval '25 hours' where id = $1", [id]);
      assert.equal(await ask(), null, 'outside 24 hours nothing is sent');
      await ctx.admin.query('update public.whatsapp_identities set last_inbound_at = now() where id = $1', [id]);
      assert.match(await ask(), /news and tips/);
      assert.equal(await ask(), null);
      await assert.rejects(anon(ctx, 'select public.channel_whatsapp_invite($1) as r', [id]), /permission denied/);
    },
  },
  {
    name: 'the home card: after the first request, gone for good once closed, never for staff, and nothing extra in the answer while it is off',
    async run({ boss, ...ctx }) {
      const who = await newBuyer(ctx.admin);
      assert.equal('channel' in (await window(ctx, who)), false, 'no request yet');
      const give = (user) => ctx.admin.query("insert into public.requests (buyer_user_id, category_slug, area_slug, status, need_payload) values ($1, 'cleaning', 'lekki', 'active', '{}')", [user]);
      await give(who);
      assert.equal((await window(ctx, who)).channel, true);
      await turn(ctx, boss, false);
      assert.equal('channel' in (await window(ctx, who)), false);
      await turn(ctx, boss, true);
      await call(ctx.as, { userId: who }, "select public.channel_card_close('home')");
      await call(ctx.as, { userId: who }, "select public.channel_card_close('home')");
      assert.equal('channel' in (await window(ctx, who)), false);
      await give(boss.userId);
      assert.equal('channel' in (await window(ctx, boss.userId)), false);
      assert.equal('channel' in (await window(ctx, who, 'vendor')), false, 'not an approved vendor');
      await assert.rejects(call(ctx.as, { userId: who }, "select public.channel_card_close('welcome')"), /invalid_value/);
    },
  },
  {
    name: 'the approval notice has our address once for a person, and nothing while the Channel is off',
    async run({ boss, ...ctx }) {
      const v = await createVendor(ctx.admin, ctx.as);
      const plain = 'Leads are open. You can reply to them now.';
      const approve = async () => {
        await ctx.admin.query('delete from public.notifications where user_id = $1', [v.userId]);
        await setLocked(ctx.admin, "update public.vendor_profiles set status = 'pending_review' where id = $1", [v.profileId]);
        await setLocked(ctx.admin, "update public.vendor_profiles set status = 'approved' where id = $1", [v.profileId]);
        return (await row(ctx, "select body from public.notifications where user_id = $1 and event_type = 'vendor_status' and data ->> 'kind' = 'approved'", [v.userId])).body;
      };
      await turn(ctx, boss, false);
      assert.equal(await approve(), plain);
      await turn(ctx, boss, true);
      assert.match(await approve(), /^Leads are open\..*askalert\.com\/channel\?src=vendor_approved$/);
      assert.equal(await approve(), plain);
      assert.equal((await window(ctx, v.userId, 'vendor')).channel, true);
      assert.equal('channel' in (await window(ctx, v.userId)), false, 'no request of their own');
    },
  },
  {
    name: 'the post numbers: under 5 go together, a small rest is not shown, under 20 gives nothing, and only who asked and when is logged',
    async run({ boss, others, ...ctx }) {
      await ctx.admin.query('delete from public.requests');
      const add = (slug, n) => ctx.admin.query("insert into public.requests (buyer_user_id, category_slug, area_slug, status, need_payload, created_at) select $1, $2, 'lekki', 'active', '{}', '2026-12-23 12:00+00' from generate_series(1, $3)", [boss.userId, slug, n]);
      const ask = (who, from = '2026-12-21', to = '2026-12-27') => rpc(ctx, who, 'select public.admin_channel_numbers($1, $2) as r', [from, to]);
      await add('cleaning', 12);
      await add('catering', 4);
      await add('moving', 3);
      assert.deepEqual(await ask(boss), { enough: false });
      await add('tailoring', 5);
      const some = await ask(others[0]);
      assert.deepEqual(some.groups.map((g) => g.count), [12, 5]);
      assert.equal(some.other, 7);
      await ctx.admin.query("delete from public.requests where category_slug = 'catering'");
      assert.equal((await ask(boss)).other, null, 'three are not shown, and no total gives them away');
      assert.deepEqual(await ask(boss, '2026-12-14', '2026-12-20'), { enough: false });
      await assert.rejects(ask(boss, '2026-12-01', '2027-02-01'), /period_invalid/);
      for (const who of others.slice(1)) await assert.rejects(ask(who), /permission_denied/);
      const log = await row(ctx, "select payload from public.audit_log where action = 'channel_numbers_read' order by created_at desc limit 1");
      assert.deepEqual(Object.keys(log.payload).sort(), ['from', 'to']);
    },
  },
  {
    name: 'the rollbacks run and the migrations apply again, with everything off and empty',
    async run(ctx) {
      const sql = (dir, name, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000${name}${end}`, import.meta.url), 'utf8');
      await ctx.admin.query(sql('rollbacks', '533_channel_post_numbers', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '532_whatsapp_channel', '.down.sql'));
      assert.equal((await row(ctx, "select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname like '%channel_%' and proname ~ '(public|click|invite|card)$'")).n, 0);
      await ctx.admin.query(sql('migrations', '532_whatsapp_channel', '.sql'));
      await ctx.admin.query(sql('migrations', '533_channel_post_numbers', '.sql'));
      assert.deepEqual(await pub(ctx), { on: false, channel: null, community: null });
    },
  },
];
