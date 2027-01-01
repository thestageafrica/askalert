/** Scenario 593: the WhatsApp window (migration 507): what a person sees, when the pull-up asks, and the bot's answer to "Hi". */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createVendor } from '../helpers.mjs';
import { call, makeWorld, newBuyer as buyerId, seedLead } from '../p13x-fixtures.mjs';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { newNumber, waPhone } from '../wa-client.mjs';

export const title = 'The WhatsApp window: open, ending soon, closed, the pull-up and its waits, and the answer to "Hi"';

const on = (ctx, yes = true) => ctx.admin.query("update public.feature_switches set enabled = $1 where key = 'window_prompt_enabled'", [yes]);
const reach = (ctx, mode = 'live', keys = []) => ctx.as({ role: 'service_role' }, (c) => c.query('select public.record_whatsapp_reach($1, $2)', [mode, keys]));
const look = (ctx, who, side) => rpc(ctx, who, 'select public.my_whatsapp_window($1) as r', [side]);
const tap = (ctx, who, side, action) => call(ctx.as, who, 'select public.whatsapp_window_tap($1, $2)', [side, action]);
/** Their last message was this long ago. */
const wrote = (ctx, id, ago) => ctx.admin.query('update public.whatsapp_identities set last_inbound_at = now() - $2::interval where id = $1', [id, ago]);
const newBuyer = async (admin) => ({ userId: await buyerId(admin) });

async function onWhatsApp(ctx, userId, ago = '1 hour') {
  const phone = `+${newNumber()}`;
  await ctx.admin.query('insert into public.verified_phones (user_id, phone_e164) values ($1, $2)', [userId, phone]);
  const id = (await row(ctx, "insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at, identity_state) values ($1, 'h593-' || $1, $2, now(), now() - $3::interval, 'linked') returning id", [phone, userId, ago])).id;
  return { id, phone, waId: phone.slice(1) };
}
const linkVendor = (ctx, w, id) => ctx.admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id) values ($1, $2)', [w.vendor.profileId, id]);
/** A buyer with an open request and a vendor with alerts on, both on WhatsApp. */
async function pair(ctx, ago) {
  await on(ctx);
  await reach(ctx);
  const made = await makeWorld(ctx);
  const w = { ...made.created, buyer: { userId: made.buyer }, vendor: await createVendor(ctx.admin, ctx.as, { status: 'approved' }) };
  const buyerWa = await onWhatsApp(ctx, w.buyer.userId, ago);
  const vendorWa = await onWhatsApp(ctx, w.vendor.userId, ago);
  await linkVendor(ctx, w, vendorWa.id);
  return { ...w, buyerWa, vendorWa };
}
/** Moves every tap of a person back in time. */
const later = (ctx, who, by) => ctx.admin.query('update public.whatsapp_window_taps set created_at = created_at - $2::interval where user_id = $1', [who.userId, by]);

export const tests = [
  {
    name: 'The switch starts off, and while it is off nothing shows and nothing is stored',
    async run(ctx) {
      const text = readFileSync(new URL('../../../supabase/migrations/20261211000507_whatsapp_window.sql', import.meta.url), 'utf8');
      assert.match(text, /'window_prompt_enabled', false/);
      const w = await pair(ctx, '30 hours');
      await on(ctx, false);
      assert.deepEqual(await look(ctx, w.vendor, 'vendor'), { enabled: false, card: 'none', muted: false });
      await tap(ctx, w.vendor, 'vendor', 'dismissed');
      assert.equal((await row(ctx, 'select count(*)::int as n from public.whatsapp_window_taps where user_id = $1', [w.vendor.userId])).n, 0);
    },
  },
  {
    name: 'Open, ending soon and closed, for both sides; 24 full hours from the last message',
    async run(ctx) {
      const w = await pair(ctx, '1 hour');
      for (const [who, side, wa] of [[w.vendor, 'vendor', w.vendorWa], [w.buyer, 'buyer', w.buyerWa]]) {
        let s = await look(ctx, who, side);
        assert.deepEqual([s.card, s.state, s.pull_up], ['full', 'open', false]);
        assert.equal(Math.round((Date.parse(s.closes_at) - Date.parse(s.last_message_at)) / 3600_000), 24);
        await wrote(ctx, wa.id, '21 hours 5 minutes');
        s = await look(ctx, who, side);
        assert.deepEqual([s.state, s.pull_up], ['ending', false]);
        await wrote(ctx, wa.id, '24 hours 1 minute');
        s = await look(ctx, who, side);
        assert.deepEqual([s.state, s.pull_up], ['closed', true]);
      }
    },
  },
  {
    name: 'A buyer with nothing open gets the slim line and no pull-up; a vendor who is not approved or paused alerts gets nothing',
    async run(ctx) {
      const w = await pair(ctx, '30 hours');
      const idle = await newBuyer(ctx.admin);
      await onWhatsApp(ctx, idle.userId, '30 hours');
      const s = await look(ctx, idle, 'buyer');
      assert.deepEqual([s.card, s.state, s.pull_up], ['line', 'closed', false]);
      assert.equal((await look(ctx, idle, 'vendor')).card, 'none');
      await ctx.admin.query('update public.vendor_whatsapp_links set alerts_paused = true where vendor_profile_id = $1', [w.vendor.profileId]);
      assert.equal((await look(ctx, w.vendor, 'vendor')).card, 'none');
    },
  },
  {
    name: 'Never for a number that cannot get an answer: allowlist, off, unknown or old mode, STOP, unreachable, alerts off, not verified',
    async run(ctx) {
      const w = await pair(ctx, '30 hours');
      const card = async () => (await look(ctx, w.buyer, 'buyer')).card;
      assert.equal(await card(), 'full');
      await reach(ctx, 'allowlist', [w.vendorWa.phone]);
      assert.equal(await card(), 'none');
      assert.equal((await look(ctx, w.vendor, 'vendor')).card, 'full');
      await reach(ctx, 'allowlist', [w.buyerWa.phone]);
      assert.equal(await card(), 'full');
      for (const mode of ['off', 'shadow']) { await reach(ctx, mode); assert.equal(await card(), 'none'); }
      await reach(ctx);
      await ctx.admin.query("update public.whatsapp_reply_reach set checked_at = now() - interval '3 hours'");
      assert.equal(await card(), 'none');
      await ctx.admin.query('delete from public.whatsapp_reply_reach');
      assert.equal(await card(), 'none');
      await reach(ctx);
      for (const set of ['opted_out_at = now()', 'unreachable = true', 'blocked = true']) {
        const back = set.startsWith('opted') ? 'opted_out_at = null' : set.replace('true', 'false');
        await ctx.admin.query(`update public.whatsapp_identities set ${set} where id = $1`, [w.buyerWa.id]);
        assert.equal(await card(), 'none', set);
        await ctx.admin.query(`update public.whatsapp_identities set ${back} where id = $1`, [w.buyerWa.id]);
      }
      await call(ctx.as, w.buyer, "select public.set_notification_pref('buyer', 'whatsapp', null, false)");
      assert.equal(await card(), 'none');
      await call(ctx.as, w.buyer, "select public.set_notification_pref('buyer', 'whatsapp', null, true)");
      await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [w.buyer.userId]);
      assert.equal(await card(), 'none');
    },
  },
  {
    name: 'After "Not now": 12 hours, 12 hours, 3 days, then 7 days, and never again after 14 days; a new message starts afresh',
    async run(ctx) {
      const w = await pair(ctx, '60 days');
      const asks = async () => (await look(ctx, w.vendor, 'vendor')).pull_up;
      const no = () => tap(ctx, w.vendor, 'vendor', 'dismissed');
      assert.equal(await asks(), true);
      for (const wait of ['12 hours', '12 hours', '3 days', '7 days']) {
        await no();
        await later(ctx, w.vendor, `${wait}`.replace(/^(\d+)/, (n) => String(Number(n) - 1)));
        assert.equal(await asks(), false, `before ${wait}`);
        await later(ctx, w.vendor, wait.includes('days') ? '1 day' : '1 hour');
        assert.equal(await asks(), true, `after ${wait}`);
      }
      await no();
      await later(ctx, w.vendor, '8 days');
      assert.equal(await asks(), false, 'more than 14 days after the first one');
      await wrote(ctx, w.vendorWa.id, '25 hours');
      await ctx.admin.query("update public.whatsapp_window_taps set created_at = created_at - interval '30 days' where user_id = $1", [w.vendor.userId]);
      assert.equal(await asks(), true);
    },
  },
  {
    name: 'The waits are settings, and "Do not remind me" stops the pull-up on that side only',
    async run(ctx) {
      const w = await pair(ctx, '30 hours');
      const listed = (await rpc(ctx, await staff(ctx, 'admin_super'), 'select public.admin_get_usage_settings() as r')).settings.filter((s) => s.group === 'window');
      assert.deepEqual(Object.fromEntries(listed.map((s) => [s.key, s.value])), {
        window_gap_1_hours: 12, window_dismiss_steps: 3, window_gap_2_days: 3, window_gap_3_days: 7, window_reminder_max: 3, window_stop_days: 14, window_ending_hours: 3,
      });
      await tap(ctx, w.buyer, 'buyer', 'dismissed');
      await later(ctx, w.buyer, '2 hours');
      assert.equal((await look(ctx, w.buyer, 'buyer')).pull_up, false);
      await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'window_gap_1_hours'");
      assert.equal((await look(ctx, w.buyer, 'buyer')).pull_up, true);
      await ctx.admin.query("update public.price_settings set value_minor = 12 where key = 'window_gap_1_hours'");
      await tap(ctx, w.vendor, 'vendor', 'mute');
      let s = await look(ctx, w.vendor, 'vendor');
      assert.deepEqual([s.card, s.muted, s.pull_up], ['full', true, false]);
      await tap(ctx, w.vendor, 'vendor', 'unmute');
      s = await look(ctx, w.vendor, 'vendor');
      assert.deepEqual([s.muted, s.pull_up], [false, true]);
    },
  },
  {
    name: 'The time only moves forward, and the signal for an open screen reaches its owner alone',
    async run(ctx) {
      const w = await pair(ctx, '30 hours');
      const ensure = (at) => ctx.as({ role: 'service_role' }, (c) => c.query("select public.whatsapp_identity_ensure($1, 'h593-' || $1, null, $2::timestamptz, 'v1', null, null)", [w.buyerWa.phone, at]));
      const now = new Date(Date.now() - 60_000).toISOString();
      await ensure(now);
      await ensure(new Date(Date.now() - 5 * 3600_000).toISOString());
      const at = (await row(ctx, 'select last_inbound_at from public.whatsapp_identities where id = $1', [w.buyerWa.id])).last_inbound_at;
      assert.equal(at.toISOString(), now);
      assert.equal((await look(ctx, w.buyer, 'buyer')).state, 'open');
      const mine = (who) => call(ctx.as, who, 'select * from public.whatsapp_window_signals where user_id = $1', [w.buyer.userId]);
      const own = (await mine(w.buyer)).rows;
      assert.equal(own.length, 1);
      assert.deepEqual(Object.keys(own[0]).sort(), ['last_message_at', 'user_id']);
      assert.equal((await mine(w.vendor)).rows.length, 0);
      for (const table of ['whatsapp_window_taps', 'whatsapp_window_mutes', 'whatsapp_reply_reach']) {
        await assert.rejects(call(ctx.as, w.buyer, `select * from public.${table}`), /permission denied/);
      }
      for (const sql of ["select public.record_whatsapp_reach('live', '{}')", `select public.whatsapp_hi_opens_window('${w.buyerWa.id}')`, `select public.whatsapp_can_reply_to('${w.buyer.userId}')`]) {
        await assert.rejects(call(ctx.as, w.buyer, sql), /permission denied/);
      }
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.my_whatsapp_window('buyer')")), /permission denied/);
    },
  },
  {
    name: '"Hi" gets the short answer; a vendor’s "Hi" does not go to the buyer of an open lead; with the switch off the menu comes',
    async run(ctx) {
      const w = await pair(ctx, '30 hours');
      await seedLead(ctx.admin, w, w.vendor.profileId);
      for (const wa of [w.buyerWa, w.vendorWa]) {
        const phone = await waPhone(ctx.admin, { waId: wa.waId });
        try {
          const before = (await row(ctx, "select count(*)::int as n from public.messages where sender_role = 'vendor'")).n;
          assert.equal((await phone.say('Hi')).text, "You're set. We'll message you here.");
          assert.equal((await row(ctx, "select count(*)::int as n from public.messages where sender_role = 'vendor'")).n, before);
        } finally { await phone.close(); }
      }
      assert.equal((await look(ctx, w.vendor, 'vendor')).state, 'open');
      await on(ctx, false);
      const phone = await waPhone(ctx.admin, { waId: w.buyerWa.waId });
      try { assert.match((await phone.say('Hi')).text, /Welcome back/); } finally { await phone.close(); }
    },
  },
  {
    name: '"Hi" inside a live chat goes to that chat, and a request half way through keeps its question',
    async run(ctx) {
      const w = await pair(ctx, '1 hour');
      const conversation = (await rpc(ctx, w.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [w.request_id, w.vendor.profileId])).conversation_id;
      await call(ctx.as, w.vendor, "select public.conversation_send($1, 'Good day, when should I come?')", [conversation]);
      const phone = await waPhone(ctx.admin, { waId: w.buyerWa.waId });
      try {
        assert.doesNotMatch((await phone.say('Hi')).text, /You're set/);
        assert.equal((await row(ctx, "select body from public.messages where conversation_id = $1 and sender_role = 'buyer' order by seq desc limit 1", [conversation]))?.body, 'Hi');
      } finally { await phone.close(); }
      const other = await newBuyer(ctx.admin);
      const wa = await onWhatsApp(ctx, other.userId);
      const second = await waPhone(ctx.admin, { waId: wa.waId });
      try {
        await second.say('I need AC repair in Lekki');
        assert.doesNotMatch((await second.say('Hi')).text, /You're set/);
      } finally { await second.close(); }
    },
  },
  {
    name: 'Admin sees counts per day, and nothing about who',
    async run(ctx) {
      const w = await pair(ctx, '1 hour');
      const s = await staff(ctx, 'admin_support');
      const before = await rpc(ctx, s, 'select public.admin_whatsapp_window_stats(7) as r');
      await tap(ctx, w.buyer, 'buyer', 'opened');
      await tap(ctx, w.buyer, 'buyer', 'opened');
      await tap(ctx, w.vendor, 'vendor', 'dismissed');
      const phone = await waPhone(ctx.admin, { waId: w.buyerWa.waId });
      try { await phone.say('Hi'); } finally { await phone.close(); }
      const after = await rpc(ctx, s, 'select public.admin_whatsapp_window_stats(7) as r');
      assert.equal(after.days.length, 7);
      assert.equal(after.days[0].opened, before.days[0].opened + 1);
      assert.equal(after.days[0].dismissed, before.days[0].dismissed + 1);
      assert.equal(after.days[0].open, before.days[0].open + 1);
      assert.ok(after.open_now >= 2);
      assert.equal(after.reply_mode, 'live');
      const text = JSON.stringify(after);
      for (const secret of [w.buyer.userId, w.buyerWa.phone, 'Hi']) assert.ok(!text.includes(secret));
      await assert.rejects(rpc(ctx, w.buyer, 'select public.admin_whatsapp_window_stats(7) as r'), /not_authorised/);
      await on(ctx, false);
    },
  },
];
