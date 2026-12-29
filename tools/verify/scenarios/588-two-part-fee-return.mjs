/** Scenario 588: the two-part payment fee and its VAT after each of the six dispute outcomes, with VAT on (migration 500). */
import assert from 'node:assert/strict';
import { dispute, finishWork, partRows, partsJob, partsOff, releasePart, resolve, row, rpc, staff, startWork } from '../p44-fixtures.mjs';

export const title = 'Two-part payment fee: it goes back in proportion to the kept-back part that is refunded';

const PRICE = 10000000;
const FEE = 60000; // 1% of the 60% released after the job
const VAT = 4500;
export const setup = async (ctx) => {
  const rate = await row(ctx, 'select id, vat_enabled from public.get_active_rate_settings()');
  await ctx.admin.query('update public.rate_settings set vat_enabled = true where id = $1', [rate.id]);
  return { rate };
};

/** 40% sent at the start, then a dispute. */
async function halfSent(ctx, live = false) {
  const x = await partsJob(ctx, { start: 40, amount: PRICE, live });
  await startWork(ctx, x);
  const [a] = await partRows(ctx, x.bookingId);
  await releasePart(ctx, await staff(ctx, 'admin_finance'), a.id);
  await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent')", [a.id]);
  const p = await row(ctx, 'select amount_minor - staged_payment_fee_minor - staged_fee_vat_minor as price, staged_payment_fee_minor as fee, staged_fee_vat_minor as vat from public.payments where id = $1', [x.payment.payment_id]);
  assert.deepEqual([p.fee, p.vat], [FEE, VAT]);
  return { ...x, kept: Math.round(p.price * 0.6), claim: await dispute(ctx, x) };
}
/** The fee lines of a payment, and what they did in the books. */
async function returned(ctx, x) {
  const id = x.payment.payment_id;
  const f = await row(ctx, `select count(*)::int as lines, coalesce(sum(amount_minor), 0)::int as total, coalesce(sum(vat_refund_minor), 0)::int as vat, count(credit_note_number)::int as notes
    from public.refunds where payment_id = $1 and covers = 'two_part_fee' and status = 'succeeded'`, [id]);
  const l = await row(ctx, `select sum(debit_minor)::text = sum(credit_minor)::text as balanced,
      coalesce(sum(debit_minor) filter (where account = 'staged_fee_revenue'), 0)::int as fee, coalesce(sum(debit_minor) filter (where memo_code = 'refund_vat_staged'), 0)::int as vat
    from public.ledger_entries where payment_id = $1 and entry_group_id is not null`, [id]);
  assert.ok(l.balanced, 'the books balance');
  assert.deepEqual([l.fee, l.vat], [f.total - f.vat, f.vat], 'the books say the same as the lines');
  assert.equal(f.notes, f.lines);
  return [f.lines, l.fee, l.vat];
}
const price = async (ctx, x) => (await row(ctx, "select coalesce(sum(amount_minor), 0)::int as n from public.refunds where payment_id = $1 and covers = 'price'", [x.payment.payment_id])).n;

export const tests = [
  {
    name: '1. refund in full: all of the fee and its VAT go back, on one line, and the buyer is told the whole amount',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'refund_full');
      assert.deepEqual(await returned(ctx, x), [1, FEE, VAT]);
      const words = async (side) => (await row(ctx, 'select public.dispute_words($1, $2) as w', [x.claim, side])).w.decision;
      const naira = async (minor) => (await row(ctx, 'select public.format_naira_minor($1::int) as t', [minor])).t;
      assert.ok((await words('buyer')).includes(await naira((await price(ctx, x)) + FEE + VAT)));
      assert.ok(!/fee/i.test(await words('vendor')));
    },
  },
  {
    name: '2. refund in part: a quarter of the kept-back part returns a quarter of the fee; the rest of the refund returns the rest, once',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'refund_partial', { amount: x.kept / 4 });
      assert.deepEqual(await returned(ctx, x), [1, FEE / 4, VAT / 4]);
      const boss = await staff(ctx, 'admin_super');
      await rpc(ctx, boss, "select public.refund_booking_payment($1, 'admin_goodwill', 'The rest of the part', $2) as r", [x.payment.payment_id, x.kept - x.kept / 4]);
      assert.deepEqual(await returned(ctx, x), [2, FEE, VAT]);
    },
  },
  {
    name: '3. split: half of the kept-back part returns half of the fee; more than the kept-back part never returns more than the fee',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'split', { amount: x.kept / 2 });
      assert.deepEqual(await returned(ctx, x), [1, FEE / 2, VAT / 2]);
      const y = await halfSent(ctx);
      await resolve(ctx, y.ops, y.claim, 'split', { amount: y.kept + 1000000 });
      assert.deepEqual(await returned(ctx, y), [1, FEE, VAT]);
    },
  },
  {
    name: '4. pay the vendor: the fee stays in full, also when staff refund something after the kept-back part was sent',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'release_to_vendor');
      assert.deepEqual(await returned(ctx, x), [0, 0, 0]);
      const part2 = (await partRows(ctx, x.bookingId))[1];
      await releasePart(ctx, await staff(ctx, 'admin_finance'), part2.id);
      await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent2')", [part2.id]);
      await rpc(ctx, await staff(ctx, 'admin_super'), "select public.refund_booking_payment($1, 'admin_goodwill', 'Sorry about that', 1000000) as r", [x.payment.payment_id]);
      assert.deepEqual([await price(ctx, x), await returned(ctx, x)], [1000000, [0, 0, 0]]);
    },
  },
  {
    name: '5. do the work again: nothing is refunded and the fee stays, also after the job is confirmed',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'redo', { redo: new Date(Date.now() + 3 * 86400000).toISOString() });
      await finishWork(ctx, x);
      assert.deepEqual([await price(ctx, x), await returned(ctx, x)], [0, [0, 0, 0]]);
    },
  },
  {
    name: '6. close the case: nothing is refunded and the fee stays',
    async run(ctx) {
      const x = await halfSent(ctx);
      await resolve(ctx, x.ops, x.claim, 'close');
      assert.deepEqual([await price(ctx, x), await returned(ctx, x)], [0, [0, 0, 0]]);
    },
  },
  {
    name: 'a real payment: finance sees the fee as its own figure in the refund queue, and one transfer sends price and fee together',
    async run(ctx) {
      const x = await halfSent(ctx, true);
      await resolve(ctx, x.ops, x.claim, 'refund_full');
      assert.deepEqual(await returned(ctx, x), [0, 0, 0], 'nothing in the books before it is sent');
      const money = await staff(ctx, 'admin_finance');
      const open = (await rpc(ctx, money, 'select public.admin_refund_queue() as r')).open.find((q) => q.payment_id === x.payment.payment_id);
      assert.equal(open.two_part_minor, FEE + VAT);
      const sent = await rpc(ctx, money, 'select public.admin_claim_refund_send($1) as r', [x.payment.payment_id]);
      assert.equal(sent.ok, true);
      const a = await row(ctx, "select id, amount_minor from public.refund_attempts where payment_id = $1 and state = 'sending'", [x.payment.payment_id]);
      assert.equal(a.amount_minor, open.amount_minor);
      await ctx.admin.query("select public.refund_attempt_confirm($1, 'provider-1')", [a.id]);
      assert.deepEqual(await returned(ctx, x), [1, FEE, VAT]);
      await ctx.admin.query('update public.rate_settings set vat_enabled = $2 where id = $1', [ctx.rate.id, ctx.rate.vat_enabled]);
      await partsOff(ctx);
    },
  },
];
