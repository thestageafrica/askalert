/** Scenario 629: what a text says about a refund and the processing fee is what the refund does, by the rule saved on the payment (migration 546). */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';
import { dispute, resolve } from '../p44-fixtures.mjs';
import * as club from '../p38-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';
import { buyerMoneyLine } from '../../../apps/web/src/lib/app/closed-booking-remote.ts';

export const title = 'Refund wording follows the rule saved on the payment, with the amount that is really sent';

const one = async (ctx, who, sql, params = []) => (await call(ctx.as, who, sql, params)).rows[0].r;
const row = async (ctx, sql, params = []) => (await ctx.admin.query(sql, params)).rows[0];
const naira = async (ctx, minor) => (await row(ctx, 'select public.format_naira_minor($1::int) as t', [minor])).t;
const words = async (ctx, total, back, paid) => (back > 0
  ? `${await naira(ctx, total)} (including the ${await naira(ctx, back)} processing fee)`
  : `${await naira(ctx, total)} (the ${await naira(ctx, paid)} processing fee is not included)`);
const lines = (ctx, id) => row(ctx, `select coalesce(sum(amount_minor), 0)::int as total, coalesce(sum(amount_minor) filter (where covers = 'processing_fee'), 0)::int as fee,
  coalesce(sum(amount_minor) filter (where covers = 'price'), 0)::int as price from public.refunds where payment_id = $1 and status <> 'failed'`, [id]);
const notices = async (ctx, user, like = '%') => (await ctx.admin.query('select event_type, body from public.notifications where user_id = $1 and event_type like $2 order by created_at', [String(user), like])).rows;

const boss = (ctx) => createAdmin(ctx.admin, 'admin_super');
const box = (ctx, sup, on) => call(ctx.as, sup, "select public.admin_set_refund_settings($1, 30, 'wording test')", [on]);
/** Runs fn with the box set, and always puts it back on. */
async function under(ctx, sup, on, fn) {
  await box(ctx, sup, on);
  try { return await fn(); } finally { await box(ctx, sup, true); }
}

let txId = 9700000;
async function apply(ctx, prepared, { bps = 200, country = 'NG' } = {}) {
  txId += 1;
  const fee = Math.round((prepared.charge_minor * bps) / 10000);
  const cost = fee + Math.round((fee * 750) / 10000);
  const answer = {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: prepared.tx_ref, flw_ref: `FLW-${txId}`, amount: prepared.charge_minor / 100,
    app_fee: fee / 100, merchant_fee: 0, payment_type: 'card', card: { country }, amount_settled: (prepared.charge_minor - cost) / 100,
  };
  const args = applyArgs(readFlwVerify(answer), answer.tx_ref, `flutterwave:charge.completed:${txId}`);
  const keys = Object.keys(args);
  return (await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
}
/** A booking with one stage payment, made while the box is as it is now. */
async function made(ctx, { type = 'fixed', card = {} } = {}) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type, amount: type === 'fixed' ? 1500000 : 500000 });
  const { bookingId } = await choose(ctx, world, quote);
  const { payment_id: id } = await one(ctx, world.buyer, 'select public.create_booking_payment($1, $2, null) as r', [bookingId, type === 'fixed' ? 'service_payment' : 'inspection_fee']);
  const before = await one(ctx, world.buyer, 'select public.get_payment_processing($1) as r', [id]);
  const prepared = await one(ctx, world.buyer, "select public.prepare_payment_charge($1, 'local') as r", [id]);
  const applied = await apply(ctx, prepared, card);
  const p = await row(ctx, 'select * from public.payments where id = $1', [id]);
  return { world, vendor: quote.vendor, buyer: world.buyer, bookingId, id, before, prepared, applied, p, fee: p.processing_fee_minor };
}

export const tests = [
  {
    name: 'before and after paying, both ways: the sentence next to the fee, the rules, the invoice and the receipt say the same',
    async run(ctx) {
      const sup = await boss(ctx);
      for (const on of [true, false]) {
        const c = await under(ctx, sup, on, () => made(ctx));
        assert.equal(c.p.processing_snapshot.fee_back, on);
        for (const o of c.before.options) {
          const f = await naira(ctx, o.fee_minor);
          assert.equal(o.refund_line, on ? `The ${f} payment processing fee is refunded.` : `If you are refunded, the ${f} payment processing fee is not returned.`);
        }
        // The box is on again now: a payment made while it was off still says "not returned".
        const f = await naira(ctx, c.fee);
        const paid = on ? `If you are refunded, the ${f} payment processing fee is refunded too.` : `If you are refunded, the ${f} payment processing fee is not returned.`;
        const invoice = await one(ctx, c.buyer, 'select public.get_payment_invoice($1) as r', [c.id]);
        assert.equal(invoice.processing_refund_line, paid);
        const receipt = (await notices(ctx, c.buyer, 'payment.%')).find((n) => n.body.includes('payment processing fee'));
        assert.ok(receipt.body.includes(paid), receipt.body);
        const rules = (await one(ctx, c.buyer, 'select public.get_refund_rules($1) as r', [c.id])).rules.join(' ');
        assert.match(rules, on ? /payment processing fee is refunded\. A part refund returns the same share/ : /payment processing fee is not returned\./);
        assert.doesNotMatch(rules, /provider returns/);
      }
    },
  },
  {
    name: 'a payment made with the box on keeps it after the box goes off, and the reverse; the amount said is the amount sent',
    async run(ctx) {
      const sup = await boss(ctx);
      for (const on of [true, false]) {
        const c = await under(ctx, sup, on, () => made(ctx));
        await under(ctx, sup, !on, async () => {
          const money = (await row(ctx, 'select public.dispute_money($1) as r', [c.bookingId])).r;
          assert.deepEqual([money.processing_fee_minor, money.processing_fee_back_minor], [c.fee, on ? c.fee : 0]);
          await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops')", [c.id]);
          const sent = await lines(ctx, c.id);
          assert.deepEqual([sent.price, sent.fee, sent.total], [c.p.amount_minor, on ? c.fee : 0, c.p.amount_minor + (on ? c.fee : 0)]);
          const say = await words(ctx, sent.total, sent.fee, c.fee);
          assert.equal((await row(ctx, 'select public.booking_refund_words($1) as w', [c.bookingId])).w, say);
          const event = (await one(ctx, c.buyer, 'select public.get_booking_plan($1) as r', [c.bookingId])).timeline.find((e) => e.event_key === 'payment_refunded');
          if (event) assert.equal(event.meta.refund_words, say);
          // The vendor is never shown what the buyer paid in fees.
          assert.ok(!JSON.stringify(await one(ctx, c.vendor, 'select public.get_booking_plan($1) as r', [c.bookingId])).includes('refund_words'));
        });
      }
    },
  },
  {
    name: 'cancelling a visit: the charge and the refund shown first are the ones used, early and late, both ways',
    async run(ctx) {
      const sup = await boss(ctx);
      for (const on of [true, false]) {
        for (const late of [false, true]) {
          const c = await under(ctx, sup, on, () => made(ctx, { type: 'inspection' }));
          await ctx.admin.query(`update public.bookings set visit_scheduled_at = timezone('utc', now()) + interval '${late ? '2 hours' : '5 days'}' where id = $1`, [c.bookingId]);
          const seen = await one(ctx, c.buyer, 'select public.booking_cancel_preview($1) as r', [c.bookingId]);
          const vendor = await one(ctx, c.vendor, 'select public.booking_cancel_preview($1) as r', [c.bookingId]);
          assert.equal(vendor.line, 'If you cancel, the buyer gets the whole inspection fee back.');
          assert.equal(vendor.refund_minor, undefined);
          const version = (await row(ctx, 'select state_version as v from public.bookings where id = $1', [c.bookingId])).v;
          await one(ctx, c.buyer, "select public.booking_cancel_visit($1, $2, 'changed my mind') as r", [c.bookingId, version]);
          const q = await row(ctx, "select * from public.refund_requests where booking_id = $1 and status = 'pending'", [c.bookingId]);
          const money = async (who) => (await one(ctx, who, 'select public.booking_closure_summary($1) as r', [c.bookingId])).money;
          const waiting = (await money(c.buyer)).refund_words;
          assert.equal((await money(c.vendor))?.refund_words, undefined, 'the vendor does not see the fee of the buyer');
          await call(ctx.as, sup, "select public.admin_decide_refund_request($1, 'approve', 'Checked the booking')", [q.id]);
          const sent = await lines(ctx, c.id);
          assert.deepEqual([seen.refund_minor, seen.fee_minor, seen.charge_minor], [sent.total, sent.fee, c.p.amount_minor - sent.price], `${on} ${late}`);
          assert.equal(seen.late, late);
          assert.equal(sent.fee > 0, on);
          const say = await words(ctx, sent.total, sent.fee, c.fee);
          assert.ok(seen.line.includes(say), seen.line);
          assert.equal(waiting, say);
          const now = await money(c.buyer);
          assert.equal(now.refund_words, say);
          assert.ok(buyerMoneyLine(now, (n) => String(n)).includes(say));
          if (late) assert.ok(seen.line.includes(`late cancellation charge of ${await naira(ctx, seen.charge_minor)}`));
        }
      }
      const c = await made(ctx, { type: 'inspection' });
      const other = await makeWorld(ctx);
      await assert.rejects(() => one(ctx, other.buyer, 'select public.booking_cancel_preview($1) as r', [c.bookingId]), /not_authorised/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (q) => q.query('select public.booking_cancel_preview($1)', [c.bookingId])), /permission denied/);
    },
  },
  {
    name: 'a card that cost more: the amount shown before cancelling is the amount asked for, both ways',
    async run(ctx) {
      const sup = await boss(ctx);
      for (const on of [true, false]) {
        const c = await under(ctx, sup, on, () => made(ctx, { card: { bps: 480, country: 'US' } }));
        assert.equal(c.applied.reason, 'fee_shortfall');
        const hold = await one(ctx, c.buyer, 'select public.get_payment_fee_hold($1) as r', [c.id]);
        assert.equal(hold.paid_minor - hold.provider_cost_minor, hold.refund_minor);
        await ctx.admin.query("update public.payments set fee_shortfall_deadline = timezone('utc', now()) - interval '1 minute' where id = $1", [c.id]);
        await svc(ctx.as, 'select public.fee_shortfall_expire()');
        const q = await row(ctx, 'select amount_minor from public.refund_requests where payment_id = $1', [c.id]);
        assert.equal(q.amount_minor, hold.refund_minor);
        const told = (await notices(ctx, c.buyer, 'payment.fee_shortfall'))[0];
        if (told) assert.match(told.body, /less what the payment provider charged/);
      }
    },
  },
  {
    name: 'a dispute: the buyer reads the amount with the fee rule; the vendor hears about a part already paid, and the fee only when it stays',
    async run(ctx) {
      const sup = await boss(ctx);
      for (const on of [true, false]) {
        const c = await under(ctx, sup, on, () => made(ctx));
        const claim = await dispute(ctx, { ...c, requestId: c.world.created.request_id });
        const say = async (side) => (await row(ctx, 'select public.dispute_words($1, $2) as w', [claim, side])).w.decision;
        await resolve(ctx, sup, claim, 'refund_full');
        const sent = await lines(ctx, c.id);
        assert.ok((await say('buyer')).includes(await words(ctx, sent.total, sent.fee, c.fee)), await say('buyer'));
        assert.equal(/The processing fee is not part of any refund\./.test(await say('vendor')), !on);
        assert.doesNotMatch(await say('vendor'), /already paid to you/);
        await ctx.admin.query("update public.payouts set status = 'paid' where booking_id = $1", [c.bookingId]);
        assert.match(await say('vendor'), /A part already paid to you is handled separately\./);
      }
    },
  },
  {
    name: 'a plan: the refund rule is shown with the price, from the settings, and a paid plan keeps its own rule',
    async run(ctx) {
      const save = async (value) => club.one(ctx, await club.staff(ctx, 'admin_super'), 'select public.admin_save_plan_setting($1, $2, $3) as r', ['refund_return_fee', value, 'wording test']);
      const buy = async () => {
        const buyer = await club.buyer(ctx);
        const quote = await club.one(ctx, buyer, "select public.my_plan_quote((select id from public.plans where id like 'plan_buyer_%' and id <> 'plan_buyer_free' order by id limit 1), 1) as r");
        const inv = await club.one(ctx, buyer, "select public.create_payment_invoice('buyer_starter', $1::jsonb, 'buyer') as r", [JSON.stringify({ months: 1 })]);
        return { buyer, quote, id: inv.payment_id, rules: (await club.one(ctx, buyer, 'select public.get_refund_rules($1) as r', [inv.payment_id])).rules.join(' ') };
      };
      const off = await buy();
      assert.match(off.quote.refund_rules.join(' '), /within 48 hours of paying, if you have not used the plan\. An upgrade to a bigger plan is not refunded\. The payment processing fee is not returned\./);
      assert.match(off.rules, /processing fee is not returned/);
      await save(1);
      try {
        const on = await buy();
        assert.match(on.quote.refund_rules.join(' '), /The payment processing fee is refunded\./);
        const rule = async (id) => (await row(ctx, "select public.payment_fee_rule(processing_snapshot, purpose, 'plan_refund') as r from public.payments where id = $1", [id])).r;
        assert.deepEqual([await rule(off.id), await rule(on.id)], ['never', 'always']);
        await save(0);
        assert.deepEqual([await rule(off.id), await rule(on.id)], ['never', 'always'], 'a later change does not touch a payment');
      } finally {
        await save(0);
      }
    },
  },
  {
    name: 'staff see the same words, a live example, and nobody signed in can call the inner functions',
    async run(ctx) {
      const sup = await boss(ctx);
      await made(ctx);
      const q = await one(ctx, sup, 'select public.admin_refund_queue() as r');
      assert.ok(q.example.fee_minor > 0 && q.example.price_minor > 0);
      const open = (await ctx.admin.query(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('fee_back_now','payment_fee_rule','processing_fee_refund_part','two_part_fee_refund_part','late_cancel_refund_minor','fee_shortfall_refund_minor','refund_words',
          'fee_refund_line','refund_figures','refund_request_figures','booking_refund_words','plan_refund_rules')
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`)).rows;
      assert.deepEqual(open, []);
    },
  },
];
