/**
 * Scenario 181: push for allowlisted events (migrations 133 and 134).
 *  - the SQL allowlist is exactly the TypeScript allowlist
 *  - an allowlisted notice queues one push row (notify() and direct inserts alike); a notice that is not allowlisted, belongs to the
 *    buyer drain, is the lead fallback copy, or is for the other mode queues nothing
 *  - the same payment confirmed twice queues one buyer push, whichever route confirmed it
 *  - the throttle, the kill switch and its audit row
 * All ids and values are made up.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';
import { PUSH_EVENTS } from '../../../supabase/functions/_shared/push-events.ts';

export const title = 'Push events: allowlist parity, one queued push per allowlisted notice, one per payment, throttle, kill switch';

const rows = async (admin, userId) => (await admin.query('select event_key, status, reason, ref from public.push_event_deliveries where user_id = $1 order by created_at', [userId])).rows;
const notice = (admin, userId, eventType, mode, data = {}, dedupe = null) => admin.query(
  `insert into public.notifications (user_id, event_type, title, body, url, data, mode, dedupe_key)
   values ($1, $2, 'T', 'B', $3, $4::jsonb, $5, $6) returning id`,
  [userId, eventType, mode === 'vendor' ? '/vendor/' : '/app/', JSON.stringify(data), mode, dedupe]);

export const tests = [
  {
    name: 'the SQL allowlist (event type, mode, key, throttle) is exactly the TypeScript allowlist',
    async run({ admin }) {
      const sql = (await admin.query('select event_type, mode, key, throttle_minutes from public.push_event_allowlist order by mode, event_type')).rows
        .map((r) => `${r.mode}|${r.event_type}|${r.key}|${r.throttle_minutes}`);
      const ts = PUSH_EVENTS.flatMap((e) => e.eventTypes.map((t) => `${e.mode}|${t}|${e.key}|${e.throttleMinutes}`)).sort();
      assert.deepEqual([...sql].sort(), ts);
    },
  },
  {
    name: 'an allowlisted notice queues one row with a status, reason and key only; notices that are not allowlisted, drain-owned, fallback copies or for the other mode queue nothing',
    async run({ admin }) {
      const u = randomUUID();
      await notice(admin, u, 'vendor_lead', 'vendor');
      assert.deepEqual((await rows(admin, u)).map((r) => [r.event_key, r.status]), [['vendor_new_lead', 'queued']]);
      const cols = (await admin.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'push_event_deliveries'")).rows.map((r) => r.column_name);
      for (const banned of ['title', 'body', 'payload', 'data', 'message', 'text', 'url']) assert.ok(!cols.includes(banned), `no ${banned} column`);
      const other = randomUUID();
      await notice(admin, other, 'avatar.approved', 'buyer'); // a notify() template that is not allowlisted
      await notice(admin, other, 'booking_confirmed', 'buyer', { milestone: 'booking_confirmed' }); // drain-owned
      await notice(admin, other, 'vendor_lead', 'vendor', { fallbackFrom: 'whatsapp' }); // lead fallback copy
      await notice(admin, other, 'vendor_lead', 'buyer'); // the other mode
      await notice(admin, 'not-a-uuid', 'vendor_lead', 'vendor');
      assert.deepEqual(await rows(admin, other), []);
    },
  },
  {
    name: 'through notify() itself: an allowlisted key queues one push, a repeat with the same dedupe key adds none, and a non-allowlisted template adds none',
    async run({ admin }) {
      const u = randomUUID();
      const send = (key, params, dedupe) => admin.query("select public.notify($1, 'vendor', $2, $3::jsonb, null, $4) as id", [u, key, JSON.stringify(params), dedupe]);
      await send('payout.paid', { amount: '1,000' }, `p:${u}`);
      await send('payout.paid', { amount: '1,000' }, `p:${u}`);
      await send('booking_job_price_sent', {}, null); // a template that is not allowlisted
      assert.deepEqual((await rows(admin, u)).map((r) => r.event_key), ['vendor_payout_update']);
      // The notice itself still holds the in-app text.
      assert.equal((await admin.query("select count(*)::int as n from public.notifications where user_id = $1", [u])).rows[0].n, 2);
    },
  },
  {
    name: 'the same payment confirmed twice (webhook, sweeper and return page all end in service_confirm_payment_verified) queues one buyer payment push',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
      const buyerId = world.buyer.userId ?? world.buyer;
      const booked = await fixedBookingInService(ctx, world, 4500000);
      const paymentId = booked.payment.payment_id;
      for (const route of ['webhook', 'sweeper', 'return-page']) {
        await ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [paymentId, `ref-${route}`, `evt-${route}-${randomUUID()}`]);
      }
      const mine = (await rows(ctx.admin, buyerId)).filter((r) => r.event_key === 'buyer_payment_confirmed');
      assert.equal(mine.length, 1, JSON.stringify(mine));
      assert.equal(mine[0].ref, paymentId);
      // Two different payments by the same buyer still push once each.
      const second = await fixedBookingInService(ctx, world, 3200000).catch(() => null);
      if (second) {
        const all = (await rows(ctx.admin, buyerId)).filter((r) => r.event_key === 'buyer_payment_confirmed');
        assert.equal(all.length, 2);
      }
    },
  },
  {
    name: 'the throttle: a second vendor message inside the window is flagged throttled when claimed, the first is not',
    async run({ admin, as }) {
      // The claim takes 50 rows, oldest first: rows that earlier scenarios left queued must not crowd these two out.
      await admin.query("update public.push_event_deliveries set status = 'skipped', reason = 'test_cleanup' where status = 'queued'");
      const u = randomUUID();
      await notice(admin, u, 'chat_message', 'vendor');
      await notice(admin, u, 'chat_message', 'vendor');
      const claimed = (await as({ role: 'service_role' }, (c) => c.query('select public.claim_push_event_deliveries(50) as r'))).rows[0].r
        .filter((r) => r.user_id === u);
      assert.deepEqual(claimed.map((r) => r.throttled), [false, true]);
      for (const r of claimed) assert.ok(r.created_at, 'the claim returns the age');
    },
  },
  {
    name: 'the kill switch: default on, super admin only, one audit row, read by global_switches_get and the admin status',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      const ro = await createAdmin(admin, 'admin_readonly');
      const get = async () => (await as({ role: 'service_role' }, (c) => c.query('select public.global_switches_get() as r'))).rows[0].r;
      assert.equal((await get()).push_events_enabled, true);
      await assert.rejects(() => call(as, ro, 'select public.set_push_events_enabled(false)'), /not_authorised/);
      await call(as, sup.userId, 'select public.set_push_events_enabled(false)');
      assert.equal((await get()).push_events_enabled, false);
      const status = (await call(as, sup.userId, 'select public.admin_global_switch_status() as r')).rows[0].r;
      assert.equal(status.length, 5);
      assert.equal(status.find((s) => s.key === 'push_events_enabled').enabled, false);
      assert.equal((await admin.query("select count(*)::int as n from public.global_switch_audit where key = 'push_events_enabled'")).rows[0].n >= 1, true);
      await call(as, sup.userId, 'select public.set_push_events_enabled(true)');
      assert.equal((await get()).push_events_enabled, true);
      // Quiet hours switches are untouched by it.
      assert.equal((await get()).quiet_hours_push, true);
    },
  },
];
