/**
 * Scenario 171: the job-quote booking payment (tx_ref aa_bk_...) confirms from a simulated webhook and
 * from a return-page reconcile, and nothing in a URL decides anything.
 *
 * Provider answers are simulated: the arguments below are what the Edge Functions pass to
 * service_apply_flutterwave_charge after they have re-read the transaction from Flutterwave (the
 * Edge Function side is unit-tested in apps/edge-webhooks/src/flw-webhook-decision.test.ts).
 * Nothing here calls Flutterwave.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { JOB, addQuote, booking, call, makeWorld, newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Booking payment (aa_bk_): webhook, failed, wrong amount, repeat, return-page reconcile, stuck payment';

const asService = (ctx, userId, sql, params = []) =>
  ctx.as({ role: 'service_role', sub: userId }, (c) => c.query(sql, params));

async function chosenFixedQuote(ctx) {
  const world = await makeWorld(ctx, { policy: 'none' });
  const quote = await addQuote(ctx, world, { type: 'fixed', amount: JOB });
  return { world, quote };
}

/** The Book button: accept the quote and start the payment, exactly as the pull-up does. */
async function book(ctx, world, quote) {
  const res = (await call(ctx.as, world.buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quote.quoteId, `k-${randomUUID()}`])).rows[0].r;
  const pay = (await ctx.admin.query('select * from public.payments where id = $1', [res.payment.payment_id])).rows[0];
  return { res, pay };
}

/** The Prompt 88 route, as it still exists in production rows: a bare payment, no invoice. */
async function legacyPayment(ctx, world, quote) {
  const acc = (await call(ctx.as, world.buyer, 'select public.buyer_accept_quote($1) as r', [quote.quoteId])).rows[0].r;
  const r = (await asService(ctx, world.buyer, 'select public.buyer_initiate_booking_payment_legacy($1, $2) as r', [acc.booking_id, `k-${randomUUID()}`])).rows[0].r;
  const pay = (await ctx.admin.query('select * from public.payments where id = $1', [r.payment_id])).rows[0];
  return { pay, bookingId: acc.booking_id };
}

const apply = (ctx, pay, o = {}) =>
  ctx.admin.query(
    'select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6, $7, null, null, null, $8) as r',
    [o.txRef ?? pay.tx_ref, o.ref ?? `FLW-${randomUUID().slice(0, 8)}`, o.event ?? `evt-${randomUUID()}`,
     o.amount ?? pay.amount_minor, o.currency ?? 'NGN', o.status ?? 'successful', o.flwId ?? 4242, o.requested ?? null],
  ).then((x) => x.rows[0].r);

const row = async (ctx, id) => (await ctx.admin.query('select status, paid_at, receipt_number from public.payments where id = $1', [id])).rows[0];
const stage = async (ctx, bookingId) => (await booking(ctx.admin, bookingId)).current_stage;
const ledgerCount = async (ctx, id) => Number((await ctx.admin.query('select count(*) from public.ledger_entries where payment_id = $1', [id])).rows[0].count);

export const tests = [
  {
    name: 'Book now makes a full invoice: pay number, line item, tx_ref aa_bk_, expiry',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      assert.match(pay.tx_ref, /^aa_bk_/);
      assert.ok(pay.pay_number, 'a pay number');
      assert.ok(pay.breakdown_snapshot?.line_items?.length >= 1, 'line items');
      assert.ok(pay.expires_at, 'an expiry');
      assert.equal(pay.purpose, 'service_payment');
    },
  },
  {
    name: 'a successful webhook for the aa_bk_ payment marks it paid once and moves the booking on',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      assert.equal(await stage(ctx, pay.booking_id), 'pay');
      const r = await apply(ctx, pay);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal((await row(ctx, pay.id)).status, 'paid');
      assert.equal(await stage(ctx, pay.booking_id), 'service');
    },
  },
  {
    name: 'the same webhook delivered again, and a second event for the same payment, change nothing',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      const event = `evt-${randomUUID()}`;
      await apply(ctx, pay, { event, flwId: 777, ref: 'FLW-ONE' });
      const first = await row(ctx, pay.id);
      const entries = await ledgerCount(ctx, pay.id);
      assert.ok(entries > 0, 'the ledger was written');
      const again = await apply(ctx, pay, { event, flwId: 777, ref: 'FLW-ONE' });
      const other = await apply(ctx, pay, { flwId: 778, ref: 'FLW-TWO' });
      assert.equal(again.idempotent, true);
      assert.equal(other.idempotent, true);
      const after = await row(ctx, pay.id);
      assert.equal(after.status, 'paid');
      assert.deepEqual(after.receipt_number, first.receipt_number);
      assert.equal(String(after.paid_at), String(first.paid_at));
      assert.equal(await ledgerCount(ctx, pay.id), entries, 'no second ledger group');
    },
  },
  {
    name: 'a failed provider answer marks the payment failed and leaves the booking at the pay stage',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      const r = await apply(ctx, pay, { status: 'failed' });
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'flw_status_not_successful');
      assert.equal((await row(ctx, pay.id)).status, 'failed');
      assert.equal(await stage(ctx, pay.booking_id), 'pay');
    },
  },
  {
    name: 'a failed payment can still be confirmed by a later successful answer for the same tx_ref',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      await apply(ctx, pay, { status: 'failed', flwId: 1 });
      const r = await apply(ctx, pay, { flwId: 2 });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal((await row(ctx, pay.id)).status, 'paid');
    },
  },
  {
    name: 'a wrong amount or wrong currency is refused and nothing is marked paid',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      const low = await apply(ctx, pay, { amount: pay.amount_minor - 100 });
      const cur = await apply(ctx, pay, { currency: 'USD' });
      assert.equal(low.reason, 'amount_mismatch');
      assert.equal(cur.reason, 'amount_mismatch');
      assert.notEqual((await row(ctx, pay.id)).status, 'paid');
      assert.equal(await stage(ctx, pay.booking_id), 'pay');
    },
  },
  {
    name: 'a webhook for a tx_ref the server does not know changes nothing',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      const r = await apply(ctx, pay, { txRef: 'aa_bk_unknown_000' });
      assert.equal(r.reason, 'payment_not_found');
      assert.notEqual((await row(ctx, pay.id)).status, 'paid');
    },
  },
  {
    name: 'the webhook finds a payment by its attempt tx_ref as well (invoice rows)',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay } = await book(ctx, world, quote);
      const att = (await call(ctx.as, world.buyer, 'select public.prepare_payment_attempt($1) as r', [pay.id])).rows[0].r;
      const r = await apply(ctx, pay, { txRef: att.tx_ref });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal((await row(ctx, pay.id)).status, 'paid');
    },
  },
  {
    name: 'the old bare aa_bk_ payment (no invoice) confirms from a webhook too: lookup by tx_ref, then the apply step',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay, bookingId } = await legacyPayment(ctx, world, quote);
      assert.match(pay.tx_ref, /^aa_bk_/);
      assert.equal(pay.pay_number, null, 'a bare payment: no invoice');
      const r = await apply(ctx, pay);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal((await row(ctx, pay.id)).status, 'paid');
      assert.equal(await stage(ctx, bookingId), 'service');
    },
  },
  {
    name: 'the stuck sandbox payment: a return-page reconcile for its own id and tx_ref confirms it',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay, bookingId } = await legacyPayment(ctx, world, quote);
      // The buyer paid at Flutterwave; the webhook never arrived. The poll alone cannot confirm it.
      const poll = (await call(ctx.as, world.buyer, 'select public.buyer_poll_payment_status($1) as r', [pay.id])).rows[0].r;
      assert.equal(poll.status, 'pending');
      // Opening the return URL again makes the page call reconcile-payment, which re-reads the transaction and applies it
      // for this payment id (p_requested_payment_id) and the tx_ref from the URL.
      const r = await apply(ctx, pay, { requested: pay.id });
      assert.equal(r.ok, true, JSON.stringify(r));
      const after = (await call(ctx.as, world.buyer, 'select public.buyer_poll_payment_status($1) as r', [pay.id])).rows[0].r;
      assert.equal(after.status, 'paid');
      assert.equal(await stage(ctx, bookingId), 'service');
    },
  },
  {
    name: 'a second Book click while the old bare payment is open returns that payment, not a second one',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const { pay, bookingId } = await legacyPayment(ctx, world, quote);
      const again = (await call(ctx.as, world.buyer, 'select public.buyer_initiate_booking_payment($1, $2) as r', [bookingId, `k-${randomUUID()}`])).rows[0].r;
      assert.equal(again.payment_id, pay.id);
      const n = Number((await ctx.admin.query('select count(*) from public.payments where booking_id = $1', [bookingId])).rows[0].count);
      assert.equal(n, 1);
    },
  },
  {
    name: 'URL values are hints: another buyer\'s payment id and a forged tx_ref change nothing',
    async run(ctx) {
      const a = await chosenFixedQuote(ctx);
      const b = await chosenFixedQuote(ctx);
      const payA = (await book(ctx, a.world, a.quote)).pay;
      const payB = (await book(ctx, b.world, b.quote)).pay;
      // Buyer B cannot read buyer A's payment, whatever the URL says.
      await assert.rejects(() => call(ctx.as, b.world.buyer, 'select public.buyer_poll_payment_status($1)', [payA.id]), /not_authorised/);
      // A provider answer for B's tx_ref, offered for A's payment id (what a forged ?payment=&tx_ref= asks for), is refused.
      const r = await apply(ctx, payB, { requested: payA.id });
      assert.equal(r.reason, 'payment_mismatch');
      assert.notEqual((await row(ctx, payA.id)).status, 'paid');
      assert.notEqual((await row(ctx, payB.id)).status, 'paid');
      // A forged status in the URL is not an input to any server function: the only thing that marks a payment
      // paid takes the provider's reading (status, amount, currency, tx_ref), and a bare "completed" with no amount fails.
      const forged = await apply(ctx, payA, { amount: 0, status: 'completed' });
      assert.equal(forged.reason, 'amount_mismatch');
      assert.notEqual((await row(ctx, payA.id)).status, 'paid');
    },
  },
  {
    name: 'a stranger cannot start a payment for someone else\'s booking',
    async run(ctx) {
      const { world, quote } = await chosenFixedQuote(ctx);
      const acc = (await call(ctx.as, world.buyer, 'select public.buyer_accept_quote($1) as r', [quote.quoteId])).rows[0].r;
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(() => call(ctx.as, stranger, 'select public.buyer_initiate_booking_payment($1, null)', [acc.booking_id]), /not_authorised/);
    },
  },
];
