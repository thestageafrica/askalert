/**
 * Scenario 176: the old-route payment with the real shape of a split charge.completed (renumbered from 174, which the test-push scenario holds).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { addQuote, booking, call, makeWorld } from '../p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';

export const title = 'Old-route payment, split charge.completed with fee and settlement fields';

const asService = (ctx, userId, sql, params = []) => ctx.as({ role: 'service_role', sub: userId }, (c) => c.query(sql, params));

for (const amount of [32000000, 235000]) {
  // exported below
}

export const tests = [[32000000, true], [235000, true], [32000000, false], [235000, false]].map(([amount, subaccount]) => ({
  name: `old-route payment of ${amount} kobo confirms from a split-shaped webhook with fee and settlement fields (vendor subaccount ${subaccount ? 'set' : 'not set'})`,
  async run(ctx) {
    const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
    const quote = await addQuote(ctx, world, { type: 'fixed', amount });
    if (!subaccount) { await ctx.admin.query("set session_replication_role = replica"); await ctx.admin.query('update public.vendor_profiles set flutterwave_subaccount_id = null'); await ctx.admin.query("set session_replication_role = origin"); }
    const acc = (await call(ctx.as, world.buyer, 'select public.buyer_accept_quote($1) as r', [quote.quoteId])).rows[0].r;
    const r = (await asService(ctx, world.buyer, 'select public.buyer_initiate_booking_payment_legacy($1, $2) as r', [acc.booking_id, `k-${randomUUID()}`])).rows[0].r;
    const pay = (await ctx.admin.query('select * from public.payments where id = $1', [r.payment_id])).rows[0];
    assert.equal(pay.mode, 'DIRECT_SPLIT');
    assert.equal(pay.pay_number, null);
    assert.equal(pay.provider_ref, null);
    const naira = pay.amount_minor / 100;
    const verify = {
      id: 987654321, tx_ref: pay.tx_ref, flw_ref: 'FLW-MOCK-abc', amount: naira, currency: 'NGN', charged_amount: naira,
      app_fee: naira * 0.014, merchant_fee: 0, amount_settled: naira * 0.986, status: 'successful', payment_type: 'card',
    };
    const reading = readFlwVerify(verify);
    const out = (await ctx.admin.query(
      'select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r',
      Object.values(applyArgs(reading, pay.tx_ref, `${pay.tx_ref}:987654321`)),
    )).rows[0].r;
    assert.equal(out.ok, true, JSON.stringify(out));
    const after = (await ctx.admin.query('select status, provider_ref, flw_tx_id from public.payments where id = $1', [pay.id])).rows[0];
    assert.equal(after.status, 'paid');
    assert.equal((await booking(ctx.admin, acc.booking_id)).current_stage, 'service');
  },
}));
