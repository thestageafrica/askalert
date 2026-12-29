/** Shared setup for the Phase 17 scenarios. */
import { JOB, booking, call, fixedBookingInService, makeWorld } from './p13x-fixtures.mjs';
import { createAdmin } from './helpers.mjs';

export const rpc = async (ctx, who, sql, params = []) => (await call(ctx.as, who, sql, params)).rows[0]?.r;
export const row = async (ctx, sql, params = []) => (await ctx.admin.query(sql, params)).rows[0];
/** A call by someone who entered an authenticator code a minute ago. */
export const fresh = (ctx, who, sql, params) =>
  ctx.as({ role: 'authenticated', sub: who.userId, amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - 60 }] }, async (c) => (await c.query(sql, params)).rows[0].r);
/** Change a setting for one test, then put it back. */
export async function withSetting(ctx, key, value, fn) {
  const before = (await row(ctx, 'select value_minor from public.price_settings where key = $1', [key])).value_minor;
  await ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
  try {
    return await fn();
  } finally {
    await ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, before]);
  }
}

/** A paid job. `live` marks the payment as a real provider's, so its refund waits in the queue as it does in production. */
export async function paidJob(ctx, { live = false, done = false } = {}) {
  const w = await makeWorld(ctx);
  const x = await fixedBookingInService(ctx, w, JOB);
  if (live) await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [x.payment.payment_id]);
  const requestId = w.created.request_id;
  if (done) {
    const b = await booking(ctx.admin, x.bookingId);
    await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
    const b2 = await booking(ctx.admin, x.bookingId);
    await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b2.state_version]);
  }
  return { ...x, w, buyer: w.buyer, ops: w.ops, requestId };
}

export async function dispute(ctx, x, side = 'buyer', text = 'The work was not finished properly') {
  const r = await rpc(ctx, side === 'buyer' ? x.buyer : x.vendor, "select public.submit_support_case($1, 'dispute', $2, null, 'Problem with the job', $3) as r", [side, x.requestId, text]);
  return r.id;
}

export const resolve = (ctx, who, claimId, outcome, { amount = null, redo = null, reason = 'We read what both sides sent us' } = {}) =>
  rpc(ctx, who, 'select public.admin_resolve_dispute($1, $2, $3, $4, $5) as r', [claimId, outcome, reason, amount, redo]);

/** Everything a decision is supposed to set. */
export async function state(ctx, x) {
  return row(ctx, `
    select b.current_stage as stage, b.status::text as booking, r.lifecycle::text as request, r.status::text as request_status, p.status::text as payment,
           o.status as payout, o.frozen, o.amount_minor as payout_minor, o.eligible_at is not null and o.eligible_at <= timezone('utc', now()) as payable,
           (select coalesce(sum(f.amount_minor), 0)::int from public.refunds f where f.payment_id = p.id and f.covers = 'price' and f.status <> 'failed') as refunds_minor
      from public.bookings b join public.requests r on r.id = $2 join public.payments p on p.id = $3 left join public.payouts o on o.payment_id = p.id
     where b.id = $1`, [x.bookingId, x.requestId, x.payment.payment_id]);
}
export const staff = (ctx, role) => createAdmin(ctx.admin, role);
