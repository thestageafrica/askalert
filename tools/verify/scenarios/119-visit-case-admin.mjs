/**
 * Scenario 119: the admin side of a visit case. The system only recommends; an admin decides in one
 * action with a reason; refunds, the booking, the payout, the audit log and both people follow.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, notificationsFor, pay } from '../p13x-fixtures.mjs';
import { createAdmin } from '../helpers.mjs';

export const title = 'Visit cases: admin list, recommendation, one-click decision';

const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();

async function openCase(ctx, { arrived = false, ready = false } = {}) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hoursFromNow(72), '']);
  await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [bookingId, hoursFromNow(-0.2)]);
  if (ready) await call(ctx.as, w.buyer, 'select public.booking_buyer_ready($1)', [bookingId]);
  if (arrived) await call(ctx.as, q.vendor, 'select public.booking_vendor_arrive($1, null)', [bookingId]);
  await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [bookingId, hoursFromNow(-25)]);
  await ctx.admin.query('select public.process_booking_timers()');
  const c = (await ctx.admin.query("select * from public.visit_cases where booking_id = $1 and status = 'open'", [bookingId])).rows[0];
  assert.ok(c, 'a case is open');
  return { w, vendor: q.vendor, buyer: w.buyer, bookingId, caseId: c.id };
}

const decide = (ctx, who, x, outcome, amount, reason, strike = false) =>
  call(ctx.as, who, 'select public.admin_resolve_visit_case($1,$2,$3,$4,$5) as r', [x.caseId, outcome, amount, reason, strike]).then((r) => r.rows[0].r);
const refunds = async (ctx, id) =>
  (await ctx.admin.query(
    `select r.* from public.refunds r join public.payments p on p.id = r.payment_id
      where p.booking_id = $1 or p.inspection_booking_id = (select inspection_booking_id from public.bookings where id = $1)`, [id])).rows;
const booking = async (ctx, id) => (await ctx.admin.query('select * from public.bookings where id = $1', [id])).rows[0];

export const tests = [
  {
    name: 'the case carries a recommendation, the admins are told it, and only admins can list cases; phones only for the roles that call',
    async run(ctx) {
      const x = await openCase(ctx, { ready: true });
      const stored = (await ctx.admin.query('select recommendation from public.visit_cases where id = $1', [x.caseId])).rows[0].recommendation;
      assert.equal(stored.outcome, 'refund_full');
      assert.equal(stored.clear, true);
      const note = (await ctx.admin.query("select body from public.admin_notifications where dedupe_key = $1", ['visit_case_admin:' + x.caseId])).rows[0];
      assert.match(note.body, /Recommended: refund the buyer in full/);

      await ctx.admin.query("update public.profiles set phone_e164 = '+2348011112222' where id = $1", [x.buyer]);
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const ro = await createAdmin(ctx.admin, 'admin_readonly');
      await assert.rejects(call(ctx.as, x.buyer, "select public.admin_list_visit_cases('open')"), /permission_denied/);
      const rows = (await call(ctx.as, ops, "select public.admin_list_visit_cases('open') as r")).rows[0].r;
      const mine = rows.find((r) => r.id === x.caseId);
      assert.ok(mine);
      assert.equal(mine.recommendation.outcome, 'refund_full');
      assert.equal(mine.recommendation.fee_minor, FEE);
      assert.ok(mine.recommendation.checks.length >= 4);
      assert.ok(mine.buyer_phone, 'the operations admin can phone the buyer');
      const masked = (await call(ctx.as, ro, "select public.admin_list_visit_cases('open') as r")).rows[0].r.find((r) => r.id === x.caseId);
      assert.equal(masked.buyer_phone, null, 'a read-only admin does not get phone numbers');
      assert.equal(masked.vendor_phone, null);
    },
  },
  {
    name: 'accept the recommendation: a reason is needed, the buyer gets the whole fee back, the booking closes, the case is on the record, deciding twice does nothing',
    async run(ctx) {
      const x = await openCase(ctx, { ready: true });
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const sup = await createAdmin(ctx.admin, 'admin_support');
      await assert.rejects(call(ctx.as, sup, 'select public.admin_accept_visit_recommendation($1,$2)', [x.caseId, 'Spoke to both']), /permission_denied/);
      await assert.rejects(call(ctx.as, ops, 'select public.admin_accept_visit_recommendation($1,$2)', [x.caseId, 'ok']), /reason_required/);
      const r = (await call(ctx.as, ops, 'select public.admin_accept_visit_recommendation($1,$2) as r', [x.caseId, 'Phoned both, vendor confirmed he did not go'])).rows[0].r;
      assert.equal(r.outcome, 'refund_full');
      assert.equal(r.refunded_minor, FEE);
      const rf = await refunds(ctx, x.bookingId);
      assert.equal(rf.length, 1);
      assert.equal(rf[0].amount_minor, FEE);
      assert.equal((await booking(ctx, x.bookingId)).current_stage, 'cancelled');
      const c = (await ctx.admin.query('select * from public.visit_cases where id = $1', [x.caseId])).rows[0];
      assert.equal(c.status, 'closed');
      assert.equal(c.decision, 'refund_full');
      assert.match(c.decision_note, /Phoned both/);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'visit_case_decided' and record_id = $1", [x.caseId])).rows[0].n, 1);
      const told = await notificationsFor(ctx.admin, x.buyer, 'visit_resolved_refund_buyer');
      assert.equal(told.length, 1);
      assert.match(told[0].body, /refund of .* is approved and being processed/);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'visit_resolved_refund_vendor')).length, 1);
      await assert.rejects(decide(ctx, ops, x, 'refund_full', null, 'Trying again for the same case'), /case_not_open/);
      assert.equal((await refunds(ctx, x.bookingId)).length, 1, 'no second refund');
    },
  },
  {
    name: 'part refund: more than is left is refused; the amount asked goes back, the rest of the payout can go out, and a strike can be added',
    async run(ctx) {
      const x = await openCase(ctx, { ready: true });
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await assert.rejects(decide(ctx, ops, x, 'refund_partial', null, 'Part of the fee goes back'), /amount_required/);
      await assert.rejects(decide(ctx, ops, x, 'refund_partial', FEE + 100, 'Part of the fee goes back'), /refund_exceeds_payment/);
      const half = Math.floor(FEE / 2);
      const r = await decide(ctx, ops, x, 'refund_partial', half, 'Vendor arrived very late, half back', true);
      assert.equal(r.refunded_minor, half);
      assert.equal((await refunds(ctx, x.bookingId))[0].amount_minor, half);
      assert.equal((await booking(ctx, x.bookingId)).current_stage, 'cancelled');
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.vendor_strikes where booking_id = $1 and reason_code = 'admin_visit_case'", [x.bookingId])).rows[0].n, 1);
      const open = (await ctx.admin.query("select count(*)::int as n from public.payouts where booking_id = $1 and frozen", [x.bookingId])).rows[0].n;
      assert.equal(open, 0, 'the payout is no longer stopped');
    },
  },
  {
    name: 'pay the vendor: no refund, the booking closes, the payout is ready for the release screen',
    async run(ctx) {
      const x = await openCase(ctx, { arrived: true });
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const rec = (await call(ctx.as, ops, "select public.admin_list_visit_cases('open') as r")).rows[0].r.find((r) => r.id === x.caseId).recommendation;
      assert.equal(rec.outcome, 'pay_vendor');
      await decide(ctx, ops, x, 'pay_vendor', null, 'Vendor waited, buyer did not answer calls');
      assert.equal((await refunds(ctx, x.bookingId)).length, 0);
      assert.equal((await booking(ctx, x.bookingId)).current_stage, 'cancelled');
      const po = (await ctx.admin.query("select id, frozen, eligible_at from public.payouts where booking_id = $1 and status = 'pending'", [x.bookingId])).rows[0];
      assert.ok(po, 'the payout is waiting');
      assert.equal(po.frozen, false);
      assert.ok(new Date(po.eligible_at).getTime() <= Date.now() + 1000);
      const out = (await call(ctx.as, ops, 'select public.admin_release_payout($1) as r', [po.id])).rows[0].r;
      assert.equal(out.status, 'processing');
    },
  },
  {
    name: 'keep the visit as booked: nothing is refunded, the case closes, the payout is no longer stopped, and the booking stays open',
    async run(ctx) {
      const x = await openCase(ctx);
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await decide(ctx, ops, x, 'dismiss', null, 'Both sides met outside the app');
      assert.equal((await refunds(ctx, x.bookingId)).length, 0);
      assert.equal((await booking(ctx, x.bookingId)).current_stage, 'visit');
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.payouts where booking_id = $1 and frozen", [x.bookingId])).rows[0].n, 0);
      assert.equal((await ctx.admin.query('select status from public.visit_cases where id = $1', [x.caseId])).rows[0].status, 'closed');
    },
  },
  {
    name: 'no clear recommendation when both sides say they were there: accepting is refused, the admin decides by hand',
    async run(ctx) {
      const x = await openCase(ctx, { arrived: true, ready: true });
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const rec = (await call(ctx.as, ops, "select public.admin_list_visit_cases('open') as r")).rows[0].r.find((r) => r.id === x.caseId).recommendation;
      assert.equal(rec.outcome, 'review');
      assert.equal(rec.clear, false);
      await assert.rejects(call(ctx.as, ops, 'select public.admin_accept_visit_recommendation($1,$2)', [x.caseId, 'Trying to accept']), /no_clear_recommendation/);
      await assert.rejects(decide(ctx, ops, x, 'fly_away', null, 'Not a real outcome here'), /invalid_outcome/);
      await decide(ctx, ops, x, 'refund_full', null, 'Could not tell who was right, refund');
      assert.equal((await refunds(ctx, x.bookingId))[0].amount_minor, FEE);
    },
  },
  {
    name: 'a case nobody decides is raised with the admins again after 24 hours, once',
    async run(ctx) {
      const x = await openCase(ctx);
      await ctx.admin.query("update public.visit_cases set opened_at = timezone('utc', now()) - interval '25 hours' where id = $1", [x.caseId]);
      await ctx.admin.query('select public.process_booking_timers()');
      await ctx.admin.query('select public.process_booking_timers()');
      const n = (await ctx.admin.query('select count(*)::int as n from public.admin_notifications where dedupe_key = $1', ['visit_case_wait24:' + x.caseId])).rows[0].n;
      assert.equal(n, 1);
      assert.equal((await ctx.admin.query('select status from public.visit_cases where id = $1', [x.caseId])).rows[0].status, 'open', 'still waiting for an admin; nothing was refunded');
      assert.equal((await refunds(ctx, x.bookingId)).length, 0);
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
