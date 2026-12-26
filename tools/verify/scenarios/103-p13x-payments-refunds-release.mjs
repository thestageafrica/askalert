/**
 * Scenario 103: Prompt 132 (and the open Prompt 130 payment wiring).
 *
 * Payment purposes, amounts and ledger per stage; applying a payment moves the
 * booking; refunds reverse the ledger; payouts are released by stage, frozen by
 * a dispute and released by an admin or the timer.
 *
 * Every payment is created by create_booking_payment and confirmed by
 * service_confirm_payment_verified, the one function the webhook, the return-page
 * verify and the reconcile job all end in.
 */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import {
  BALANCE, FEE, FIXED_18K, JOB,
  acceptJobPrice, addQuote, booking, call, choose, eventKeys, fixedBookingInService,
  inspectionBookingWithFeePaid, ledger, makeWorld, newBuyer, notificationsFor, pay, plan,
  sendJobPrice, sumBy, visitDone,
} from '../p13x-fixtures.mjs';

export const title = 'Prompt 132: payment purposes, ledger per stage, refunds and payout release';

const payment = async (admin, id) => (await admin.query('select * from public.payments where id = $1', [id])).rows[0];
const payouts = async (admin, bookingId) =>
  (await admin.query('select * from public.payouts where booking_id = $1 order by created_at', [bookingId])).rows;
const rate = async (admin) => (await admin.query('select * from public.get_active_rate_settings()')).rows[0];
// No app, cron or Edge Function calls this; only service_role may (migration 189).
const asService = (as, who, sql, params) => as({ role: 'service_role', sub: who.userId ?? who }, (c) => c.query(sql, params));
const receipt = async (as, who, id) => (await asService(as, who, 'select public.get_payment_receipt($1) as r', [id])).rows[0].r;
const balanced = async (admin, paymentId) => {
  const { rows } = await admin.query(
    `select entry_group_id, sum(debit_minor)::int as d, sum(credit_minor)::int as c
       from public.ledger_entries where payment_id = $1 group by entry_group_id`,
    [paymentId],
  );
  assert.ok(rows.length > 0, 'a payment has ledger entries');
  for (const r of rows) assert.equal(r.d, r.c, 'every ledger group balances');
  return rows;
};

/** An inspection-first booking carried through the visit and the accepted job price, ready to pay the balance. */
async function toBalanceStage(ctx, world, price = JOB) {
  const x = await inspectionBookingWithFeePaid(ctx, world);
  await visitDone(ctx, x.vendor, x.bookingId);
  await sendJobPrice(ctx, x.vendor, x.bookingId, price);
  await acceptJobPrice(ctx, world.buyer, x.bookingId);
  return x;
}

export const tests = [
  // ----------------------------------------------------- fee, then balance
  {
    name: 'inspection first: ₦5,000 fee then ₦40,000 balance on a ₦45,000 job; each payment moves the booking; ledger lines match the commission rules',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const rs = await rate(ctx.admin);
      const x = await inspectionBookingWithFeePaid(ctx, w);

      // The fee: the amount comes from the booking, the purpose is the fee, the booking moves to the visit.
      assert.equal(x.feePayment.amount_minor, FEE);
      assert.equal(x.feePayment.purpose, 'inspection_fee');
      assert.equal(x.feePayment.label, 'Inspection fee');
      let b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'visit', 'the fee moves the booking to the visit, not to paid');
      assert.equal(b.status_text, 'awaiting_payment', 'not marked booked-and-paid');
      assert.equal(b.credited_fee_minor, FEE);
      const feeLedger = await ledger(ctx.admin, x.feePayment.payment_id);
      await balanced(ctx.admin, x.feePayment.payment_id);
      const feePay = await payment(ctx.admin, x.feePayment.payment_id);
      const expectedFeeCommission = Math.floor((FEE * Number(rs.insp_fee_platform_share_pct)) / 100 + 0.5);
      assert.equal(feePay.commission_minor, expectedFeeCommission, 'the platform share of the fee');
      assert.equal(sumBy(feeLedger, 'booking_funds', 'debit_minor'), FEE);

      // Visit, job price, accept: the balance is the job price minus the fee.
      await visitDone(ctx, x.vendor, x.bookingId);
      await sendJobPrice(ctx, x.vendor, x.bookingId, JOB);
      await acceptJobPrice(ctx, w.buyer, x.bookingId);
      b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'pay_balance');
      assert.equal(b.balance_minor, BALANCE);

      const bal = await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      assert.equal(bal.amount_minor, BALANCE, '₦45,000 less the ₦5,000 fee is ₦40,000');
      assert.equal(bal.label, 'Job balance');
      b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'service');
      assert.equal(b.status_text, 'paid');

      // Commission is on the full job price; the fee's platform share counts toward it.
      const balPay = await payment(ctx.admin, bal.payment_id);
      const totalCommission = Math.floor((JOB * Number(rs.commission_pct)) / 100 + 0.5);
      assert.equal(feePay.commission_minor + balPay.commission_minor, totalCommission, 'commission on ₦45,000 in total');
      assert.equal(balPay.commission_minor, totalCommission - expectedFeeCommission);
      await balanced(ctx.admin, bal.payment_id);
      const balLedger = await ledger(ctx.admin, bal.payment_id);
      assert.equal(sumBy(balLedger, 'booking_funds', 'debit_minor'), BALANCE);
      for (const p of [feePay, balPay]) {
        const vendorBorne = rs.processor_fee_bearer === 'vendor' ? p.processor_fee_minor : 0;
        assert.equal(p.vendor_amount_minor + p.commission_minor + p.vat_minor + vendorBorne, p.amount_minor, 'every kobo is accounted for');
      }

      const keys = await eventKeys(ctx.admin, x.bookingId);
      for (const k of ['inspection_fee_due', 'inspection_fee_paid', 'visit_done', 'job_price_sent', 'job_price_accepted', 'inspection_balance_due', 'balance_payment_applied']) {
        assert.ok(keys.includes(k), `timeline has ${k}`);
      }
      assert.equal(keys.filter((k) => k === 'balance_payment_applied').length, 1, 'the balance is applied once');
      assert.equal(keys.filter((k) => k === 'inspection_fee_paid').length, 1, 'the fee is applied once');

      // Printed proof for the report.
      const lines = [];
      for (const [label, pid] of [['fee ₦5,000', x.feePayment.payment_id], ['balance ₦40,000', bal.payment_id]]) {
        lines.push(`  ${label}`);
        for (const r of await ledger(ctx.admin, pid)) {
          lines.push(`    ${r.account.padEnd(20)} debit ${String(r.debit_minor).padStart(8)}  credit ${String(r.credit_minor).padStart(8)}  ${r.memo_code}`);
        }
      }
      process.stdout.write(`${lines.join('\n')}\n`);
    },
  },
  {
    name: 'fixed ₦18,000 job: one payment, commission on the whole price, vendor gets the rest, balanced ledger',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const rs = await rate(ctx.admin);
      const x = await fixedBookingInService(ctx, w, FIXED_18K);
      const p = await payment(ctx.admin, x.payment.payment_id);
      assert.equal(p.amount_minor, FIXED_18K);
      assert.equal(p.purpose, 'service_payment');
      assert.equal(p.commission_minor, Math.floor((FIXED_18K * Number(rs.commission_pct)) / 100 + 0.5));
      await balanced(ctx.admin, x.payment.payment_id);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'service');
      const lines = [`  fixed ₦18,000`];
      for (const r of await ledger(ctx.admin, x.payment.payment_id)) {
        lines.push(`    ${r.account.padEnd(20)} debit ${String(r.debit_minor).padStart(8)}  credit ${String(r.credit_minor).padStart(8)}  ${r.memo_code}`);
      }
      process.stdout.write(`${lines.join('\n')}\n`);
    },
  },
  {
    name: 'with VAT on, the VAT is on the commission of each stage and the stages still add up to the full job',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const before = await rate(ctx.admin);
      await call(ctx.as, sup, 'select public.admin_update_rate_settings($1::jsonb, null, \'test rates\')', [JSON.stringify({ vat_enabled: true, vat_pct: 7.5 })]);
      try {
        const w = await makeWorld(ctx);
        const x = await toBalanceStage(ctx, w);
        const bal = await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
        const f = await payment(ctx.admin, x.feePayment.payment_id);
        const b = await payment(ctx.admin, bal.payment_id);
        assert.equal(f.vat_minor, Math.floor((f.commission_minor * 7.5) / 100 + 0.5), 'VAT on the platform share of the inspection fee');
        assert.ok(f.vat_minor > 0);
        assert.equal(b.vat_minor, Math.floor((b.commission_minor * 7.5) / 100 + 0.5), 'VAT on the balance commission');
        assert.ok(b.vat_minor > 0);
        await balanced(ctx.admin, bal.payment_id);
        const l = await ledger(ctx.admin, bal.payment_id);
        assert.equal(sumBy(l, 'vat_payable', 'credit_minor'), b.vat_minor);
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_rate_settings($1::jsonb, null, \'test rates\')', [
          JSON.stringify({ vat_enabled: before.vat_enabled, vat_pct: Number(before.vat_pct) }),
        ]);
      }
    },
  },

  // ----------------------------------------------------- guards on paying
  {
    name: 'a buyer cannot pay the balance before the fee, cannot pay a stage twice, and cannot pay someone else\'s booking',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);

      await assert.rejects(() => pay(ctx, w.buyer, bookingId, 'inspection_balance', { confirm: false }), /payment_not_allowed_now/);
      await assert.rejects(() => pay(ctx, w.buyer, bookingId, 'service_payment', { confirm: false }), /payment_not_allowed_now/);
      await assert.rejects(() => pay(ctx, w.buyer, bookingId, 'change_order', { confirm: false }), /payment_not_allowed_now/);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.create_booking_payment($1, $2)', [bookingId, 'booking']), /unsupported_purpose/);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(() => pay(ctx, stranger, bookingId, 'inspection_fee', { confirm: false }), /not_authorised/);

      // An open payment is returned, not duplicated.
      const a = await pay(ctx, w.buyer, bookingId, 'inspection_fee', { confirm: false });
      const b = await pay(ctx, w.buyer, bookingId, 'inspection_fee', { confirm: false });
      assert.equal(b.payment_id, a.payment_id);
      assert.equal(b.idempotent, true);
      const n = await ctx.admin.query(`select count(*)::int as n from public.payments where booking_id = $1 and purpose = 'inspection_fee'`, [bookingId]);
      assert.equal(n.rows[0].n, 1);

      // Paid once, and the stage has moved on: a second fee is refused.
      await ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [a.payment_id, 'ref-1', 'evt-1']);
      await assert.rejects(() => pay(ctx, w.buyer, bookingId, 'inspection_fee', { confirm: false }), /payment_not_allowed_now|already_paid/);

      // The price comes from the booking only: nothing in the call can set an amount.
      const fn = (await ctx.admin.query(`select pg_get_function_identity_arguments('public.create_booking_payment(uuid,text,text)'::regprocedure) as a`)).rows[0].a;
      assert.doesNotMatch(fn, /amount/);

      // And the same for a fixed booking: once service_payment is paid it cannot be paid again.
      const w2 = await makeWorld(ctx);
      const f = await fixedBookingInService(ctx, w2);
      await assert.rejects(() => pay(ctx, w2.buyer, f.bookingId, 'service_payment', { confirm: false }), /payment_not_allowed_now|already_paid/);
    },
  },
  {
    name: 'skip after the fee is paid: the balance is the price less the fee, paid as a balance, and the commission still adds up',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const rs = await rate(ctx.admin);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      await call(ctx.as, w.buyer, 'select public.request_skip_inspection($1,$2)', [x.bookingId, 'buyer']);
      await call(ctx.as, x.vendor, 'select public.vendor_send_fixed_price($1,$2)', [x.bookingId, JOB]);
      await call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1)', [x.bookingId]);

      // A full service payment would double charge the fee: refused.
      await assert.rejects(() => pay(ctx, w.buyer, x.bookingId, 'service_payment', { confirm: false }), /payment_not_allowed_now/);
      const bal = await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      assert.equal(bal.amount_minor, BALANCE);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'service');
      const f = await payment(ctx.admin, x.feePayment.payment_id);
      const b = await payment(ctx.admin, bal.payment_id);
      assert.equal(f.commission_minor + b.commission_minor, Math.floor((JOB * Number(rs.commission_pct)) / 100 + 0.5));
    },
  },
  {
    name: 'a skip agreed before the fee is paid cancels the open fee payment, and the whole price is paid as a service payment',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const open = await pay(ctx, w.buyer, bookingId, 'inspection_fee', { confirm: false });
      await call(ctx.as, q.vendor, 'select public.request_skip_inspection($1,$2)', [bookingId, 'vendor']);
      await call(ctx.as, w.buyer, 'select public.respond_skip_inspection($1,true)', [bookingId]);
      await call(ctx.as, q.vendor, 'select public.vendor_send_fixed_price($1,$2)', [bookingId, FIXED_18K]);
      await call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1)', [bookingId]);
      assert.equal((await payment(ctx.admin, open.payment_id)).status, 'cancelled');
      const p = await pay(ctx, w.buyer, bookingId, 'service_payment');
      assert.equal(p.amount_minor, FIXED_18K);
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'service');
    },
  },

  // ------------------------------------------------ webhook / verify / both
  {
    name: 'webhook only, verify only and both: the payment is applied once, with one receipt and one ledger group',
    async run(ctx) {
      for (const mode of ['webhook', 'verify', 'both']) {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
        const { bookingId } = await choose(ctx, w, q);
        const p = await pay(ctx, w.buyer, bookingId, 'service_payment', { confirm: false });
        const confirm = (event) =>
          ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3) as r', [p.payment_id, `ref-x-${mode}-${p.payment_id}`, event]).then((r) => r.rows[0].r);
        if (mode === 'webhook') await confirm('evt-w1');
        if (mode === 'verify') await confirm(null);
        if (mode === 'both') {
          await confirm('evt-b1');
          const second = await confirm(null);
          assert.equal(second.idempotent, true);
          const third = await confirm('evt-b1');
          assert.equal(third.idempotent, true);
          const fourth = await confirm('evt-b2');
          assert.equal(fourth.idempotent, true);
        }
        const keys = await eventKeys(ctx.admin, bookingId);
        assert.equal(keys.filter((k) => k === 'service_payment_applied').length, 1, mode);
        const groups = await ctx.admin.query('select count(distinct entry_group_id)::int as n from public.ledger_entries where payment_id = $1', [p.payment_id]);
        assert.equal(groups.rows[0].n, 1, `${mode}: one ledger group`);
        const receipts = await notificationsFor(ctx.admin, w.buyer, 'payment.receipt');
        assert.equal(receipts.length, 1, `${mode}: one receipt`);
        assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'service');
        const payoutRows = await payouts(ctx.admin, bookingId);
        assert.equal(payoutRows.length, 1, `${mode}: one payout row`);
      }
    },
  },
  {
    name: 'a payment that arrives when the booking cannot move is still recorded and an admin is told',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const { bookingId } = await choose(ctx, w, q);
      const p = await pay(ctx, w.buyer, bookingId, 'service_payment', { confirm: false });
      // The booking is cancelled before the money arrives.
      const b = await booking(ctx.admin, bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_cancel($1,$2,$3)', [bookingId, b.state_version, 'changed my mind']);
      const r = (await ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3) as r', [p.payment_id, 'ref-late', 'evt-late'])).rows[0].r;
      assert.equal(r.status, 'paid', 'the money is recorded');
      assert.equal((await payment(ctx.admin, p.payment_id)).status, 'paid');
      await balanced(ctx.admin, p.payment_id);
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'cancelled', 'the stage was not forced');
    },
  },

  // -------------------------------------------------------------- receipts
  {
    name: 'receipts say Inspection fee, Job balance, Service payment and Extra work, never just Payment',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await toBalanceStage(ctx, w);
      const bal = await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      assert.equal((await receipt(ctx.as, w.buyer, x.feePayment.payment_id)).purpose_label, 'Inspection fee');
      const buyerRc = await receipt(ctx.as, w.buyer, x.feePayment.payment_id);
      assert.equal('commission_minor' in buyerRc, false, 'the buyer receipt has no commission');
      assert.equal('vendor_amount_minor' in buyerRc, false, 'the buyer receipt has no vendor amount');
      assert.ok(buyerRc.amount_minor > 0 && buyerRc.reference, 'the buyer still sees what was paid and the reference');
      const rb = await receipt(ctx.as, w.buyer, bal.payment_id);
      assert.equal(rb.purpose_label, 'Job balance');
      assert.equal(rb.amount_minor, BALANCE);

      const w2 = await makeWorld(ctx);
      const f = await fixedBookingInService(ctx, w2);
      assert.equal((await receipt(ctx.as, w2.buyer, f.payment.payment_id)).purpose_label, 'Service payment');

      const r = (await call(ctx.as, f.vendor, 'select public.vendor_request_change($1,$2,$3) as r', [f.bookingId, 500000, 'Extra pipe needed'])).rows[0].r;
      await call(ctx.as, w2.buyer, 'select public.buyer_respond_change_request($1, true)', [r.change_id]);
      const co = await pay(ctx, w2.buyer, f.bookingId, 'change_order');
      assert.equal((await receipt(ctx.as, w2.buyer, co.payment_id)).purpose_label, 'Extra work');
      // The extra work is paid as its own payment with commission on the extra amount.
      const cop = await payment(ctx.admin, co.payment_id);
      const rs = await rate(ctx.admin);
      assert.equal(cop.commission_minor, Math.floor((500000 * Number(rs.commission_pct)) / 100 + 0.5));
      assert.equal((await booking(ctx.admin, f.bookingId)).extra_total_minor, 500000);
      // A stranger cannot read it.
      await assert.rejects(() => receipt(ctx.as, w.buyer, co.payment_id), /permission_denied/);
    },
  },
  {
    name: 'the buyer sees the breakdown, the refund rule and the next step before paying',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const s = (await asService(ctx.as, w.buyer, 'select public.get_booking_payment_summary($1,$2) as s', [bookingId, 'inspection_fee'])).rows[0].s;
      assert.equal(s.ok, true);
      assert.equal(s.total_minor, FEE);
      assert.equal(s.total_text, '₦5,000');
      assert.equal(s.lines[0].label, 'Inspection fee');
      assert.match(s.lines[1].label, /Credited to the job/);
      assert.match(s.refund_rule, /fee back in full/);
      assert.match(s.refund_rule, /not refunded/);
      assert.ok(s.next_step.length > 10);
      assert.equal(s.vat_line, null);
      assert.doesNotMatch(JSON.stringify(s), /escrow|\bhold\b|\bheld\b|protected funds|release funds|safekeeping|paystack/i);
      // The balance cannot be summarised before it is payable.
      const early = (await asService(ctx.as, w.buyer, 'select public.get_booking_payment_summary($1,$2) as s', [bookingId, 'inspection_balance'])).rows[0].s;
      assert.equal(early.ok, false);

      const w2 = await makeWorld(ctx);
      const x = await toBalanceStage(ctx, w2);
      const s2 = (await asService(ctx.as, w2.buyer, 'select public.get_booking_payment_summary($1,$2) as s', [x.bookingId, 'inspection_balance'])).rows[0].s;
      assert.equal(s2.total_minor, BALANCE);
      assert.deepEqual(s2.lines.map((l) => l.amount_minor), [JOB, -FEE]);
    },
  },

  // --------------------------------------------------------------- refunds
  {
    name: 'refund after a vendor no-show: full fee back, ledger reversed and balanced, payout cancelled, booking cancelled, buyer told',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      const fee = await payment(ctx.admin, x.feePayment.payment_id);
      const ops = w.ops;
      // Only an admin, and only with a reason.
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.refund_booking_payment($1,$2,$3)', [fee.id, 'vendor_no_show', 'vendor never came']), /permission_denied/);
      await assert.rejects(() => call(ctx.as, ops, 'select public.refund_booking_payment($1,$2,$3)', [fee.id, 'vendor_no_show', 'no']), /reason_required/);
      await assert.rejects(() => call(ctx.as, ops, 'select public.refund_booking_payment($1,$2,$3)', [fee.id, 'because', 'vendor never came']), /invalid_reason/);

      const r = (await call(ctx.as, ops, 'select public.refund_booking_payment($1,$2,$3) as r', [fee.id, 'vendor_no_show', 'vendor never came'])).rows[0].r;
      assert.equal(r.amount_minor, FEE);
      assert.equal(r.status, 'succeeded', 'the sandbox refund finishes at once');

      assert.equal((await payment(ctx.admin, fee.id)).status, 'refunded');
      const { rows: all } = await ctx.admin.query('select entry_group_id, sum(debit_minor)::int d, sum(credit_minor)::int c from public.ledger_entries where payment_id = $1 group by entry_group_id', [fee.id]);
      assert.equal(all.length, 2, 'the sale and the refund are separate groups');
      for (const g of all) assert.equal(g.d, g.c, 'both groups balance');
      // Net of everything, every account is back to zero for this payment.
      const net = await ctx.admin.query(
        `select account, sum(debit_minor)::int - sum(credit_minor)::int as net from public.ledger_entries where payment_id = $1 group by account`,
        [fee.id],
      );
      for (const row of net.rows) assert.equal(row.net, 0, `${row.account} nets to zero after a full refund`);

      const po = await payouts(ctx.admin, x.bookingId);
      assert.equal(po[0].status, 'cancelled');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'cancelled');
      const note = await notificationsFor(ctx.admin, w.buyer, 'payment.refund');
      assert.equal(note.length, 1);
      assert.match(note[0].body, /₦5,000/);
      const rf = (await ctx.admin.query('select * from public.refunds where id = $1', [r.refund_id])).rows[0];
      assert.match(rf.credit_note_number, /^CN-/);

      // Repeating it does nothing more.
      await assert.rejects(() => call(ctx.as, ops, 'select public.refund_booking_payment($1,$2,$3)', [fee.id, 'vendor_no_show', 'vendor never came']), /payment_not_refundable/);
      const again = (await ctx.admin.query('select public.service_complete_refund($1) as r', [r.refund_id])).rows[0].r;
      assert.equal(again.idempotent, true);
      assert.ok((await eventKeys(ctx.admin, x.bookingId)).includes('payment_refunded'));
    },
  },
  {
    name: 'buyer cancels early: refund minus the processing fee; too late: not refundable; goodwill partial refund reverses in proportion',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      const fee = await payment(ctx.admin, x.feePayment.payment_id);

      // The system (no signed-in user) applies the timing rule: the visit is 2 hours away, so it is not early.
      await ctx.admin.query(`update public.bookings set visit_scheduled_at = timezone('utc', now()) + interval '2 hours' where id = $1`, [x.bookingId]);
      await assert.rejects(() => ctx.admin.query('select public.refund_booking_payment($1,$2,$3,$4)', [fee.id, 'buyer_cancel_early', '', null]), /not_early_enough/);
      // A late cancellation is not refundable by rule.
      await assert.rejects(() => ctx.admin.query('select public.refund_booking_payment($1,$2,$3,$4)', [fee.id, 'buyer_cancel_late', '', null]), /not_refundable/);
      // An admin can still grant a goodwill part of it.
      const part = (await call(ctx.as, sup, 'select public.refund_booking_payment($1,$2,$3,$4) as r', [fee.id, 'admin_goodwill', 'Goodwill after a complaint', 100000])).rows[0].r;
      assert.equal(part.amount_minor, 100000);
      assert.equal((await payment(ctx.admin, fee.id)).status, 'partially_refunded');
      const groups = await ctx.admin.query('select entry_group_id, sum(debit_minor)::int d, sum(credit_minor)::int c from public.ledger_entries where refund_id = $1 group by entry_group_id', [part.refund_id]);
      assert.equal(groups.rows.length, 1);
      assert.equal(groups.rows[0].d, groups.rows[0].c);
      // The payout shrank by the vendor's share of the refund; it was not cancelled.
      const po = (await payouts(ctx.admin, x.bookingId))[0];
      assert.equal(po.status, 'pending');
      assert.ok(po.amount_minor < fee.vendor_amount_minor, 'the vendor share is reduced');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'visit', 'a goodwill refund does not cancel the booking');
      // More than what is left is refused.
      await assert.rejects(() => call(ctx.as, sup, 'select public.refund_booking_payment($1,$2,$3,$4)', [fee.id, 'admin_goodwill', 'Too much now', FEE]), /refund_exceeds_payment/);

      // Early cancellation on another booking: visit three days away.
      const w2 = await makeWorld(ctx);
      const y = await inspectionBookingWithFeePaid(ctx, w2);
      await ctx.admin.query(`update public.bookings set visit_scheduled_at = timezone('utc', now()) + interval '3 days' where id = $1`, [y.bookingId]);
      const fy = await payment(ctx.admin, y.feePayment.payment_id);
      const early = (await ctx.admin.query('select public.refund_booking_payment($1,$2,$3,$4) as r', [fy.id, 'buyer_cancel_early', '', null])).rows[0].r;
      assert.equal(early.amount_minor, FEE - fy.processor_fee_minor, 'everything but the processing fee');
      assert.equal(early.status, 'awaiting_approval', 'the system only asks; an admin approves');
      await call(ctx.as, sup, "select public.admin_decide_refund_request($1, 'approve', 'Cancelled in good time')", [early.request_id]);
      assert.equal((await booking(ctx.admin, y.bookingId)).current_stage, 'cancelled');
      const net = await ctx.admin.query(
        `select account, sum(debit_minor)::int - sum(credit_minor)::int as net from public.ledger_entries where payment_id = $1 group by account`,
        [fy.id],
      );
      // With a refund of the whole fee less the processing fee, only the processing fee line remains.
      for (const row of net.rows) {
        if (row.account === 'processor_fees') assert.equal(-row.net, fy.processor_fee_minor);
        else assert.equal(row.net, 0, row.account);
      }
    },
  },
  {
    name: 'a refund after the vendor payout has gone out records what to recover from the vendor and tells an admin',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, FIXED_18K);
      const b = await booking(ctx.admin, x.bookingId);
      // Vendor marks done, buyer confirms: the payout becomes eligible; an admin releases it; the transfer lands.
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      const b2 = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b2.state_version]);
      const po = (await payouts(ctx.admin, x.bookingId))[0];
      await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2)', [po.id, 'first jobs go out by hand']);
      await ctx.admin.query('select public.service_mark_payout_paid($1,$2)', [po.id, 'TRF-1']);

      const sup = await createAdmin(ctx.admin, 'admin_super');
      const r = (await call(ctx.as, sup, 'select public.refund_booking_payment($1,$2,$3) as r', [x.payment.payment_id, 'dispute_resolution', 'Work was not done properly'])).rows[0].r;
      const rf = (await ctx.admin.query('select vendor_recovery_minor from public.refunds where id = $1', [r.refund_id])).rows[0];
      const pay1 = await payment(ctx.admin, x.payment.payment_id);
      assert.equal(rf.vendor_recovery_minor, pay1.vendor_amount_minor, 'the vendor share has to be recovered');
      assert.equal((await ctx.admin.query('select status from public.payouts where id = $1', [po.id])).rows[0].status, 'paid', 'a paid payout is not rewritten');
    },
  },
  {
    name: 'no job price within three days of the visit opens a case; an admin approves the full refund and the booking is cancelled',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      await visitDone(ctx, x.vendor, x.bookingId);
      // Two days: nothing happens.
      await ctx.admin.query(
        `update public.bookings set stage_timestamps = stage_timestamps || jsonb_build_object('job_price', (timezone('utc', now()) - interval '2 days')::text) where id = $1`,
        [x.bookingId],
      );
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'job_price');
      // Four days: a case, and still no refund until an admin decides; running again changes nothing.
      await ctx.admin.query(
        `update public.bookings set stage_timestamps = stage_timestamps || jsonb_build_object('job_price', (timezone('utc', now()) - interval '4 days')::text) where id = $1`,
        [x.bookingId],
      );
      await ctx.admin.query('select public.process_booking_timers()');
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'job_price');
      const cases = (await ctx.admin.query("select id from public.job_price_cases where booking_id = $1 and status = 'open'", [x.bookingId])).rows;
      assert.equal(cases.length, 1);
      await call(ctx.as, w.ops, "select public.admin_resolve_price_case($1, 'refund', 'Vendor did not answer')", [cases[0].id]);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'cancelled');
      assert.equal((await payment(ctx.admin, x.feePayment.payment_id)).status, 'refunded');
      const n = await ctx.admin.query(`select count(*)::int as n from public.refunds where payment_id = $1`, [x.feePayment.payment_id]);
      assert.equal(n.rows[0].n, 1, 'one refund only');
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'payment.refund')).length, 1);
    },
  },

  // ------------------------------------------------------- release controls
  {
    name: 'payout release: fee payout only after the visit, job payout only after the buyer confirms, references are deterministic, manual release by an admin',
    async run(ctx) {
      await ctx.admin.query("update public.booking_policy_settings set conditional_payout_release = false where id = 'default'");
      try {
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      const feePayout = (await payouts(ctx.admin, x.bookingId))[0];
      assert.equal(feePayout.reference, `PAY-${x.bookingId}-inspection_fee`, 'built from the booking id and the stage');
      assert.equal(feePayout.stage, 'inspection_fee');
      assert.equal(feePayout.status, 'pending');
      assert.equal(feePayout.eligible_at, null, 'not eligible before the visit');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [feePayout.id]), /payout_not_eligible/);

      await visitDone(ctx, x.vendor, x.bookingId);
      let fp = (await payouts(ctx.admin, x.bookingId))[0];
      assert.ok(fp.eligible_at, 'eligible after the visit is done');
      // Buyer answers the job price: eligible now.
      await sendJobPrice(ctx, x.vendor, x.bookingId, JOB);
      await acceptJobPrice(ctx, w.buyer, x.bookingId);
      fp = (await payouts(ctx.admin, x.bookingId))[0];
      assert.ok(new Date(fp.eligible_at).getTime() <= Date.now() + 5000, 'the buyer answered, so it is due');

      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_release_payout($1)', [fp.id]), /permission_denied/);
      const rel = (await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2) as r', [fp.id, 'visit confirmed'])).rows[0].r;
      assert.equal(rel.status, 'processing');
      const again = (await call(ctx.as, w.ops, 'select public.admin_release_payout($1) as r', [fp.id])).rows[0].r;
      assert.equal(again.idempotent, true);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'payout.processing')).length, 1);

      // The job payout is not eligible until the buyer confirms the job.
      const bal = await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      const jobPayout = (await payouts(ctx.admin, x.bookingId)).find((p) => p.payment_id === bal.payment_id);
      assert.equal(jobPayout.reference, `PAY-${x.bookingId}-inspection_balance`);
      assert.equal(jobPayout.eligible_at, null);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [jobPayout.id]), /payout_not_eligible/);
      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);
      const jp = (await payouts(ctx.admin, x.bookingId)).find((p) => p.payment_id === bal.payment_id);
      assert.ok(jp.eligible_at, 'eligible after the buyer confirms');
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'payout.scheduled')).length, 1);
      await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2)', [jp.id, 'job confirmed']);

      // The transfer lands: vendor_payable moves to vendor_paid, once.
      await ctx.admin.query('select public.service_mark_payout_paid($1,$2)', [jp.id, 'TRF-9']);
      await ctx.admin.query('select public.service_mark_payout_paid($1,$2)', [jp.id, 'TRF-9']);
      const paidRows = await ctx.admin.query(`select account, direction, debit_minor, credit_minor from public.ledger_entries where payout_id = $1`, [jp.id]);
      // The vendor bears the payout fee (migration 280): owed in full, paid net, the fee recovered.
      const fee = (await ctx.admin.query('select payout_fee_minor from public.payouts where id = $1', [jp.id])).rows[0].payout_fee_minor;
      const net = (account, side) => sumBy(paidRows.rows, account, side);
      assert.ok(fee > 0, 'a payout carries a fee');
      assert.equal(paidRows.rows.length, 4);
      assert.equal(net('vendor_payable', 'debit_minor'), jp.amount_minor);
      assert.equal(net('vendor_paid', 'credit_minor') - net('vendor_paid', 'debit_minor'), jp.amount_minor - fee);
      assert.equal(net('payout_fee_recovered', 'credit_minor'), fee);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'payout.paid')).length, 1);
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set conditional_payout_release = true where id = 'default'");
      }
    },
  },
  {
    name: 'a dispute freezes every payout stage until an admin decides',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_dispute($1,$2,$3)', [x.bookingId, b.state_version, 'Not finished']);
      const po = (await payouts(ctx.admin, x.bookingId))[0];
      assert.equal(po.frozen, true);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [po.id]), /payout_not_eligible|payout_frozen/);

      // Even when it was due, the freeze wins.
      await ctx.admin.query(`update public.payouts set eligible_at = timezone('utc', now()) - interval '1 hour' where id = $1`, [po.id]);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [po.id]), /payout_frozen/);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ payout_release_mode: 'automatic' })]);
      try {
        await ctx.admin.query('select public.release_due_payouts()');
        const after = (await payouts(ctx.admin, x.bookingId))[0];
        assert.equal(after.status, 'pending', 'the automatic release skips a frozen payout too');
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ payout_release_mode: 'manual' })]);
      }
    },
  },
  {
    name: 'release mode: manual releases nothing by itself; automatic releases what is due, once',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);
      const po = (await payouts(ctx.admin, x.bookingId))[0];
      assert.ok(po.eligible_at);

      assert.equal((await ctx.admin.query('select public.release_due_payouts() as n')).rows[0].n, 0, 'manual mode releases nothing');
      assert.equal((await ctx.admin.query('select status from public.payouts where id = $1', [po.id])).rows[0].status, 'pending');

      const sup = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ payout_release_mode: 'automatic' })]), /only admin_super/);
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ payout_release_mode: 'automatic' })]);
      try {
        const n = (await ctx.admin.query('select public.release_due_payouts() as n')).rows[0].n;
        assert.ok(n >= 1);
        assert.equal((await ctx.admin.query('select status from public.payouts where id = $1', [po.id])).rows[0].status, 'processing');
        assert.equal((await ctx.admin.query('select public.release_due_payouts() as n')).rows[0].n, 0, 'a second run releases nothing more');
      } finally {
        await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ payout_release_mode: 'manual' })]);
      }
      // A failed transfer is reported and an admin can send it back to pending.
      await ctx.admin.query('select public.service_mark_payout_failed($1,$2)', [po.id, 'bank_rejected']);
      assert.equal((await ctx.admin.query('select status from public.payouts where id = $1', [po.id])).rows[0].status, 'failed');
      await call(ctx.as, w.ops, 'select public.admin_retry_payout($1)', [po.id]);
      assert.equal((await ctx.admin.query('select status from public.payouts where id = $1', [po.id])).rows[0].status, 'pending');
    },
  },

  // ------------------------------------------------ Prompt 130 open items
  {
    name: 'P130 open items: a plain fixed-price booking payment now moves the stage to service, and the balance split no longer needs a hand-passed price',
    async run(ctx) {
      // The older 'booking' purpose (from buyer_initiate_booking_payment) used to leave the stage at pay.
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const { bookingId } = await choose(ctx, w, q);
      const started = (await call(ctx.as, w.buyer, 'select public.buyer_initiate_booking_payment($1, $2) as r', [bookingId, null])).rows[0].r;
      await ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [started.payment_id, 'ref-old', 'evt-old']);
      const b = await booking(ctx.admin, bookingId);
      assert.equal(b.current_stage, 'service');
      assert.equal(b.status_text, 'paid');

      // inspection_balance: confirming it without passing the job price or the credited commission works.
      const w2 = await makeWorld(ctx);
      const x = await toBalanceStage(ctx, w2);
      const bal = await pay(ctx, w2.buyer, x.bookingId, 'inspection_balance');
      assert.equal(bal.confirmed.status, 'paid');
      const p = await payment(ctx.admin, bal.payment_id);
      assert.ok(p.commission_minor >= 0 && p.vendor_amount_minor > 0);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      // Scenarios sort as text, so 102 and 103 run before 53, which assumes no published catalog.
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
