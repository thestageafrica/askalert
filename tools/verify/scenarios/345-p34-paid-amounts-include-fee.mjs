import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';
import {
  bookingTemplateValues,
  composeBookingMessage,
  recipientAmountMinor,
} from '../../../supabase/functions/process-jobs/whatsapp-outbound-bundle.js';

export const title = 'Paid amounts include the processing fee for the buyer, and never for the vendor';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const dbRow = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
/** ₦5,000 or ₦10,373.02, as the messages print it. */
const naira = (minor) => `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

let txId = 7_000_000;
/** A recorded verify answer: the provider takes 1.4% of the charge and nothing else. */
async function payWithFee(ctx, buyer, paymentId) {
  const a = await one(ctx, buyer, "select public.prepare_payment_charge($1, 'local') as r", [paymentId]);
  txId += 1;
  const cost = Math.round(a.charge_minor * 0.014);
  const answer = {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: a.tx_ref, flw_ref: `FLW-${txId}`, amount: a.charge_minor / 100,
    app_fee: cost / 100, merchant_fee: 0, payment_type: 'card', card: { country: 'NG' }, amount_settled: (a.charge_minor - cost) / 100,
  };
  const args = applyArgs(readFlwVerify(answer), a.tx_ref, `flutterwave:charge.completed:${answer.id}`);
  const keys = Object.keys(args);
  const r = (await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
    keys.map((k) => args[k]))).rows[0].r;
  assert.equal(r.ok, true, JSON.stringify(r));
  return a.charge_minor;
}

/** A booking whose first payment was charged through the fee checkout. */
async function paidBooking(ctx, type, amount) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type, amount });
  const { bookingId } = await choose(ctx, world, quote);
  const purpose = type === 'inspection' ? 'inspection_fee' : 'service_payment';
  const made = await one(ctx, world.buyer, 'select public.create_booking_payment($1, $2, null) as r', [bookingId, purpose]);
  const total = await payWithFee(ctx, world.buyer, made.payment_id);
  const price = (await dbRow(ctx, 'select amount_minor from public.payments where id = $1', [made.payment_id])).amount_minor;
  return { world, vendor: quote.vendor, bookingId, id: made.payment_id, price, total, fee: total - price };
}

const PAID_EVENTS = { inspection: 'inspection_fee_paid', fixed: 'service_payment_applied' };

async function whatsapp(ctx, b, type, role) {
  const who = role === 'buyer' ? b.world.buyer : b.vendor;
  const plan = await one(ctx, who, 'select public.get_booking_plan($1) as r', [b.bookingId]);
  const e = await dbRow(ctx, 'select id, actor_role, amount_minor, meta, created_at from public.booking_events where booking_id = $1 and event_key = $2',
    [b.bookingId, PAID_EVENTS[type]]);
  // As the queue hands it over: one event for both sides, without anything about the fee.
  const event = { id: e.id, actor_role: e.actor_role, amount_minor: e.amount_minor, meta: e.meta, at: e.created_at };
  const message = composeBookingMessage({ plan, role, eventKey: PAID_EVENTS[type], event, appUrl: 'https://www.askalert.com' });
  const values = bookingTemplateValues({
    kind: role === 'vendor' ? 'booking_paid' : 'inspection_paid', plan, amountMinor: recipientAmountMinor(plan, event, role),
  });
  return { plan, body: message.body, values };
}

export const tests = [
  {
    name: 'WhatsApp and the timeline say what the buyer paid, with the fee; the vendor reads the price only',
    async run(ctx) {
      for (const [type, amount] of [['inspection', 1015000], ['fixed', 31225000]]) {
        const b = await paidBooking(ctx, type, amount);
        const buyer = await whatsapp(ctx, b, type, 'buyer');
        assert.ok(buyer.body.includes(`paid ${naira(b.total)}`) || buyer.body.includes(`received ${naira(b.total)}`), buyer.body);
        assert.ok(buyer.body.includes(`includes a ${naira(b.fee)} payment processing fee`), buyer.body);
        assert.equal(buyer.values.amount, naira(b.total));

        const vendor = await whatsapp(ctx, b, type, 'vendor');
        assert.ok(vendor.body.includes(naira(b.price)), vendor.body);
        for (const text of [vendor.body, vendor.values.amount, JSON.stringify(vendor.plan)]) {
          assert.ok(!text.includes(naira(b.total)) && !text.includes(naira(b.fee)), text.slice(0, 300));
          assert.doesNotMatch(text, /processing_fee_minor|paid_total_minor|processing fee/i);
        }
      }
    },
  },
  {
    name: 'the in-app notice says the total and the fee; no vendor notice carries the fee',
    async run(ctx) {
      const b = await paidBooking(ctx, 'fixed', 31225000);
      const n = await dbRow(ctx, 'select title, body, data from public.notifications where dedupe_key in ($1, $2)',
        [`payment.receipt:${b.id}`, `payment.confirmed:${b.id}`]);
      assert.ok(n.body.includes(naira(b.total)), n.body);
      assert.ok(n.body.includes(`Includes a ${naira(b.fee)} payment processing fee.`), n.body);
      assert.ok(!n.body.includes(naira(b.price)) && !n.title.includes(naira(b.price)), n.body);
      assert.equal(n.data.amount_minor, b.total);
      const theirs = (await ctx.admin.query('select title, body, data from public.notifications where user_id = $1', [String(b.vendor.userId)])).rows;
      assert.ok(theirs.length > 0);
      for (const v of theirs) {
        const text = `${v.title} ${v.body} ${JSON.stringify(v.data)}`;
        assert.ok(!text.includes(naira(b.total)) && !text.includes(naira(b.fee)), text);
        assert.doesNotMatch(text, /processing fee|processing_fee_minor/i);
      }
    },
  },
  {
    name: 'the invoice, receipt and receipts list give the total and the fee to the payer only, and the lines add up',
    async run(ctx) {
      const b = await paidBooking(ctx, 'inspection', 1015000);
      const invoice = await one(ctx, b.world.buyer, 'select public.get_payment_invoice($1) as r', [b.id]);
      assert.deepEqual([invoice.paid_total_minor, invoice.processing_fee_minor], [b.total, b.fee]);
      assert.equal(invoice.breakdown.total_minor + invoice.processing_fee_minor, invoice.paid_total_minor);
      const receipt = (await svc(ctx.as, 'select public.get_payment_receipt($1) as r', [b.id])).rows[0].r;
      assert.equal(receipt.paid_total_minor, b.total);
      const list = await one(ctx, b.world.buyer, 'select public.buyer_list_payments() as r', []);
      const listed = list.find((p) => p.id === b.id);
      assert.deepEqual([listed.paid_total_minor, listed.processing_fee_minor], [b.total, b.fee]);
      const theirs = await call(ctx.as, b.vendor, 'select public.get_payment_invoice($1) as r', [b.id])
        .then((x) => x.rows[0].r, () => null);
      if (theirs) assert.equal(theirs.paid_total_minor, undefined);
      await assert.rejects(() => call(ctx.as, b.world.buyer, 'select public.payment_paid_figures($1)', [b.id]), /permission denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.get_payment_invoice($1)', [b.id])), /permission denied/);
    },
  },
  {
    name: 'new plan and credit purchases carry the fee on both the local and the international option',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const vendor = (await addQuote(ctx, world, { type: 'fixed', amount: 500000 })).vendor;
      for (const [who, purpose, mode] of [[world.buyer, 'buyer_starter', 'buyer'], [world.buyer, 'credit_topup', 'buyer'],
        [vendor, 'vendor_pro', 'vendor'], [vendor, 'credit_topup', 'vendor']]) {
        const made = await one(ctx, who, "select public.create_payment_invoice($1, '{}'::jsonb, $2) as r", [purpose, mode]);
        const info = await one(ctx, who, 'select public.get_payment_processing($1) as r', [made.payment_id]);
        assert.deepEqual(info.options.map((o) => [o.group, o.fee_minor > 0]), [['local', true], ['international', true]], `${purpose} ${mode}`);
        const price = info.price_minor;
        for (const o of info.options) {
          const a = await one(ctx, who, 'select public.prepare_payment_charge($1, $2) as r', [made.payment_id, o.group]);
          assert.equal(a.charge_minor, price + o.fee_minor);
        }
      }
    },
  },
  {
    name: 'the fee check gives each payment its date and observed provider rate, and an average',
    async run(ctx) {
      const b = await paidBooking(ctx, 'fixed', 1500000);
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      const report = await one(ctx, sup, 'select public.admin_payment_margin_report() as r', []);
      const mine = report.observed_rates.find((r) => r.payment_id === b.id);
      assert.deepEqual([mine.total_minor, mine.estimated], [b.total, false]);
      assert.equal(Number(mine.rate_pct), 1.4);
      assert.ok(mine.paid_at);
      assert.ok(Number(report.average_rate_pct) > 0);
      await assert.rejects(() => call(ctx.as, b.world.buyer, 'select public.admin_payment_margin_report()'), /permission_denied/);
    },
  },
  {
    name: 'the rollback of 283 runs and the migration applies again',
    async run(ctx) {
      const file = (dir) => readFileSync(new URL(`../../../supabase/${dir}/20261211000283_paid_amounts_include_fee${dir === 'rollbacks' ? '.down' : ''}.sql`, import.meta.url), 'utf8');
      // Inside a transaction that is undone, so this connection keeps no stale definitions.
      await ctx.admin.query('begin');
      try {
        const found = async () => (await dbRow(ctx, "select to_regprocedure('public.payment_paid_figures(uuid)') f")).f;
        await ctx.admin.query(file('rollbacks'));
        assert.equal(await found(), null);
        await ctx.admin.query(file('migrations'));
        assert.notEqual(await found(), null);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
