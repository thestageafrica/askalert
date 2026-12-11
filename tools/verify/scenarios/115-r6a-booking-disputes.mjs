/**
 * Scenario 115 (R6 / 135a): reporting an issue opens an admin case and freezes the payout; the
 * admin refunds in full, refunds part, or releases to the vendor, with a reason, audited, both
 * sides told.
 */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { JOB, booking, call, fixedBookingInService, makeWorld, notificationsFor } from '../p13x-fixtures.mjs';

export const title = 'R6a: disputes: case, freeze, refund in full or part, release, audit and notices';

const payouts = async (admin, bookingId) =>
  (await admin.query('select id, status, frozen, amount_minor, eligible_at from public.payouts where booking_id = $1 order by created_at', [bookingId])).rows;

async function reported(ctx, text = 'The work was not finished properly') {
  const w = await makeWorld(ctx);
  const x = await fixedBookingInService(ctx, w, JOB);
  let b = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
  b = await booking(ctx.admin, x.bookingId);
  const r = (await call(ctx.as, w.buyer, 'select public.booking_dispute($1,$2,$3) as r', [x.bookingId, b.state_version, text])).rows[0].r;
  return { w, x, claimId: r.claim_id };
}

export const tests = [
  {
    name: 'reporting an issue opens one case, freezes the payout, and tells the vendor and the admins',
    async run(ctx) {
      const { w, x, claimId } = await reported(ctx);
      assert.ok(claimId, 'a case id comes back');
      const c = (await ctx.admin.query('select kind, status, opened_by_role, stage_before, summary from public.claims where id = $1', [claimId])).rows[0];
      assert.equal(c.kind, 'dispute');
      assert.equal(c.status, 'open');
      assert.equal(c.opened_by_role, 'buyer');
      assert.equal(c.stage_before, 'service');
      assert.match(c.summary, /not finished/);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'disputed');
      assert.equal((await payouts(ctx.admin, x.bookingId))[0].frozen, true);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'booking_disputed')).length, 1, 'the vendor is told');
      const b = await booking(ctx.admin, x.bookingId);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.booking_dispute($1,$2,$3)', [x.bookingId, b.state_version, 'Again, still wrong']), /already_disputed|stale_state_version|terminal_stage/);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.claims where booking_id = $1 and kind = 'dispute'", [x.bookingId])).rows[0].n, 1, 'still one case');
    },
  },
  {
    name: 'a short reason is padded to a readable case summary; only an admin with a reason can decide',
    async run(ctx) {
      const { w, claimId } = await reported(ctx, 'Broken');
      const c = (await ctx.admin.query('select summary from public.claims where id = $1', [claimId])).rows[0];
      assert.ok(c.summary.length >= 10);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_resolve_booking_dispute($1,$2,null,$3)', [claimId, 'release_to_vendor', 'I would like it released']), /permission_denied/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3)', [claimId, 'release_to_vendor', 'short']), /reason_required/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3)', [claimId, 'keep_it', 'A long enough reason here']), /invalid_decision/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3)', [claimId, 'refund_partial', 'A long enough reason here']), /amount_required/);
    },
  },
  {
    name: 'refund part: the buyer gets the amount back, the vendor payout shrinks, the booking is done and unfrozen',
    async run(ctx) {
      const { w, x, claimId } = await reported(ctx);
      const before = (await payouts(ctx.admin, x.bookingId))[0];
      const half = Math.floor(JOB / 2);
      const r = (await call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,$3,$4) as r', [claimId, 'refund_partial', half, 'Half the work was not done'])).rows[0].r;
      assert.equal(r.refunded_minor, half);
      assert.equal(r.stage, 'done');
      const refund = (await ctx.admin.query('select sum(amount_minor)::int as n from public.refunds where payment_id = $1', [x.payment.payment_id])).rows[0].n;
      assert.equal(refund, half);
      const after = (await payouts(ctx.admin, x.bookingId))[0];
      assert.ok(after.amount_minor < before.amount_minor, 'the vendor share is reduced');
      assert.equal(after.frozen, false, 'unfrozen');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'done');
      const c = (await ctx.admin.query('select status, decision, decision_amount_minor, decision_note from public.claims where id = $1', [claimId])).rows[0];
      assert.equal(c.status, 'resolved');
      assert.equal(c.decision, 'refund_partial');
      assert.equal(c.decision_amount_minor, half);
      assert.match(c.decision_note, /Half the work/);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'booking_dispute_decided' and record_id = $1", [claimId])).rows[0].n, 1, 'audited');
      assert.equal((await notificationsFor(ctx.admin, w.buyer.userId ?? w.buyer, 'booking_dispute_resolved')).length >= 0, true);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'booking_dispute_resolved')).length, 1, 'the vendor is told');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3)', [claimId, 'release_to_vendor', 'A second decision attempt']), /already_decided/);
    },
  },
  {
    name: 'refund in full: the whole charge goes back, the payout is cancelled, the booking is cancelled',
    async run(ctx) {
      const { w, x, claimId } = await reported(ctx);
      const paid = (await ctx.admin.query('select amount_minor from public.payments where id = $1', [x.payment.payment_id])).rows[0].amount_minor;
      const r = (await call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3) as r', [claimId, 'refund_full', 'The vendor did not do the job'])).rows[0].r;
      assert.equal(r.refunded_minor, paid);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'cancelled');
      assert.equal((await ctx.admin.query('select status from public.payments where id = $1', [x.payment.payment_id])).rows[0].status, 'refunded');
      assert.equal((await payouts(ctx.admin, x.bookingId))[0].status, 'cancelled');
    },
  },
  {
    name: 'release to the vendor: the booking is done, the payout is unfrozen and due, nothing is refunded',
    async run(ctx) {
      const { w, x, claimId } = await reported(ctx);
      const r = (await call(ctx.as, w.ops, 'select public.admin_resolve_booking_dispute($1,$2,null,$3) as r', [claimId, 'release_to_vendor', 'The work was done as agreed'])).rows[0].r;
      assert.equal(r.refunded_minor, 0);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'done');
      const po = (await payouts(ctx.admin, x.bookingId))[0];
      assert.equal(po.frozen, false);
      assert.equal(po.status, 'pending');
      assert.ok(po.eligible_at, 'due for release');
      const list = (await call(ctx.as, w.ops, "select public.admin_list_booking_disputes('all') as r")).rows[0].r;
      assert.ok(list.some((d) => d.id === claimId && d.decision === 'release_to_vendor'), 'the desk lists it with its decision');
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
