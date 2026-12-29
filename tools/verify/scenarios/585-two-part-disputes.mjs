/** Scenario 585: disputes and refunds on a booking whose first part has already been sent (migration 498). */
import assert from 'node:assert/strict';
import { dispute, finishWork, partRows, partsJob, partsOff, releasePart, resolve, row, rpc, staff, startWork, state } from '../p44-fixtures.mjs';

export const title = 'Two-part payment: the six dispute outcomes and refunds after part 1 was sent';

const PRICE = 10000000;
const FEE = 60000; // 1% of the 60% released after the job
/** 40% sent at the start, then a dispute. */
async function halfSent(ctx, start = 40) {
  const x = await partsJob(ctx, { start, amount: PRICE });
  await startWork(ctx, x);
  const [a] = await partRows(ctx, x.bookingId);
  await releasePart(ctx, await staff(ctx, 'admin_finance'), a.id);
  await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent')", [a.id]);
  return { ...x, first: a, claim: await dispute(ctx, x) };
}
const after = async (ctx, x) => {
  const s = await state(ctx, x);
  const rows = await partRows(ctx, x.bookingId);
  const id = x.payment.payment_id;
  const l = await row(ctx, `select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c,
    coalesce(sum(debit_minor) filter (where memo_code = 'refund_staged_fee'), 0)::int as fee_back from public.ledger_entries where payment_id = $1`, [id]);
  assert.equal(l.d, l.c, 'the books balance');
  const recover = (await row(ctx, 'select coalesce(sum(vendor_recovery_minor), 0)::int as n from public.refunds where payment_id = $1', [id])).n;
  return { stage: s.stage, refunded: s.refunds_minor, parts: rows.map((p) => p.state), amounts: rows.map((p) => p.amount_minor), recover, feeBack: l.fee_back };
};

export const tests = [
  {
    name: 'refund in full: the price of the part that was kept back goes to the buyer with the fee on it; part 1 stays; nothing to recover',
    async run(ctx) {
      const x = await halfSent(ctx);
      assert.equal((await partRows(ctx, x.bookingId))[1].state, 'paused');
      await resolve(ctx, x.ops, x.claim, 'refund_full');
      const r = await after(ctx, x);
      assert.deepEqual([r.stage, r.parts, r.recover, r.feeBack], ['cancelled', ['paid', 'cancelled'], 0, FEE]);
      assert.ok(Math.abs(r.refunded - PRICE * 0.6) <= 2, `the last 60 percent, got ${r.refunded}`);
    },
  },
  {
    name: 'refund in part: out of the part kept back, and the rest of that part falls due',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'refund_partial', { amount: 1000000 });
      const r = await after(ctx, x);
      assert.deepEqual([r.stage, r.refunded, r.parts, r.recover, r.feeBack], ['done', 1000000, ['paid', 'due'], 0, FEE / 6]);
      assert.equal(r.amounts[0], x.first.amount_minor);
    },
  },
  {
    name: 'split: the same money rule; more than the part kept back is recorded as owed by the vendor',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'split', { amount: 8000000 });
      const r = await after(ctx, x);
      assert.deepEqual([r.stage, r.refunded, r.parts, r.feeBack], ['done', 8000000, ['paid', 'cancelled'], FEE]);
      assert.ok(r.recover > 0, 'the extra comes from part 1');
    },
  },
  {
    name: 'pay the vendor: the part kept back falls due and nothing is refunded',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'release_to_vendor');
      const r = await after(ctx, x);
      assert.deepEqual([r.stage, r.refunded, r.parts], ['done', 0, ['paid', 'due']]);
    },
  },
  {
    name: 'redo and close: the part kept back waits again for the finished job, and part 1 is not sent twice',
    async run(ctx) {
      for (const [outcome, extra] of [['redo', { redo: new Date(Date.now() + 3 * 86400000).toISOString() }], ['close', {}]]) {
        const x = await halfSent(ctx);
        await resolve(ctx, x.ops, x.claim, outcome, extra);
        assert.deepEqual((await after(ctx, x)).parts, ['paid', 'waiting'], outcome);
        await finishWork(ctx, x);
        const r = await after(ctx, x);
        assert.deepEqual([r.stage, r.parts, r.refunded], ['done', ['paid', 'due'], 0], outcome);
      }
    },
  },
  {
    name: 'all of it released at the start: a full refund has nothing left to return by itself; staff can still choose an amount, to recover from the vendor',
    async run(ctx) {
      const x = await halfSent(ctx, 100);
      await assert.rejects(resolve(ctx, x.ops, x.claim, 'refund_full'), /nothing_to_refund/);
      await resolve(ctx, x.ops, x.claim, 'refund_partial', { amount: 1000000 });
      const r = await after(ctx, x);
      assert.deepEqual([r.refunded, r.parts], [1000000, ['paid']]);
      assert.ok(r.recover > 0);
    },
  },
  {
    name: 'nothing sent yet: the whole amount goes back with the two-part fee, both parts are cancelled, and the fee is reversed once',
    async run(ctx) {
      const x = await partsJob(ctx, { start: 40, amount: PRICE });
      await rpc(ctx, x.ops, "select public.refund_booking_payment($1, 'vendor_cancelled', 'The vendor cannot come') as r", [x.payment.payment_id]);
      const r = await after(ctx, x);
      assert.deepEqual([r.refunded, r.parts, r.feeBack], [PRICE, ['cancelled', 'cancelled'], FEE], 'the fee is a line of its own');
      const y = await partsJob(ctx, { start: 40, amount: PRICE });
      const boss = await staff(ctx, 'admin_super');
      await rpc(ctx, boss, "select public.refund_booking_payment($1, 'admin_goodwill', 'A first part of it', 4000000) as r", [y.payment.payment_id]);
      await rpc(ctx, boss, "select public.refund_booking_payment($1, 'vendor_cancelled', 'The vendor cannot come') as r", [y.payment.payment_id]);
      const two = await after(ctx, y);
      assert.deepEqual([two.refunded, two.feeBack], [PRICE, FEE], 'two refunds return the fee once');
      await partsOff(ctx);
    },
  },
];
