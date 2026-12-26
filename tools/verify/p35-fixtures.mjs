/** Shared steps for the payout release scenarios (346, 347). */
import assert from 'node:assert/strict';
import { svc } from './p24x-fixtures.mjs';
import { JOB, addQuote, booking, call, choose, makeWorld, pay } from './p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../supabase/functions/_shared/flw-verify.ts';

export const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
export const dbRow = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
export const payoutRow = (ctx, id) => dbRow(ctx, 'select * from public.payouts where id = $1', [id]);
export const setSwitch = (ctx, on) =>
  ctx.admin.query("update public.payment_provider_settings set staged_strategies_enabled = $1, sandbox = true where id = 'default'", [on])
    .then(() => ctx.admin.query("update public.booking_policy_settings set default_payout_method = $1 where id = 'default'", [on ? 'automatic' : 'manual']));

export const addBank = (ctx, vendor, nameMatch = 'match') =>
  ctx.admin.query(
    `insert into public.vendor_bank_accounts (vendor_profile_id, bank_code, bank_name, account_name, account_last4,
       subaccount_ref, name_match, confirmed_at, transfer_beneficiary_ref)
     values ($1, '058', 'Test Bank', 'Test Vendor', '0000', 'RS_stub', $2, now(), '12345')
     on conflict (vendor_profile_id) do update set name_match = excluded.name_match, payouts_paused_until = null`,
    [vendor.profileId, nameMatch],
  );

let txId = 6_000_000;
/** Paid through the fee checkout, so the payment waits to be marked settled. */
async function payWithFee(ctx, buyer, paymentId) {
  const a = await one(ctx, buyer, "select public.prepare_payment_charge($1, 'local') as r", [paymentId]);
  txId += 1;
  const cost = Math.round(a.charge_minor * 0.014);
  const answer = { id: txId, status: 'successful', currency: 'NGN', tx_ref: a.tx_ref, flw_ref: `FLW-${txId}`,
    amount: a.charge_minor / 100, app_fee: cost / 100, merchant_fee: 0, payment_type: 'card', card: { country: 'NG' } };
  const args = applyArgs(readFlwVerify(answer), a.tx_ref, `flutterwave:charge.completed:${answer.id}`);
  const keys = Object.keys(args);
  const r = (await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
    keys.map((k) => args[k]))).rows[0].r;
  assert.equal(r.ok, true, JSON.stringify(r));
}

/** A fixed-price job: paid, and (unless `finish` is false) done and confirmed, so its payout is ready. */
export async function job(ctx, { fee = false, finish = true, bank = true } = {}) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount: JOB });
  const { bookingId } = await choose(ctx, world, quote);
  let paymentId;
  if (fee) {
    paymentId = (await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId])).payment_id;
    await payWithFee(ctx, world.buyer, paymentId);
  } else {
    paymentId = (await pay(ctx, world.buyer, bookingId, 'service_payment')).payment_id;
  }
  if (bank) await addBank(ctx, quote.vendor);
  if (finish) {
    let b = await booking(ctx.admin, bookingId);
    await call(ctx.as, quote.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [bookingId, b.state_version]);
    b = await booking(ctx.admin, bookingId);
    await call(ctx.as, world.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [bookingId, b.state_version]);
  }
  const po = await dbRow(ctx, 'select id, reference, method from public.payouts where booking_id = $1', [bookingId]);
  return { world, vendor: quote.vendor, bookingId, paymentId, payoutId: po.id, reference: po.reference, method: po.method };
}

export const release = (ctx, x) => one(ctx, x.world.ops, 'select public.admin_release_payout($1, $2) as r', [x.payoutId, 'test']);
export const cleanup = {
  name: 'cleanup: the catalog published for these tests is removed',
  async run({ admin }) {
    await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
    await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
    await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
  },
};
