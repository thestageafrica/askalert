/**
 * Scenario 513: every way a dispute can end, and what it does to the booking, the request, the payment, the refund and the payout.
 */
import assert from 'node:assert/strict';
import { JOB, notificationsFor } from '../p13x-fixtures.mjs';
import { dispute, paidJob, resolve, row, rpc, staff, state, withSetting } from '../p44-fixtures.mjs';

export const title = 'Disputes: each outcome sets the booking, request, payment and payout together';

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();
const listed = async (ctx, x) => (await rpc(ctx, x.buyer, 'select public.buyer_list_requests() as r')).find((q) => q.id === x.requestId);
const release = (ctx, who, x) =>
  row(ctx, 'select id from public.payouts where payment_id = $1', [x.payment.payment_id]).then((p) => rpc(ctx, who, "select public.admin_release_payout($1, 'Checked by finance') as r", [p.id]));

export const tests = [
  {
    name: 'refund in full: booking and request are cancelled, the request reads Refunded, and nothing goes to the vendor',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      assert.equal((await listed(ctx, x)).under_review, true);
      await resolve(ctx, x.ops, claim, 'refund_full');
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.booking, s.request, s.request_status, s.payment, s.payout, s.refunds_minor], ['cancelled', 'cancelled', 'CANCELLED', 'cancelled', 'refunded', 'cancelled', JOB]);
      const q = await listed(ctx, x);
      assert.equal(q.under_review, false);
      assert.equal(q.dispute_result, 'refunded');
    },
  },
  {
    name: 'a real refund waits in the queue, and the vendor cannot be paid by hand or automatically until it has reached the buyer',
    async run(ctx) {
      const x = await paidJob(ctx, { live: true });
      const claim = await dispute(ctx, x);
      const before = (await state(ctx, x)).payout_minor;
      const part = Math.floor(JOB / 4);
      await resolve(ctx, x.ops, claim, 'refund_partial', { amount: part });
      let s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.payment, s.payout, s.frozen, s.payable, s.payout_minor], ['done', 'COMPLETED', 'paid', 'pending', false, true, before]);
      const finance = await staff(ctx, 'admin_finance');
      const queue = await rpc(ctx, finance, 'select public.admin_refund_queue() as r');
      const waiting = queue.open.find((r) => r.payment_id === x.payment.payment_id);
      assert.equal(waiting.amount_minor - waiting.fee_minor, part, 'the refund is in the queue that exists today');
      await assert.rejects(release(ctx, finance, x), /refund_not_finished/);
      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic'");
      await ctx.admin.query('select public.release_due_payouts()');
      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual'");
      assert.equal((await state(ctx, x)).payout, 'pending');
      const refund = await row(ctx, "select id from public.refunds where payment_id = $1 and covers = 'price'", [x.payment.payment_id]);
      await ctx.admin.query("select public.service_complete_refund($1, 'test-ref')", [refund.id]);
      s = await state(ctx, x);
      assert.equal(s.payment, 'partially_refunded');
      assert.ok(s.payout_minor < before && s.payout_minor > 0);
      await release(ctx, finance, x);
      assert.equal((await state(ctx, x)).payout, 'processing');
    },
  },
  {
    name: 'split ends the job: part to the buyer, the rest to the vendor; it cannot give one side everything',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await assert.rejects(resolve(ctx, x.ops, claim, 'split', { amount: JOB }), /split_needs_both/);
      await assert.rejects(resolve(ctx, x.ops, claim, 'split'), /amount_required/);
      await assert.rejects(resolve(ctx, x.ops, claim, 'split', { amount: JOB + 1 }), /refund_exceeds_payment/);
      await resolve(ctx, x.ops, claim, 'split', { amount: JOB / 2 });
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.payment, s.payout, s.payable, s.refunds_minor], ['done', 'COMPLETED', 'partially_refunded', 'pending', true, JOB / 2]);
      const led = await row(ctx, 'select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c from public.ledger_entries where payment_id = $1 and refund_id is not null', [x.payment.payment_id]);
      assert.equal(led.d, led.c, 'the refund entries balance');
    },
  },
  {
    name: 'pay the vendor: no refund, the booking and request are completed and the payout can go',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x, 'vendor', 'The buyer will not confirm the job');
      assert.equal((await state(ctx, x)).frozen, true);
      await resolve(ctx, x.ops, claim, 'release_to_vendor');
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.booking, s.request, s.payment, s.payout, s.frozen, s.payable, s.refunds_minor], ['done', 'completed', 'COMPLETED', 'paid', 'pending', false, true, 0]);
    },
  },
  {
    name: 'redo the work: back to In progress with a new date, the old "done" mark is gone and the payout waits again',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const claim = await dispute(ctx, x, 'buyer', 'The leak came back the next day');
      assert.equal((await state(ctx, x)).frozen, true, 'a finished job can still be disputed');
      await assert.rejects(resolve(ctx, x.ops, claim, 'redo'), /date_required/);
      await assert.rejects(resolve(ctx, x.ops, claim, 'redo', { redo: inDays(-1) }), /date_out_of_range/);
      await assert.rejects(resolve(ctx, x.ops, claim, 'redo', { redo: inDays(400) }), /date_out_of_range/);
      const date = inDays(3);
      await resolve(ctx, x.ops, claim, 'redo', { redo: date });
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.booking, s.request, s.payment, s.payout, s.frozen, s.payable], ['service', 'paid', 'IN_PROGRESS', 'paid', 'pending', false, false]);
      const b = await row(ctx, 'select scheduled_at, vendor_marked_done_at, buyer_confirmed_at, completed_at from public.bookings where id = $1', [x.bookingId]);
      assert.equal(new Date(b.scheduled_at).toISOString(), date);
      assert.deepEqual([b.vendor_marked_done_at, b.buyer_confirmed_at, b.completed_at], [null, null, null]);
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal((await state(ctx, x)).stage, 'service', 'the timers do not finish it again');
    },
  },
  {
    name: 'close without change: everything goes back to how it was, on a running and on a finished job',
    async run(ctx) {
      for (const done of [false, true]) {
        const x = await paidJob(ctx, { done });
        const before = await state(ctx, x);
        const claim = await dispute(ctx, x);
        await resolve(ctx, x.ops, claim, 'close');
        const after = await state(ctx, x);
        assert.deepEqual({ ...after, payable: null, request: null }, { ...before, payable: null, request: null });
        assert.equal(after.request, done ? 'COMPLETED' : 'IN_PROGRESS');
      }
    },
  },
  {
    name: 'a finished job: a full refund cancels the booking and the request',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const claim = await dispute(ctx, x);
      await resolve(ctx, x.ops, claim, 'refund_full');
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.payment, s.payout], ['cancelled', 'CANCELLED', 'refunded', 'cancelled']);
    },
  },
  {
    name: 'deciding twice: the same press again changes nothing, a different decision is refused, and the older button and the claim button cannot pay twice',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await assert.rejects(rpc(ctx, x.ops, "select public.admin_resolve_claim($1, 'vendor_refund', 'Give it back', 5000) as r", [claim]), /use_booking_issues/);
      await resolve(ctx, x.ops, claim, 'refund_partial', { amount: JOB / 4 });
      const again = await resolve(ctx, x.ops, claim, 'refund_partial', { amount: JOB / 4 });
      assert.equal(again.idempotent, true);
      await assert.rejects(resolve(ctx, x.ops, claim, 'refund_full'), /already_decided/);
      await assert.rejects(rpc(ctx, x.ops, "select public.admin_resolve_booking_dispute($1, 'refund_full', null, 'Another long reason') as r", [claim]), /already_decided/);
      await assert.rejects(rpc(ctx, x.ops, "select public.admin_resolve_claim($1, 'no_action', 'Close it again') as r", [claim]), /already_decided/);
      assert.equal((await state(ctx, x)).refunds_minor, JOB / 4);
    },
  },
  {
    name: 'both sides are told what was decided and what happens next, in plain words, without the other side’s private figures',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await resolve(ctx, x.ops, claim, 'refund_partial', { amount: JOB / 4 });
      const buyer = (await notificationsFor(ctx.admin, x.buyer, 'booking_dispute_resolved'))[0];
      const vendor = (await notificationsFor(ctx.admin, x.vendor.userId, 'booking_dispute_resolved'))[0];
      const text = await ctx.admin.query("select mode, body, url from public.notifications where event_type = 'booking_dispute_resolved' and data->>'booking_id' = $1 order by mode", [x.bookingId]);
      assert.ok(buyer && vendor);
      assert.match(text.rows[0].body, /^You get ₦[\d,.]+ back\. The refund is in the queue/);
      assert.match(text.rows[1].body, /^The buyer gets ₦[\d,.]+ back\. You are paid what is left/);
      assert.equal(text.rows[1].url, `/vendor/disputes/?case=${claim}`);
      for (const r of text.rows) assert.doesNotMatch(r.body, /escrow|\bheld\b|\bhold\b|commission|budget|\{\{/i);
      const mine = (await rpc(ctx, x.buyer, "select public.list_my_support_cases('buyer') as r")).find((c) => c.id === claim);
      assert.match(mine.dispute.words.decision, /You get/);
      assert.ok(mine.dispute.appeal_until);
    },
  },
  {
    name: 'who may decide: buyers, vendors, support, finance and read-only are refused',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      const who = [x.buyer, x.vendor, await staff(ctx, 'admin_support'), await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_readonly')];
      for (const w of who) await assert.rejects(resolve(ctx, w, claim, 'close'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_resolve_dispute($1, 'close', 'A long enough reason', null, null)", [claim])), /permission denied/);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: x.ops.userId }, (c) => c.query("select public.dispute_apply($1, 'close', null, null, 'x', $2)", [claim, x.ops.userId])), /permission denied/);
      await withSetting(ctx, 'dispute_redo_max_days', 2, () => assert.rejects(resolve(ctx, x.ops, claim, 'redo', { redo: inDays(3) }), /date_out_of_range/));
    },
  },
];
