/**
 * Scenario 108: R2 (Prompt 133B). The visit has a tracked date and time that the vendor sets and
 * either side can ask to move; check-in is proved on the server; a missed visit is decided from
 * timestamps; cancellations follow the admin-set rules.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay, plan } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';

export const title = 'R2: visit time, reschedule, check-in, no-show and cancellation rules';

const days = (n) => new Date(Date.now() + n * 86400000).toISOString();

async function visitWorld(ctx, { setTime = true, daysAhead = 3 } = {}) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  if (setTime) {
    await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, days(daysAhead), '']);
  }
  return { w, q, vendor: q.vendor, buyer: w.buyer, bookingId };
}

const row = async (admin, id) => (await admin.query('select * from public.bookings where id = $1', [id])).rows[0];
const vendorCall = (ctx, x, sql, p) => call(ctx.as, x.vendor, sql, p).then((r) => r.rows[0]?.r);
const buyerCall = (ctx, x, sql, p) => call(ctx.as, x.buyer, sql, p).then((r) => r.rows[0]?.r);
const refundsFor = async (admin, bookingId) =>
  (await admin.query(
    `select r.* from public.refunds r join public.payments p on p.id = r.payment_id
      where p.booking_id = $1 or p.inspection_booking_id = (select inspection_booking_id from public.bookings where id = $1)
      order by r.created_at`, [bookingId])).rows;
const setVisitAt = (admin, id, iso) => admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [id, iso]);
const resolve = (admin, id) => admin.query('select public.booking_resolve_noshow($1) as r', [id]).then((r) => r.rows[0].r);
const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();

export const tests = [
  {
    name: 'the vendor sets the visit time; past, too far and non-vendor are refused; the inspection booking follows',
    async run(ctx) {
      const x = await visitWorld(ctx, { setTime: false });
      const set = (who, at) => call(ctx.as, who, 'select public.booking_set_visit_time($1, $2::timestamptz, $3) as r', [x.bookingId, at, 'note']);
      await assert.rejects(set(x.vendor, hoursFromNow(-5)), /visit_time_in_past/);
      await assert.rejects(set(x.vendor, days(60)), /visit_time_too_far/);
      await assert.rejects(set(x.buyer, days(2)), /not_authorised/);
      const at = days(2);
      assert.equal((await set(x.vendor, at)).rows[0].r.ok, true);
      const b = await row(ctx.admin, x.bookingId);
      assert.equal(new Date(b.visit_scheduled_at).getTime(), new Date(at).getTime());
      const ib = (await ctx.admin.query('select scheduled_at from public.inspection_bookings where id = $1', [b.inspection_booking_id])).rows[0];
      assert.equal(new Date(ib.scheduled_at).getTime(), new Date(at).getTime(), 'the inspection booking has the same time');
      // After the fee is paid a change needs the buyer.
      await assert.rejects(set(x.vendor, days(3)), /use_reschedule/);
      const keys = (await plan(ctx.as, x.vendor, x.bookingId)).timeline.map((t) => t.event_key);
      assert.ok(keys.includes('visit_time_set'));
    },
  },
  {
    name: 'reschedule: the other side answers, a decline keeps the time, the limit and the cut-off hold',
    async run(ctx) {
      const x = await visitWorld(ctx);
      const original = (await row(ctx.admin, x.bookingId)).visit_scheduled_at;
      const propose = (who, at) => call(ctx.as, who, 'select public.booking_propose_visit_change($1, $2::timestamptz, $3) as r', [x.bookingId, at, 'Traffic']).then((r) => r.rows[0].r);
      const respond = (who, id, ok) => call(ctx.as, who, 'select public.booking_respond_visit_change($1, $2) as r', [id, ok]).then((r) => r.rows[0].r);

      // Buyer asks; the buyer cannot answer their own request; the vendor declines.
      const p1 = await propose(x.buyer, days(4));
      await assert.rejects(respond(x.buyer, p1.change_id, true), /not_authorised/);
      let vp = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(vp.next_action.key, 'respond_visit_change');
      assert.equal(vp.visit_change.proposed_by_role, 'buyer');
      await respond(x.vendor, p1.change_id, false);
      assert.equal(new Date((await row(ctx.admin, x.bookingId)).visit_scheduled_at).getTime(), new Date(original).getTime(), 'a decline keeps the old time');

      // Vendor asks; the buyer accepts; the time moves and the count goes up.
      const newAt = days(5);
      const p2 = await propose(x.vendor, newAt);
      const bp = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(bp.next_action.key, 'respond_visit_change');
      await respond(x.buyer, p2.change_id, true);
      let b = await row(ctx.admin, x.bookingId);
      assert.equal(new Date(b.visit_scheduled_at).getTime(), new Date(newAt).getTime());
      assert.equal(b.visit_change_count, 1);

      // A second accepted change uses the last allowed one, a third is refused.
      const p3 = await propose(x.buyer, days(6));
      await respond(x.vendor, p3.change_id, true);
      await assert.rejects(propose(x.buyer, days(7)), /reschedule_limit_reached/);
      const events = (await plan(ctx.as, x.buyer, x.bookingId)).timeline.map((t) => t.event_key);
      assert.ok(events.includes('visit_rescheduled') && events.includes('visit_change_declined'));

      // The cut-off: a visit less than two hours away cannot be moved.
      const y = await visitWorld(ctx);
      await setVisitAt(ctx.admin, y.bookingId, hoursFromNow(1));
      await assert.rejects(
        call(ctx.as, y.buyer, 'select public.booking_propose_visit_change($1, $2::timestamptz, $3)', [y.bookingId, days(2), '']),
        /reschedule_too_late/,
      );
    },
  },
  {
    name: 'reminders are keyed to the visit time, so a moved visit gets new reminders',
    async run(ctx) {
      const x = await visitWorld(ctx);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(23.5));
      await ctx.admin.query('select public.process_booking_timers()');
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(23.4 + 24));
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(23.5));
      await ctx.admin.query('select public.process_booking_timers()');
      const n = (await ctx.admin.query(
        "select count(*)::int as n from public.booking_events where booking_id = $1 and event_key = 'visit_reminder_24h'", [x.bookingId])).rows[0].n;
      assert.ok(n >= 1 && n <= 2, 'reminders were written for the visit time');
    },
  },
  {
    name: 'check-in: too early is refused, wrong codes are counted and lock, no code is a vendor-only check-in, the right code proves both',
    async run(ctx) {
      const x = await visitWorld(ctx);
      const early = await vendorCall(ctx, x, 'select public.booking_vendor_arrive($1, null) as r', [x.bookingId]);
      assert.equal(early.status, 'too_early');
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(0.2));

      const tries = (await ctx.admin.query('select arrival_code_tries from public.booking_policy_settings')).rows[0].arrival_code_tries;
      for (let i = 0; i < tries; i += 1) {
        const r = await vendorCall(ctx, x, "select public.booking_vendor_arrive($1, '0000x') as r", [x.bookingId]);
        assert.equal(r.status, 'wrong_code');
      }
      assert.equal((await vendorCall(ctx, x, "select public.booking_vendor_arrive($1, '1111') as r", [x.bookingId])).status, 'locked');
      const lone = await vendorCall(ctx, x, 'select public.booking_vendor_arrive($1, null) as r', [x.bookingId]);
      assert.equal(lone.proof, 'vendor_only');
      assert.equal((await row(ctx.admin, x.bookingId)).arrival_proof, 'vendor_only');

      const y = await visitWorld(ctx);
      await setVisitAt(ctx.admin, y.bookingId, hoursFromNow(0.2));
      const code = (await buyerCall(ctx, y, 'select public.get_booking_plan($1) as r', [y.bookingId])).arrival_code;
      assert.match(code, /^[0-9]{4}$/);
      const good = await vendorCall(ctx, y, 'select public.booking_vendor_arrive($1, $2) as r', [y.bookingId, code]);
      assert.equal(good.proof, 'code');
      assert.equal((await buyerCall(ctx, y, 'select public.get_booking_plan($1) as r', [y.bookingId])).arrived_at != null, true);
    },
  },
  {
    name: 'the arrival gate: when the admin switches it on, the visit cannot be marked done without a check-in',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const x = await visitWorld(ctx);
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ require_arrival_before_visit_done: true }), 'gate on']);
      try {
        const v = (await row(ctx.admin, x.bookingId)).state_version;
        await assert.rejects(call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1,$2)', [x.bookingId, v]), /arrival_required/);
        await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(0.1));
        await vendorCall(ctx, x, 'select public.booking_vendor_arrive($1, null) as r', [x.bookingId]);
        const v2 = (await row(ctx.admin, x.bookingId)).state_version;
        await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1,$2)', [x.bookingId, v2]);
        assert.equal((await row(ctx.admin, x.bookingId)).current_stage, 'job_price');
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ require_arrival_before_visit_done: false }), 'gate off']);
      }
    },
  },
  {
    name: 'vendor no-show: buyer was ready, vendor never checked in: full refund, a strike, a priority rebook',
    async run(ctx) {
      const x = await visitWorld(ctx);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(0.2));
      await buyerCall(ctx, x, 'select public.booking_buyer_ready($1) as r', [x.bookingId]);
      assert.equal(await resolve(ctx.admin, x.bookingId), null, 'not decided before the grace time passes');
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(-1));
      assert.equal(await resolve(ctx.admin, x.bookingId), 'vendor_no_show');
      const b = await row(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'cancelled');
      const refunds = await refundsFor(ctx.admin, x.bookingId);
      assert.equal(refunds.length, 1);
      assert.equal(refunds[0].amount_minor, FEE, 'the whole fee is refunded');
      assert.ok(refunds[0].credit_note_number, 'with a credit note');
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.vendor_strikes where booking_id = $1', [x.bookingId])).rows[0].n, 1);
      const keys = (await plan(ctx.as, x.buyer, x.bookingId)).timeline.map((t) => t.event_key);
      assert.ok(keys.includes('priority_rebook_offered'));
      assert.equal(await resolve(ctx.admin, x.bookingId), null, 'deciding twice changes nothing');
      assert.equal((await refundsFor(ctx.admin, x.bookingId)).length, 1);
    },
  },
  {
    name: 'buyer no-show: the vendor checked in and waited: no refund, no strike, and the case is flagged for review',
    async run(ctx) {
      const x = await visitWorld(ctx);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(0.1));
      await vendorCall(ctx, x, 'select public.booking_vendor_arrive($1, null) as r', [x.bookingId]);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(-1));
      await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()) - interval '50 minutes' where id = $1", [x.bookingId]);
      assert.equal(await resolve(ctx.admin, x.bookingId), 'buyer_no_show');
      assert.equal((await refundsFor(ctx.admin, x.bookingId)).length, 0, 'the buyer is not refunded');
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.vendor_strikes where booking_id = $1', [x.bookingId])).rows[0].n, 0);
      const b = await row(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'cancelled');
      assert.ok(b.noshow_review_until, 'an admin can review it for a while');

      // An admin can overturn it within the window.
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await assert.rejects(call(ctx.as, ops, 'select public.admin_review_noshow($1, $2, $3)', [x.bookingId, 'refund_buyer', 'no']), /reason_required/);
      const out = (await call(ctx.as, ops, 'select public.admin_review_noshow($1, $2, $3) as r', [x.bookingId, 'refund_buyer', 'Buyer showed proof they were home'])).rows[0].r;
      assert.equal(out.refund_minor, FEE);
      assert.equal((await refundsFor(ctx.admin, x.bookingId)).length, 1);
    },
  },
  {
    name: 'neither checked in, or the evidence conflicts: full refund, no payout, flagged for admin review',
    async run(ctx) {
      const none = await visitWorld(ctx);
      await setVisitAt(ctx.admin, none.bookingId, hoursFromNow(-1));
      assert.equal(await resolve(ctx.admin, none.bookingId), 'no_evidence');
      assert.equal((await refundsFor(ctx.admin, none.bookingId))[0].amount_minor, FEE);
      assert.ok((await row(ctx.admin, none.bookingId)).noshow_review_until);

      const both = await visitWorld(ctx);
      await setVisitAt(ctx.admin, both.bookingId, hoursFromNow(0.1));
      await buyerCall(ctx, both, 'select public.booking_buyer_ready($1) as r', [both.bookingId]);
      await vendorCall(ctx, both, 'select public.booking_vendor_arrive($1, null) as r', [both.bookingId]);
      await setVisitAt(ctx.admin, both.bookingId, hoursFromNow(-1));
      await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()) - interval '50 minutes' where id = $1", [both.bookingId]);
      assert.equal(await resolve(ctx.admin, both.bookingId), 'conflict');
      assert.equal((await refundsFor(ctx.admin, both.bookingId))[0].amount_minor, FEE);
      const payout = (await ctx.admin.query(
        `select coalesce(sum(amount_minor),0)::int as n from public.payouts where booking_id = $1 and status in ('pending','processing','paid')`, [both.bookingId])).rows[0].n;
      assert.equal(payout, 0, 'no payout is left for the vendor');
    },
  },
  {
    name: 'both there with the code: nothing is decided, the visit goes ahead',
    async run(ctx) {
      const x = await visitWorld(ctx);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(0.1));
      const code = (await buyerCall(ctx, x, 'select public.get_booking_plan($1) as r', [x.bookingId])).arrival_code;
      await vendorCall(ctx, x, 'select public.booking_vendor_arrive($1, $2) as r', [x.bookingId, code]);
      await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(-1));
      await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()) - interval '50 minutes' where id = $1", [x.bookingId]);
      assert.equal(await resolve(ctx.admin, x.bookingId), null);
      assert.equal((await row(ctx.admin, x.bookingId)).current_stage, 'visit');
    },
  },
  {
    name: 'cancelling: early is a full refund, late is the fee less commission, a late vendor cancel refunds in full and gets a strike',
    async run(ctx) {
      const early = await visitWorld(ctx, { daysAhead: 3 });
      let v = (await row(ctx.admin, early.bookingId)).state_version;
      const e = await buyerCall(ctx, early, 'select public.booking_cancel_visit($1, $2, $3) as r', [early.bookingId, v, 'Changed my mind']);
      assert.equal(e.rule, 'buyer_cancel_early');
      assert.equal((await refundsFor(ctx.admin, early.bookingId))[0].amount_minor, FEE);
      assert.equal((await row(ctx.admin, early.bookingId)).current_stage, 'cancelled');

      const late = await visitWorld(ctx);
      await setVisitAt(ctx.admin, late.bookingId, hoursFromNow(5));
      const fee = (await ctx.admin.query(
        "select amount_minor, commission_minor from public.payments where purpose = 'inspection_fee' and (booking_id = $1 or inspection_booking_id = (select inspection_booking_id from public.bookings where id = $1))", [late.bookingId])).rows[0];
      v = (await row(ctx.admin, late.bookingId)).state_version;
      const l = await buyerCall(ctx, late, 'select public.booking_cancel_visit($1, $2, $3) as r', [late.bookingId, v, 'Cannot make it']);
      assert.equal(l.rule, 'buyer_cancel_late');
      assert.equal((await refundsFor(ctx.admin, late.bookingId))[0].amount_minor, fee.amount_minor - fee.commission_minor);

      const vend = await visitWorld(ctx);
      await setVisitAt(ctx.admin, vend.bookingId, hoursFromNow(4));
      v = (await row(ctx.admin, vend.bookingId)).state_version;
      const vc = await vendorCall(ctx, vend, 'select public.booking_cancel_visit($1, $2, $3) as r', [vend.bookingId, v, 'Van broke down']);
      assert.equal(vc.rule, 'vendor_cancelled');
      assert.equal((await refundsFor(ctx.admin, vend.bookingId))[0].amount_minor, FEE);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.vendor_strikes where booking_id = $1', [vend.bookingId])).rows[0].n, 1);

      // Not a party: refused. A stale screen: refused.
      const z = await visitWorld(ctx);
      await assert.rejects(call(ctx.as, await makeWorld(ctx).then((m) => m.buyer), 'select public.booking_cancel_visit($1, 1, $2)', [z.bookingId, '']), /not_authorised/);
      await assert.rejects(buyerCall(ctx, z, 'select public.booking_cancel_visit($1, 1, $2) as r', [z.bookingId, '']), /stale_state/);
    },
  },
  {
    name: 'the figures are admin settings: changing the grace time changes the decision, with an audit entry',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ checkin_grace_minutes: 120 }), 'longer grace']);
      try {
        const x = await visitWorld(ctx);
        await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(-1));
        assert.equal(await resolve(ctx.admin, x.bookingId), null, 'one hour late is still inside a two hour grace');
        await setVisitAt(ctx.admin, x.bookingId, hoursFromNow(-3));
        assert.equal(await resolve(ctx.admin, x.bookingId), 'no_evidence');
        const audit = (await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'booking_policy_updated'")).rows[0].n;
        assert.ok(audit >= 1);
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ checkin_grace_minutes: 20 }), 'reset']);
      }
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
