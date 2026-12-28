import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club dollar payments: off, test mode only, and paid only by the exact cents';

const quote = (ctx, who, id) => club.one(ctx, who, 'select public.club_dollar_quote($1) as r', [id]);
const choose = (ctx, who, id, on = true) => club.one(ctx, who, 'select public.club_choose_dollars($1, $2) as r', [id, on]);
const prepare = (ctx, who, id, group = 'local') => club.one(ctx, who, 'select public.prepare_payment_charge($1, $2) as r', [id, group]);
/** What the provider would answer: no live call is made. */
const answer = async (ctx, tx, amount, currency, settled = null) =>
  (await ctx.admin.query("select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, 'successful', $6, null, null, $7) as r",
    [tx, `flw_${tx}`, `evt_${tx}_${amount}_${currency}`, amount, currency, Math.floor(Math.random() * 1e9), settled])).rows[0].r;
const sandbox = (ctx, on, confirmed = false) => ctx.admin.query("update public.payment_provider_settings set sandbox = $1, flutterwave_hold_confirmed = $2 where id = 'default'", [on, confirmed]);
const start = async (ctx) => {
  const me = await club.buyer(ctx);
  const made = await club.openBatch(ctx, { target: 5 }, [me]);
  return { me, ...made, order: await club.checkout(ctx, me, made.batchId) };
};

export const tests = [
  {
    name: 'refused while off, and in live mode even when on; live mode cannot turn it on without the written confirmation',
    async run(ctx) {
      const { me, order } = await start(ctx);
      await assert.rejects(() => quote(ctx, me, order.order_id), /dollar_off/);
      await assert.rejects(() => choose(ctx, me, order.order_id), /dollar_off/);
      assert.equal('currency' in (await prepare(ctx, me, order.payment_id)), false);
      await sandbox(ctx, false);
      await assert.rejects(() => club.flip(ctx, 'club_dollar_payments', true), /flutterwave_confirmation_required/);
      await sandbox(ctx, false, true);
      await club.flip(ctx, 'club_dollar_payments', true);
      await assert.rejects(() => quote(ctx, me, order.order_id), /dollar_off/);
      await sandbox(ctx, true);
      assert.ok((await quote(ctx, me, order.order_id)).usd_cents > 0);
    },
  },
  {
    name: 'the member sees the rate, its date and both totals; the cents are whole and never short of the naira',
    async run(ctx) {
      const { me, order, batchId } = await start(ctx);
      const q = await quote(ctx, me, order.order_id);
      const b = await club.row(ctx, 'club_batches', batchId);
      assert.deepEqual([q.rate_minor, new Date(q.rate_date).getTime()], [b.rate_kobo_per_usd, new Date(b.rate_at).getTime()]);
      assert.ok(Number.isInteger(q.usd_cents) && q.usd_cents * q.rate_minor >= q.naira_minor * 100 && (q.usd_cents - 1) * q.rate_minor < q.naira_minor * 100);
      await assert.rejects(async () => quote(ctx, await club.buyer(ctx), order.order_id), /order_not_found/);
      await ctx.admin.query("update public.club_batches set rate_at = now() - interval '8 days' where id = $1", [batchId]);
      await assert.rejects(() => quote(ctx, me, order.order_id), /rate_too_old/);
    },
  },
  {
    name: 'the charge goes out in dollars, and the books stay in naira kobo',
    async run(ctx) {
      const { me, order } = await start(ctx);
      const q = await quote(ctx, me, order.order_id);
      await choose(ctx, me, order.order_id);
      const go = await prepare(ctx, me, order.payment_id);
      assert.deepEqual([go.currency, go.charge_usd_cents, go.charge_minor, go.payment_options], ['USD', q.usd_cents, q.naira_minor, ['card']]);
      const shown = await club.one(ctx, me, 'select public.get_payment_invoice($1) as r', [order.payment_id]);
      assert.deepEqual([shown.dollar.usd_cents, shown.dollar.naira_minor], [q.usd_cents, q.naira_minor]);
      await answer(ctx, go.tx_ref, q.usd_cents - 1, 'USD');
      await answer(ctx, go.tx_ref, q.naira_minor, 'NGN');
      await answer(ctx, go.tx_ref, q.usd_cents, 'NGN');
      assert.notEqual((await club.row(ctx, 'payments', order.payment_id)).status, 'paid');
      const done = await answer(ctx, go.tx_ref, q.usd_cents, 'USD', q.usd_cents);
      assert.equal(done.ok, true, JSON.stringify(done));
      const p = await club.row(ctx, 'payments', order.payment_id);
      assert.deepEqual([p.status, p.currency, p.amount_minor], ['paid', 'NGN', order.total_minor]);
      const led = (await ctx.admin.query('select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c, bool_and(currency = $2) as naira from public.ledger_entries where payment_id = $1', [order.payment_id, 'NGN'])).rows[0];
      assert.deepEqual([led.d, led.naira], [led.c, true]);
      const fin = await club.staff(ctx, 'admin_finance');
      await assert.rejects(() => club.one(ctx, fin, 'select public.admin_claim_refund_send($1) as r', [order.payment_id]), /dollar_refund_by_hand/);
    },
  },
  {
    name: 'changing back to naira gives an ordinary naira charge',
    async run(ctx) {
      const { me, order } = await start(ctx);
      await choose(ctx, me, order.order_id);
      const first = await prepare(ctx, me, order.payment_id);
      await choose(ctx, me, order.order_id, false);
      const second = await prepare(ctx, me, order.payment_id);
      assert.deepEqual(['currency' in second, second.tx_ref === first.tx_ref], [false, false]);
      assert.equal((await answer(ctx, second.tx_ref, second.charge_minor, 'NGN')).ok, true);
      assert.equal((await club.row(ctx, 'payments', order.payment_id)).status, 'paid');
      const source = readFileSync(new URL('../../../supabase/functions/initiate-payment/index.ts', import.meta.url), 'utf8');
      assert.match(source, /currency: usdCents \? 'USD' : pay\.currency/);
      await club.flip(ctx, 'club_dollar_payments', false);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
