/**
 * Scenario 129: the inspection share waits for the job price and an admin's approval; no refund runs by
 * itself; a missing price becomes a case; fee limits are enforced; repeated pairs are flagged.
 */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { FEE, addQuote, booking, call, choose, makeWorld, pay, plan } from '../p13x-fixtures.mjs';

export const title = 'Inspection money: conditional release, admin-only refunds, price cases, fee limits, flags';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const rpc = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const payout = (ctx, bookingId) =>
  one(ctx, "select * from public.payouts where booking_id = $1 and stage = 'inspection_fee'", [bookingId]);
const refunds = (ctx, paymentId) =>
  ctx.admin.query('select * from public.refunds where payment_id = $1', [paymentId]).then((r) => r.rows);

/** Fee paid and the visit marked done: the booking waits for the job price. */
async function atJobPrice(ctx) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  const feePayment = await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)',
    [bookingId, new Date(Date.now() + 3 * 86400000).toISOString(), '']);
  // Visit done needs a check-in with the buyer's code; scenarios 108 and 133 cover that step.
  await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()), arrival_proof = 'code' where id = $1", [bookingId]);
  const b = await booking(ctx.admin, bookingId);
  await call(ctx.as, q.vendor, 'select public.booking_vendor_mark_visit_done($1, $2)', [bookingId, b.state_version]);
  return { w, vendor: q.vendor, buyer: w.buyer, bookingId, feePayment };
}

async function sendPrice(ctx, x) {
  const b = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, x.vendor, 'select public.booking_vendor_send_job_quote($1, $2, $3::jsonb, $4)',
    [x.bookingId, b.state_version, JSON.stringify([{ name: 'Labour', amount_minor: 3_000_000 }]), '']);
}

const releaseDue = (ctx) => ctx.admin.query('select public.process_booking_timers()');

export const tests = [
  {
    name: 'a fee outside the range is refused by the server and the range is in the error; an area tier overrides it',
    async run(ctx) {
      const w = await makeWorld(ctx, { min: 500000, max: 1000000 });
      await assert.rejects(addQuote(ctx, w, { type: 'inspection', amount: 400000 }), /inspection_fee_out_of_range.*5,000.*10,000/);
      await assert.rejects(addQuote(ctx, w, { type: 'inspection', amount: 1100000 }), /inspection_fee_out_of_range/);
      await call(ctx.as, w.ops, "select public.admin_set_fee_tier('lagos:lekki', 'premium')");
      await call(ctx.as, await createAdmin(ctx.admin, 'admin_super'), "select public.admin_set_fee_limit($1, $2, 'premium', 900000, 2000000, 'test limit')", [w.cat, w.svc]);
      await assert.rejects(addQuote(ctx, w, { type: 'inspection', amount: 500000 }), /inspection_fee_out_of_range/);
      await addQuote(ctx, w, { type: 'inspection', amount: 1500000 });
      await call(ctx.as, w.ops, "select public.admin_set_fee_tier('lagos:lekki', '')");
      const seeded = await one(ctx, "select inspection_fee_min_minor as lo, inspection_fee_max_minor as hi from public.catalog_service_rules where category_slug = 'home-care' and service_slug = 'plumbing'");
      assert.deepEqual([seeded.lo, seeded.hi], [500000, 1000000]);
    },
  },
  {
    name: 'the platform share is 20% with a minimum, never more than the fee',
    async run(ctx) {
      const split = async (amount) => (await one(ctx,
        `select public.split_payment($1, 'inspection_fee', '{"insp_fee_platform_share_pct":20,"insp_fee_platform_min_minor":100000}'::jsonb) as r`, [amount])).r;
      assert.equal((await split(2_500_000)).commission_minor, 500_000);
      assert.equal((await split(300_000)).commission_minor, 100_000);
      assert.equal((await split(50_000)).commission_minor, 50_000);
    },
  },
  {
    name: 'the share is not payable until the price is sent and an admin approves it',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      let po = await payout(ctx, x.bookingId);
      assert.equal(po.eligible_at, null, 'nothing is payable while the price is missing');
      const ops = x.w.ops;
      await rpc(ctx, ops, "select public.admin_decide_inspection_review($1, 'approve', '') as r", [po.id]);
      assert.equal((await payout(ctx, x.bookingId)).eligible_at, null, 'approved, but still no price');
      await sendPrice(ctx, x);
      po = await payout(ctx, x.bookingId);
      assert.ok(po.eligible_at, 'approved and priced: payable after the confirm window');

      const y = await atJobPrice(ctx);
      await sendPrice(ctx, y);
      let pending = await payout(ctx, y.bookingId);
      assert.equal(pending.review_status, 'pending');
      assert.equal(pending.eligible_at, null, 'manual review: waits for approval');
      await releaseDue(ctx);
      assert.equal((await payout(ctx, y.bookingId)).status, 'pending');
      const list = await rpc(ctx, y.w.ops, 'select public.admin_list_inspection_reviews() as r', []);
      const row = list.payouts.find((r) => r.id === pending.id);
      assert.equal(row.price_sent, true);
      assert.equal(row.prior_bookings, 0);
      await assert.rejects(rpc(ctx, y.vendor, "select public.admin_decide_inspection_review($1, 'approve', '') as r", [pending.id]), /permission_denied/);
      await rpc(ctx, y.w.ops, "select public.admin_decide_inspection_review($1, 'approve', '') as r", [pending.id]);
      pending = await payout(ctx, y.bookingId);
      assert.ok(pending.eligible_at);
    },
  },
  {
    name: 'no price by the deadline: a case, no refund; past the target a super admin is told; approval refunds the original payment',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      await ctx.admin.query(
        `update public.bookings set stage_timestamps = stage_timestamps || jsonb_build_object('job_price', (timezone('utc', now()) - interval '40 days')::text) where id = $1`,
        [x.bookingId]);
      await releaseDue(ctx);
      const c = await one(ctx, "select * from public.job_price_cases where booking_id = $1", [x.bookingId]);
      assert.equal(c.reason, 'no_job_price');
      assert.equal((await refunds(ctx, x.feePayment.payment_id)).length, 0, 'nothing refunded by the clock');
      assert.equal((await payout(ctx, x.bookingId)).frozen, true);
      assert.equal((await plan(ctx.as, x.vendor, x.bookingId)).next_action.key, 'price_overdue_vendor');
      await assert.rejects(sendPrice(ctx, x), /price_overdue/);

      await ctx.admin.query("update public.job_price_cases set due_at = timezone('utc', now()) - interval '1 minute' where id = $1", [c.id]);
      await releaseDue(ctx);
      assert.ok((await one(ctx, 'select escalated_at from public.job_price_cases where id = $1', [c.id])).escalated_at);
      assert.ok((await one(ctx, "select count(*)::int as n from public.admin_notifications where audience_role = 'admin_super' and entity_id = $1", [x.bookingId])).n > 0);

      await rpc(ctx, x.w.ops, "select public.admin_resolve_price_case($1, 'refund', 'Vendor did not answer our calls') as r", [c.id]);
      const made = await refunds(ctx, x.feePayment.payment_id);
      assert.equal(made.length, 1, 'refunded against the original payment');
      assert.equal(made[0].amount_minor, FEE);
      const g = await one(ctx, 'select * from public.goodwill_entries where booking_id = $1', [x.bookingId]);
      assert.equal(g.refund_minor, FEE);
      assert.equal(g.goodwill_minor, g.recoverable_minor);
      assert.ok(g.goodwill_minor < FEE, 'the share not paid out yet is not goodwill');
    },
  },
  {
    name: 'the buyer can remind once a day and report; a report opens one case and pauses the payout',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      const v = async () => (await booking(ctx.admin, x.bookingId)).state_version;
      await call(ctx.as, x.buyer, 'select public.booking_buyer_remind_price($1, $2)', [x.bookingId, await v()]);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.booking_buyer_remind_price($1, $2)', [x.bookingId, await v()]), /reminded_recently/);
      await assert.rejects(call(ctx.as, x.buyer, "select public.booking_buyer_report_price($1, $2, 'no_price')", [x.bookingId, await v()]), /too_early_to_report/);
      await call(ctx.as, x.buyer, "select public.booking_buyer_report_price($1, $2, 'not_done')", [x.bookingId, await v()]);
      const p = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(p.price_case.reason, 'inspection_not_done');
      assert.equal((await payout(ctx, x.bookingId)).frozen, true);
    },
  },
  {
    name: 'a refund asked for by anything but an admin waits for approval, then goes to the original payment',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      const asked = (await one(ctx, "select public.refund_booking_payment($1, 'vendor_no_show', 'timer') as r", [x.feePayment.payment_id])).r;
      assert.equal(asked.status, 'awaiting_approval');
      assert.equal((await refunds(ctx, x.feePayment.payment_id)).length, 0);
      assert.equal((await plan(ctx.as, x.buyer, x.bookingId)).refund_awaiting_minor, FEE);
      await assert.rejects(rpc(ctx, x.buyer, "select public.admin_decide_refund_request($1, 'approve', 'please') as r", [asked.request_id]), /permission_denied/);
      await rpc(ctx, x.w.ops, "select public.admin_decide_refund_request($1, 'approve', 'Checked with both') as r", [asked.request_id]);
      const made = await refunds(ctx, x.feePayment.payment_id);
      assert.equal(made.length, 1);
      assert.equal(made[0].amount_minor, FEE);
      const q = await one(ctx, 'select status, refund_id from public.refund_requests where id = $1', [asked.request_id]);
      assert.equal(q.status, 'approved');
      assert.equal(q.refund_id, made[0].id);
    },
  },
  {
    name: 'two inspections between the same buyer and vendor with no job are flagged; nothing is penalised',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      const flags = async () => (await one(ctx, 'select public.inspection_flags($1) as f', [x.bookingId])).f;
      assert.ok(!(await flags()).includes('repeat_pair_no_job'));
      // A second inspection between the same two people: another booking, moved onto them.
      const y = await atJobPrice(ctx);
      await ctx.admin.query(
        `update public.bookings b set buyer_user_id = a.buyer_user_id, vendor_profile_id = a.vendor_profile_id, vendor_user_id = a.vendor_user_id
           from public.bookings a where a.id = $1 and b.id = $2`, [x.bookingId, y.bookingId]);
      assert.ok((await flags()).includes('repeat_pair_no_job'));
      assert.equal((await booking(ctx.admin, x.bookingId)).status_text === 'cancelled', false);
    },
  },
  {
    name: 'conditional release switched off: the share is payable after the visit window as before',
    async run(ctx) {
      const ops = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, ops, `select public.admin_update_booking_policy('{"conditional_payout_release": false}'::jsonb, 'test')`);
      try {
        const x = await atJobPrice(ctx);
        const po = await payout(ctx, x.bookingId);
        assert.ok(po.eligible_at);
        assert.equal(po.review_status, null);
      } finally {
        await call(ctx.as, ops, `select public.admin_update_booking_policy('{"conditional_payout_release": true}'::jsonb, 'test')`);
      }
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
