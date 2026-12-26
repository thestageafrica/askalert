import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, ledger, makeWorld, sumBy } from '../p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';

export const title = 'Processing fee after payment: shortfall, excess, double charge, settlement, refunds, chargebacks and margin';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const row = async (ctx, id) => (await ctx.admin.query('select * from public.payments where id = $1', [id])).rows[0];
const count = async (ctx, sql, params) => Number((await ctx.admin.query(sql, params)).rows[0].count);
const notices = (ctx, userId, event) =>
  count(ctx, 'select count(*) from public.notifications where user_id = $1 and event_type = $2', [String(userId), event]);

let txId = 9000000;
/** A recorded verify answer: what the provider took is its percentage of the charge plus 7.5% VAT on it. */
function recorded(txRef, chargeMinor, { bps = 200, country = 'NG', settled = true, extra = {} } = {}) {
  const fee = Math.round((chargeMinor * bps) / 10000);
  const cost = fee + Math.round((fee * 750) / 10000);
  txId += 1;
  return {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: txRef, flw_ref: `FLW-${txId}`, amount: chargeMinor / 100,
    app_fee: fee / 100, merchant_fee: 0, payment_type: 'card', card: { country },
    ...(settled ? { amount_settled: (chargeMinor - cost) / 100 } : {}), ...extra,
  };
}
async function apply(ctx, answer) {
  const reading = readFlwVerify(answer);
  const args = applyArgs(reading, answer.tx_ref, `flutterwave:charge.completed:${answer.id}`);
  const keys = Object.keys(args);
  const sql = `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  return (await svc(ctx.as, sql, keys.map((k) => args[k]))).rows[0].r;
}
/** A fixed-price booking whose stage payment waits to be paid. */
async function booking(ctx, amount = 1500000) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount });
  const { bookingId } = await choose(ctx, world, quote);
  const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
  const price = (await row(ctx, made.payment_id)).amount_minor;
  const prepare = (group, id = made.payment_id) => one(ctx, world.buyer, 'select public.prepare_payment_charge($1, $2) as r', [id, group]);
  const stage = async () => (await ctx.admin.query('select current_stage from public.bookings where id = $1', [bookingId])).rows[0].current_stage;
  return { world, vendor: quote.vendor, bookingId, id: made.payment_id, price, prepare, stage };
}
const payout = async (ctx, id) => (await ctx.admin.query('select * from public.payouts where payment_id = $1', [id])).rows[0];
const margin = async (ctx, sup) => one(ctx, sup, 'select public.admin_payment_margin_report() as r');

export const tests = [
  {
    name: 'a local card on the local choice: paid, the books balance, the vendor share is unchanged',
    async run(ctx) {
      const c = await booking(ctx);
      const attempt = await c.prepare('local');
      // The price alone is not what was asked for.
      assert.equal((await apply(ctx, recorded(attempt.tx_ref, c.price))).reason, 'amount_mismatch');
      assert.equal((await apply(ctx, recorded(attempt.tx_ref, attempt.charge_minor))).ok, true);
      const p = await row(ctx, c.id);
      assert.deepEqual([p.status, p.card_class, p.processing_fee_minor], ['paid', 'local', attempt.charge_minor - c.price]);
      assert.ok(p.processing_variance_minor >= -1 && p.processing_variance_minor < 100, String(p.processing_variance_minor));
      const rows = await ledger(ctx.admin, c.id);
      assert.equal(sumBy(rows, 'booking_funds', 'debit_minor'), attempt.charge_minor);
      assert.equal(sumBy(rows, 'processing_fee_income', 'credit_minor'), p.processing_fee_minor);
      const split = (await svc(ctx.as, "select public.split_payment($1, 'service_payment', to_jsonb(r)) as s from public.get_active_rate_settings() r", [p.base_minor])).rows[0].s;
      assert.equal((await payout(ctx, c.id)).amount_minor, split.vendor_amount_minor);
      assert.equal(await notices(ctx, c.world.buyer, 'payment.fee_shortfall'), 0);
      const told = (await ctx.admin.query('select body from public.notifications where dedupe_key = $1', [`payment.receipt:${c.id}`])).rows;
      assert.match(told[0].body, /Includes a ₦[\d,]+(\.\d\d)? payment processing fee\./);
    },
  },
  {
    name: 'the payout waits for settlement; the booking moves at once',
    async run(ctx) {
      const c = await booking(ctx);
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const before = await c.stage();
      const attempt = await c.prepare('local');
      await apply(ctx, recorded(attempt.tx_ref, attempt.charge_minor));
      assert.notEqual(await c.stage(), before);
      const po = await payout(ctx, c.id);
      await ctx.admin.query("update public.payouts set eligible_at = timezone('utc', now()) - interval '1 minute' where id = $1", [po.id]);
      await assert.rejects(() => call(ctx.as, ops, "select public.admin_release_payout($1, 'test') as r", [po.id]), /awaiting_settlement/);
      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic'");
      try {
        await svc(ctx.as, 'select public.release_due_payouts()');
        assert.equal((await payout(ctx, c.id)).status, 'pending');
        await assert.rejects(() => call(ctx.as, c.world.buyer, "select public.admin_mark_payment_settled($1, 'seen in bank')", [c.id]), /permission_denied/);
        await assert.rejects(() => call(ctx.as, ops, "select public.admin_mark_payment_settled($1, 'seen in bank')", [c.id]), /permission_denied/);
        const sup = await createAdmin(ctx.admin, 'admin_super');
        await call(ctx.as, sup, "select public.admin_mark_payment_settled($1, 'seen in bank')", [c.id]);
        await svc(ctx.as, 'select public.release_due_payouts()');
        assert.equal((await payout(ctx, c.id)).status, 'processing');
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual'");
      }
    },
  },
  {
    name: 'a foreign card on the local choice holds everything, sends one notice, and the grossed-up difference releases it',
    async run(ctx) {
      const c = await booking(ctx);
      const attempt = await c.prepare('local');
      const before = await c.stage();
      const vendorNotices = await count(ctx, 'select count(*) from public.notifications where user_id = $1', [String(c.vendor.userId)]);
      const answer = recorded(attempt.tx_ref, attempt.charge_minor, { bps: 480, country: 'US' });
      const first = await apply(ctx, answer);
      assert.equal(first.reason, 'fee_shortfall');
      assert.equal((await apply(ctx, answer)).reason, 'fee_shortfall');
      const held = await row(ctx, c.id);
      assert.deepEqual([held.status, held.card_class, held.paid_at], ['fee_shortfall', 'international', null]);
      assert.ok(held.fee_shortfall_minor > 0);
      assert.equal(await c.stage(), before);
      assert.equal(await payout(ctx, c.id), undefined);
      assert.equal(await count(ctx, 'select count(*) from public.notifications where user_id = $1', [String(c.vendor.userId)]), vendorNotices);
      assert.equal(await notices(ctx, c.world.buyer, 'payment.fee_shortfall'), 1);
      const difference = (await one(ctx, c.world.buyer, 'select public.get_payment_fee_hold($1) as r', [c.id])).difference_payment_id;
      const top = await c.prepare('local', difference);
      assert.equal(top.charge_minor > held.fee_shortfall_minor, true);
      const info = await one(ctx, c.world.buyer, 'select public.get_payment_processing($1) as r', [difference]);
      assert.deepEqual(info.options.map((o) => [o.group, o.total_minor]), [['international', top.charge_minor]]);
      assert.equal((await apply(ctx, recorded(top.tx_ref, top.charge_minor, { bps: 480, country: 'US' }))).ok, true);
      assert.equal((await row(ctx, c.id)).status, 'paid');
      assert.notEqual(await c.stage(), before);
      assert.ok(await payout(ctx, c.id));
    },
  },
  {
    name: 'no answer in time, or cancel: the payment less the provider fee waits in the admin refund queue',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      for (const end of ['timeout', 'cancel']) {
        const c = await booking(ctx);
        const attempt = await c.prepare('local');
        await apply(ctx, recorded(attempt.tx_ref, attempt.charge_minor, { bps: 480, country: 'US' }));
        const held = await row(ctx, c.id);
        if (end === 'timeout') {
          await ctx.admin.query("update public.payments set fee_shortfall_deadline = timezone('utc', now()) - interval '1 minute' where id = $1", [c.id]);
          await svc(ctx.as, 'select public.fee_shortfall_expire()');
          await svc(ctx.as, 'select public.fee_shortfall_expire()');
        } else {
          const other = await makeWorld(ctx);
          await assert.rejects(() => call(ctx.as, other.buyer, 'select public.cancel_fee_shortfall($1)', [c.id]), /not_authorised/);
          await call(ctx.as, c.world.buyer, 'select public.cancel_fee_shortfall($1)', [c.id]);
        }
        const queued = (await ctx.admin.query('select * from public.refund_requests where payment_id = $1', [c.id])).rows;
        assert.deepEqual(queued.map((q) => [q.reason_code, q.amount_minor, q.status]), [['fee_shortfall_cancel', attempt.charge_minor - held.provider_cost_minor, 'pending']]);
        const done = await one(ctx, sup, "select public.admin_decide_refund_request($1, 'approve', 'agreed by ops') as r", [queued[0].id]);
        await svc(ctx.as, "select public.service_complete_refund($1, 'prov-ref')", [done.refund.refund_id]);
        assert.equal((await row(ctx, c.id)).status, 'refunded');
        const rows = (await ctx.admin.query('select sum(debit_minor)::int d, sum(credit_minor)::int c from public.ledger_entries where payment_id = $1', [c.id])).rows[0];
        assert.equal(rows.d, rows.c);
      }
    },
  },
  {
    name: 'a Nigerian card on the international choice queues the excess; a second charge is recorded',
    async run(ctx) {
      const c = await booking(ctx);
      const intl = await c.prepare('international');
      const local = await c.prepare('local');
      assert.equal((await apply(ctx, recorded(intl.tx_ref, intl.charge_minor))).ok, true);
      const p = await row(ctx, c.id);
      assert.deepEqual([p.status, p.processing_method_group, p.processing_fee_minor], ['paid', 'international', intl.charge_minor - c.price]);
      const queued = (await ctx.admin.query('select * from public.refund_requests where payment_id = $1', [c.id])).rows;
      assert.deepEqual(queued.map((q) => [q.reason_code, q.amount_minor]), [['processing_fee_adjustment', p.processing_variance_minor]]);
      const twice = await apply(ctx, recorded(local.tx_ref, local.charge_minor));
      assert.equal(twice.double_charge, true);
      assert.equal(await count(ctx, "select count(*) from public.payment_fee_events where payment_id = $1 and kind = 'double_charge'", [c.id]), 1);
    },
  },
  {
    name: 'a refund keeps the processing fee by default; "always" refunds it; "provider returns" waits for the return',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const set = (v) => call(ctx.as, sup, "select public.admin_update_rate_settings($1::jsonb, null, 'refund test')",
        [JSON.stringify({ proc_fee_refund_policy: { dispute: v } })]);
      const fees = async (id) => (await ctx.admin.query("select covers, amount_minor from public.refunds where payment_id = $1 order by covers", [id])).rows;
      // The per-reason rules apply only while "Refund includes the processing fee" (migration 295, on by default) is off.
      const include = (on) => call(ctx.as, sup, "select public.admin_set_refund_settings($1, 30, 'refund test')", [on]);
      await include(false);
      try {
        for (const policy of ['never', 'always', 'provider_returns']) {
          await set(policy);
          const c = await booking(ctx);
          const attempt = await c.prepare('local');
          await apply(ctx, recorded(attempt.tx_ref, attempt.charge_minor));
          const fee = attempt.charge_minor - c.price;
          const rules = (await one(ctx, c.world.buyer, 'select public.get_refund_rules($1) as r', [c.id])).rules.join(' ');
          assert.match(rules, policy === 'never' ? /processing fee is not refunded\./ : policy === 'always' ? /after a dispute, refunded\./ : /only if the payment provider returns it/);
          await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops') as r", [c.id]);
          const price = { covers: 'price', amount_minor: c.price };
          if (policy === 'always') assert.deepEqual(await fees(c.id), [price, { covers: 'processing_fee', amount_minor: fee }]);
          else assert.deepEqual(await fees(c.id), [price]);
          if (policy === 'provider_returns') {
            await call(ctx.as, sup, "select public.admin_record_provider_fee_returned($1, 'provider email')", [c.id]);
            await call(ctx.as, sup, "select public.admin_record_provider_fee_returned($1, 'provider email')", [c.id]);
            assert.deepEqual(await fees(c.id), [price, { covers: 'processing_fee', amount_minor: fee }]);
          }
        }
      } finally {
        await set('never');
        await include(true);
      }
    },
  },
  {
    name: 'a chargeback and an uncovered fee show in the report, and admins are told once a day',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await booking(ctx);
      const attempt = await c.prepare('local');
      await apply(ctx, recorded(attempt.tx_ref, attempt.charge_minor));
      assert.equal((await margin(ctx, sup)).negative_margin.some((m) => m.payment_id === c.id), false);
      await assert.rejects(() => call(ctx.as, c.world.buyer, "select public.admin_record_chargeback($1, 1, 0, 'CB-1', 'test note')", [c.id]), /permission_denied/);
      await call(ctx.as, sup, "select public.admin_record_chargeback($1, $2, 500000, 'CB-77', 'card holder disputed')", [c.id, attempt.charge_minor]);
      const d = await booking(ctx);
      const held = await d.prepare('local');
      await apply(ctx, recorded(held.tx_ref, held.charge_minor, { bps: 480, country: 'US' }));
      const report = await margin(ctx, sup);
      assert.equal(report.negative_margin.some((m) => m.payment_id === c.id), true);
      assert.equal(report.uncovered.some((m) => m.payment_id === d.id), true);
      assert.equal(report.variance.some((m) => m.payment_id === d.id), true);
      await assert.rejects(() => call(ctx.as, c.world.buyer, 'select public.admin_payment_margin_report()'), /permission_denied/);
      const told = () => count(ctx, "select count(*) from public.admin_notifications where dedupe_key like 'payment_margin:%'", []);
      assert.equal(await told(), 0);
      await svc(ctx.as, 'select public.payment_margin_daily_notice()');
      await svc(ctx.as, 'select public.payment_margin_daily_notice()');
      assert.equal(await told(), 1);
    },
  },
];
