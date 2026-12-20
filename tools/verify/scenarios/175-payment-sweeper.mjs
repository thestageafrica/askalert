/**
 * Scenario 175: the payment sweeper confirms the two stuck production payments' state without any buyer
 * action. The state is the old Book route: status pending, mode DIRECT_SPLIT, no pay number, no invoice, no
 * provider_ref, no payment_attempts, no payment_events. The provider answer is simulated in the shape of a
 * Flutterwave verify response for a split payment, including the fee and settlement fields; nothing calls
 * Flutterwave. The sweeper code is the real code from supabase/functions/_shared/flw-sweep.ts.
 *
 * Fields the code depends on in the provider answer (data.*): status ('successful' or 'completed'),
 * amount (naira, a number), currency, tx_ref (equal to ours), id (numeric) and/or flw_ref. app_fee,
 * merchant_fee and amount_settled are optional evidence: absent or null is fine.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { JOB, addQuote, booking, call, makeWorld } from '../p13x-fixtures.mjs';
import { sweepStuckPayments } from '../../../supabase/functions/_shared/flw-sweep.ts';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';

export const title = 'Payment sweeper: old-route payments confirm without buyer action';

const asService = (ctx, userId, sql, params = []) => ctx.as({ role: 'service_role', sub: userId }, (c) => c.query(sql, params));

async function oldRoutePayment(ctx, amount, ageMinutes) {
  const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
  const quote = await addQuote(ctx, world, { type: 'fixed', amount });
  const acc = (await call(ctx.as, world.buyer, 'select public.buyer_accept_quote($1) as r', [quote.quoteId])).rows[0].r;
  const r = (await asService(ctx, world.buyer, 'select public.buyer_initiate_booking_payment_legacy($1, $2) as r', [acc.booking_id, `k-${randomUUID()}`])).rows[0].r;
  // What initiate-payment does to an old-route row once it has a link.
  await asService(ctx, world.buyer, "select public.service_set_payment_checkout_url($1, 'https://link.test/x', 'flutterwave')", [r.payment_id]);
  await ctx.admin.query("update public.payments set created_at = now() - make_interval(mins => $2) where id = $1", [r.payment_id, ageMinutes]);
  const pay = (await ctx.admin.query('select * from public.payments where id = $1', [r.payment_id])).rows[0];
  return { world, pay, bookingId: acc.booking_id };
}

/** A Flutterwave verify answer for a split payment. */
const splitAnswer = (pay, over = {}) => {
  const naira = pay.amount_minor / 100;
  return {
    id: 5550000 + Math.floor(Math.random() * 99999), tx_ref: pay.tx_ref, flw_ref: `FLW-MOCK-${randomUUID().slice(0, 6)}`,
    amount: naira, charged_amount: naira, currency: 'NGN', status: 'successful', payment_type: 'card',
    app_fee: Math.round(naira * 1.4) / 100, merchant_fee: 0, amount_settled: Math.round(naira * 98.6) / 100, ...over,
  };
};

function deps(ctx, answers, logs = []) {
  return {
    rpc: async (name, args) => {
      const keys = Object.keys(args);
      const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      try {
        const res = await ctx.admin.query(sql, keys.map((k) => args[k]));
        return { data: res.rows[0].r, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message } };
      }
    },
    verifyByReference: async (txRef) => answers(txRef),
    log: (f) => logs.push(f),
  };
}

const status = async (ctx, id) => (await ctx.admin.query('select status, provider_ref, paid_at from public.payments where id = $1', [id])).rows[0];

export const tests = [
  {
    name: 'the production state: pending, DIRECT_SPLIT, no pay number, no provider_ref, no attempts, no events',
    async run(ctx) {
      const { pay } = await oldRoutePayment(ctx, 32000000, 5);
      assert.equal(pay.status, 'pending');
      assert.equal(pay.mode, 'DIRECT_SPLIT');
      assert.equal(pay.pay_number, null);
      assert.equal(pay.provider_ref, null);
      assert.equal(Number((await ctx.admin.query('select count(*) from public.payment_attempts where payment_id = $1', [pay.id])).rows[0].count), 0);
      assert.equal(Number((await ctx.admin.query('select count(*) from public.payment_events where payment_id = $1', [pay.id])).rows[0].count), 0);
    },
  },
  ...[32000000, 235000].map((amount) => ({
    name: `the sweeper confirms an old-route payment of ${amount} kobo that Flutterwave says is successful, and the booking moves on`,
    async run(ctx) {
      const { pay, bookingId } = await oldRoutePayment(ctx, amount, 5);
      const asked = [];
      const result = await sweepStuckPayments(deps(ctx, async (txRef) => {
        asked.push(txRef);
        return txRef === pay.tx_ref ? { ok: true, status: 200, data: splitAnswer(pay) } : { ok: false, status: 404 };
      }));
      assert.ok(asked.includes(pay.tx_ref), 'it asked Flutterwave about the payment\'s own tx_ref');
      assert.ok(result.confirmed >= 1);
      const after = await status(ctx, pay.id);
      assert.equal(after.status, 'paid');
      assert.ok(after.provider_ref, 'the provider reference is now stored');
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'service');
    },
  })),
  {
    name: 'the return page verification (apply for this payment id) confirms the same two shapes',
    async run(ctx) {
      for (const amount of [32000000, 235000]) {
        const { pay } = await oldRoutePayment(ctx, amount, 5);
        const reading = readFlwVerify(splitAnswer(pay));
        const args = applyArgs(reading, pay.tx_ref, `flutterwave:charge.completed:${reading.flwTxId}`, pay.id);
        const r = (await ctx.admin.query('select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r', Object.values(args))).rows[0].r;
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal((await status(ctx, pay.id)).status, 'paid');
      }
    },
  },
  {
    name: 'a second sweep changes nothing (no second ledger group, same receipt)',
    async run(ctx) {
      const { pay } = await oldRoutePayment(ctx, 32000000, 5);
      const ans = splitAnswer(pay);
      const d = deps(ctx, async () => ({ ok: true, status: 200, data: ans }));
      await sweepStuckPayments(d);
      const first = (await ctx.admin.query('select receipt_number, paid_at from public.payments where id = $1', [pay.id])).rows[0];
      const entries = Number((await ctx.admin.query('select count(*) from public.ledger_entries where payment_id = $1', [pay.id])).rows[0].count);
      await sweepStuckPayments(d);
      const again = (await ctx.admin.query('select receipt_number, paid_at from public.payments where id = $1', [pay.id])).rows[0];
      assert.equal(again.receipt_number, first.receipt_number);
      assert.equal(String(again.paid_at), String(first.paid_at));
      assert.equal(Number((await ctx.admin.query('select count(*) from public.ledger_entries where payment_id = $1', [pay.id])).rows[0].count), entries);
    },
  },
  {
    name: 'younger than 3 minutes, older than 24 hours and already paid are not listed',
    async run(ctx) {
      const young = (await oldRoutePayment(ctx, 32000000, 1)).pay;
      const old = (await oldRoutePayment(ctx, 32000000, 25 * 60)).pay;
      const listed = (await ctx.admin.query('select public.service_payments_to_verify() as r')).rows[0].r.map((r) => r.payment_id);
      assert.ok(!listed.includes(young.id));
      assert.ok(!listed.includes(old.id));
      const ok = (await oldRoutePayment(ctx, 32000000, 5)).pay;
      assert.ok((await ctx.admin.query('select public.service_payments_to_verify() as r')).rows[0].r.some((r) => r.payment_id === ok.id));
    },
  },
  {
    name: 'a wrong amount, a pending answer, a 404 and no answer all leave the payment as it was, and nothing is marked failed',
    async run(ctx) {
      const { pay } = await oldRoutePayment(ctx, 32000000, 5);
      const logs = [];
      for (const answer of [
        { ok: true, status: 200, data: splitAnswer(pay, { amount: 1 }) },
        { ok: true, status: 200, data: splitAnswer(pay, { status: 'pending' }) },
        { ok: true, status: 200, data: splitAnswer(pay, { status: 'failed' }) },
        { ok: false, status: 404 },
        { ok: false, status: 502 },
        { ok: true, status: 200, data: splitAnswer(pay, { tx_ref: 'aa_bk_someone_else' }) },
      ]) {
        await sweepStuckPayments(deps(ctx, async () => answer, logs));
        assert.equal((await status(ctx, pay.id)).status, 'pending');
      }
      assert.ok(logs.some((l) => l.event === 'sweep_refused' && l.reason === 'amount_mismatch'), 'a refusal is logged with its reason');
      assert.ok(logs.every((l) => !JSON.stringify(l).includes(pay.tx_ref)), 'no tx_ref in the logs');
    },
  },
  {
    name: 'a new-route invoice payment is confirmed by its attempt tx_ref',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'none' });
      const quote = await addQuote(ctx, world, { type: 'fixed', amount: JOB });
      const res = (await call(ctx.as, world.buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quote.quoteId, `k-${randomUUID()}`])).rows[0].r;
      const pay = (await ctx.admin.query('select * from public.payments where id = $1', [res.payment.payment_id])).rows[0];
      const att = (await call(ctx.as, world.buyer, 'select public.prepare_payment_attempt($1) as r', [pay.id])).rows[0].r;
      await ctx.admin.query("update public.payments set created_at = now() - interval '5 minutes' where id = $1", [pay.id]);
      await sweepStuckPayments(deps(ctx, async (txRef) => (txRef === att.tx_ref
        ? { ok: true, status: 200, data: splitAnswer(pay, { tx_ref: att.tx_ref }) } : { ok: false, status: 404 })));
      assert.equal((await status(ctx, pay.id)).status, 'paid');
    },
  },
];
