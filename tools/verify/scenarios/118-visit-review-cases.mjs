/**
 * Scenario 118: a missed or late inspection visit is never cancelled or refunded by the system.
 * After the admin-set waiting time a case opens for the admins; the vendor can add the code after
 * checking in without it; the code box opens 2 hours before; both sides get their own reminders;
 * the vendor's list shows one row per inspection.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, notificationsFor, pay, plan } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';

export const title = 'Visit review cases: no automatic cancel or refund, code after check-in, reminders';

const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();

async function visitWorld(ctx, atHours) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hoursFromNow(72), '']);
  await setVisit(ctx, bookingId, atHours);
  return { w, vendor: q.vendor, buyer: w.buyer, bookingId };
}

const setVisit = (ctx, id, h) => ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [id, hoursFromNow(h)]);
const row = async (ctx, id) => (await ctx.admin.query('select * from public.bookings where id = $1', [id])).rows[0];
const timers = (ctx) => ctx.admin.query('select public.process_booking_timers()');
const cases = async (ctx, id) => (await ctx.admin.query('select * from public.visit_cases where booking_id = $1', [id])).rows;
const refunds = async (ctx, id) =>
  (await ctx.admin.query(
    `select r.id from public.refunds r join public.payments p on p.id = r.payment_id
      where p.booking_id = $1 or p.inspection_booking_id = (select inspection_booking_id from public.bookings where id = $1)`, [id])).rows;
const arrive = async (ctx, x, code) =>
  (await call(ctx.as, x.vendor, 'select public.booking_vendor_arrive($1, $2) as r', [x.bookingId, code ?? null])).rows[0].r;

export const tests = [
  {
    name: 'a late vendor is not cancelled: an hour past the visit time nothing happens',
    async run(ctx) {
      const x = await visitWorld(ctx, -1);
      await timers(ctx);
      const b = await row(ctx, x.bookingId);
      assert.equal(b.current_stage, 'visit');
      assert.equal((await refunds(ctx, x.bookingId)).length, 0, 'no refund');
      assert.equal((await cases(ctx, x.bookingId)).length, 0, 'no case yet');
      assert.equal(b.noshow_outcome, null);
    },
  },
  {
    name: 'after the waiting time a case opens, the payout stops, both sides are told, and nothing is refunded or cancelled',
    async run(ctx) {
      const x = await visitWorld(ctx, -25);
      await timers(ctx);
      await timers(ctx);
      const c = await cases(ctx, x.bookingId);
      assert.equal(c.length, 1, 'one case, however many times the timer runs');
      assert.equal(c[0].status, 'open');
      assert.equal(c[0].reason, 'nobody_checked_in');
      const b = await row(ctx, x.bookingId);
      assert.equal(b.current_stage, 'visit', 'the booking is not cancelled');
      assert.equal((await refunds(ctx, x.bookingId)).length, 0, 'no automatic refund');
      const frozen = (await ctx.admin.query("select count(*)::int as n from public.payouts where booking_id = $1 and frozen and status = 'pending'", [x.bookingId])).rows[0].n;
      assert.ok(frozen >= 1, 'the payout waits');
      assert.equal((await notificationsFor(ctx.admin, x.buyer, 'visit_under_review')).length, 1);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'visit_under_review')).length, 1);
      const p = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(p.visit_case_open, true);
    },
  },
  {
    name: 'the waiting time is an admin setting: only admin_super changes it, from 1 to 168 hours',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const patch = (h) => JSON.stringify({ visit_silence_hours: h });
      await assert.rejects(call(ctx.as, ops, 'select public.admin_update_booking_policy($1::jsonb, $2)', [patch(48), 'x']), /permission_denied/);
      await assert.rejects(call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [patch(0), 'x']), /patch_invalid/);
      await assert.rejects(call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [patch(500), 'x']), /patch_invalid/);
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [patch(48), 'longer wait']);
      try {
        const x = await visitWorld(ctx, -30);
        await timers(ctx);
        assert.equal((await cases(ctx, x.bookingId)).length, 0, '30 hours is inside a 48 hour wait');
        await setVisit(ctx, x.bookingId, -49);
        await timers(ctx);
        assert.equal((await cases(ctx, x.bookingId)).length, 1);
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [patch(24), 'reset']);
      }
      const audit = (await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'booking_policy_updated'")).rows[0].n;
      assert.ok(audit >= 2, 'the changes are on the record');
    },
  },
  {
    name: 'the vendor can add the buyer code after checking in without it, and a visit with the code never opens a case',
    async run(ctx) {
      const x = await visitWorld(ctx, 1.5);
      const lone = await arrive(ctx, x, null);
      assert.equal(lone.proof, 'vendor_only');
      const arrivedAt = (await row(ctx, x.bookingId)).arrived_at;

      const wrong = await arrive(ctx, x, '0000x');
      assert.equal(wrong.status, 'wrong_code');
      assert.equal((await row(ctx, x.bookingId)).arrival_proof, 'vendor_only');

      const code = (await plan(ctx.as, x.buyer, x.bookingId)).arrival_code;
      const good = await arrive(ctx, x, code);
      assert.equal(good.proof, 'code');
      assert.equal(good.upgraded, true);
      const b = await row(ctx, x.bookingId);
      assert.equal(b.arrival_proof, 'code');
      assert.equal(new Date(b.arrived_at).getTime(), new Date(arrivedAt).getTime(), 'the check-in time is kept');
      const keys = (await plan(ctx.as, x.vendor, x.bookingId)).timeline.map((t) => t.event_key);
      assert.ok(keys.includes('vendor_code_added'));

      await setVisit(ctx, x.bookingId, -30);
      await timers(ctx);
      assert.equal((await cases(ctx, x.bookingId)).length, 0, 'the visit was confirmed with the code');
      assert.equal((await arrive(ctx, x, code)).idempotent, true, 'a second time changes nothing');
    },
  },
  {
    name: 'the code box opens 2 hours before the visit',
    async run(ctx) {
      const x = await visitWorld(ctx, 3);
      assert.equal((await arrive(ctx, x, null)).status, 'too_early');
      assert.equal((await plan(ctx.as, x.vendor, x.bookingId)).checkin_opens_minutes, 120);
      await setVisit(ctx, x.bookingId, 1.9);
      assert.equal((await arrive(ctx, x, null)).ok, true);
    },
  },
  {
    name: 'a case closes by itself when the visit moves on, and the payout is released from the stop',
    async run(ctx) {
      const x = await visitWorld(ctx, -25);
      await timers(ctx);
      assert.equal((await cases(ctx, x.bookingId))[0].status, 'open');
      await arrive(ctx, x, null);
      // Visit done needs a check-in with the buyer's code; scenarios 108 and 133 cover that step.
      await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()), arrival_proof = 'code' where id = $1", [x.bookingId]);
      const v = (await row(ctx, x.bookingId)).state_version;
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1,$2)', [x.bookingId, v]);
      await timers(ctx);
      const c = (await cases(ctx, x.bookingId))[0];
      assert.equal(c.status, 'closed');
      assert.equal(c.closed_reason, 'moved_on');
      const frozen = (await ctx.admin.query("select count(*)::int as n from public.payouts where booking_id = $1 and frozen", [x.bookingId])).rows[0].n;
      assert.equal(frozen, 0, 'the payout is no longer stopped');
    },
  },
  {
    name: 'reminders: each person gets their own words, once, at the right time',
    async run(ctx) {
      const x = await visitWorld(ctx, 55 / 60);
      await timers(ctx);
      await timers(ctx);
      const b1 = await notificationsFor(ctx.admin, x.buyer, 'visit_rem_buyer_m60');
      assert.equal(b1.length, 1, 'once, even if the timer runs twice');
      assert.match(b1[0].body, /1 hour's time/);
      assert.match(b1[0].body, /Check in with the vendor on chat to be sure the vendor is on schedule/);
      const v1 = await notificationsFor(ctx.admin, x.vendor.userId, 'visit_rem_vendor_m60');
      assert.equal(v1.length, 1);
      assert.match(v1[0].body, /Message the buyer on chat/);
      assert.equal((await notificationsFor(ctx.admin, x.buyer, 'visit_rem_vendor_m60')).length, 0, 'not the vendor words');

      const two = await visitWorld(ctx, 1.9);
      await timers(ctx);
      assert.match((await notificationsFor(ctx.admin, two.buyer, 'visit_rem_buyer_m120'))[0].body, /Keep your arrival code ready/);
      assert.match((await notificationsFor(ctx.admin, two.vendor.userId, 'visit_rem_vendor_m120'))[0].body, /code box is open/);

      const late = await visitWorld(ctx, -0.6);
      await timers(ctx);
      assert.equal((await notificationsFor(ctx.admin, late.vendor.userId, 'visit_rem_vendor_p30')).length, 1);
      assert.equal((await notificationsFor(ctx.admin, late.buyer, 'visit_rem_buyer_p30')).length, 1);

      const checked = await visitWorld(ctx, -0.6);
      await arrive(ctx, checked, null);
      await timers(ctx);
      assert.equal((await notificationsFor(ctx.admin, checked.vendor.userId, 'visit_rem_vendor_code')).length, 1, 'the vendor is asked for the code');
      assert.equal((await notificationsFor(ctx.admin, checked.buyer, 'visit_rem_buyer_ready')).length, 1, 'the buyer is asked to say they are ready');
      assert.equal((await notificationsFor(ctx.admin, checked.vendor.userId, 'visit_rem_vendor_p30')).length, 0, 'no late notice once checked in');
    },
  },
  {
    name: 'the vendor list does not show an old inspection row beside a cancelled booking',
    async run(ctx) {
      const x = await visitWorld(ctx, 72);
      let rows = (await call(ctx.as, x.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      const booking = rows.find((r) => r.kind === 'booking' && r.id === x.bookingId);
      assert.ok(booking);
      const requestId = booking.request_id;
      const v = (await row(ctx, x.bookingId)).state_version;
      await call(ctx.as, x.buyer, 'select public.booking_cancel_visit($1, $2, $3)', [x.bookingId, v, 'Changed my mind']);
      // The old row stays in a live state, as it did when the refund path did not update it.
      await ctx.admin.query("update public.inspection_bookings set state = 'ARRIVED' where id = (select inspection_booking_id from public.bookings where id = $1)", [x.bookingId]);
      rows = (await call(ctx.as, x.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      const same = rows.filter((r) => r.request_id === requestId);
      assert.equal(same.length, 1, 'one row for the inspection, not a live-looking old one beside the cancelled booking');
      assert.equal(same[0].kind, 'booking');
      assert.equal(same[0].current_stage, 'cancelled');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
