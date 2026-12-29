/** Shared setup for the Phase 17 scenarios. */
import { JOB, addQuote, booking, call, fixedBookingInService, makeWorld } from './p13x-fixtures.mjs';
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
export const scannerOn = (ctx) =>
  ctx.admin.query("insert into public.app_runtime_config (key, value) values ('vendor_scanner_url', 'https://scanner.test') on conflict (key) do update set value = excluded.value");
/** One work photo, uploaded the way the app does it. `status` is the photo job's answer; null leaves it waiting. */
export async function workPhoto(ctx, vendor, { status = 'clean', qr = false, type = 'image/jpeg', size = 20000 } = {}) {
  const slot = await rpc(ctx, vendor, 'select public.portfolio_start($1) as r', [type]);
  await ctx.as({ role: 'authenticated', sub: vendor.userId }, (c) => c.query("insert into storage.objects (bucket_id, name, metadata) values ('vendor-portfolio', $1, $2)", [slot.path, JSON.stringify({ mimetype: type, size })]));
  const sent = await rpc(ctx, vendor, 'select public.portfolio_submit($1) as r', [slot.image_id]);
  if (status && sent.ok) {
    await ctx.admin.query('select public.record_photo_thumb($1, $2)', [slot.image_id, slot.path.replace(/\.[a-z]+$/, '_small.jpg')]);
    await ctx.admin.query('select public.record_portfolio_check($1, $2, $3, null)', [slot.image_id, status, qr]);
  }
  return { id: slot.image_id, path: slot.path, sent };
}
export const opensFile = async (ctx, who, bucket, path) =>
  (await ctx.as({ role: 'authenticated', sub: who.userId ?? who }, (c) => c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, path]))).rowCount === 1;

/** Paying the vendor in parts, on for one test: this world's category, a price of ₦45,000 allowed, and a named plan. */
export async function partsOn(ctx, w, plan = 'Start and finish') {
  await ctx.admin.query("update public.feature_switches set enabled = true where key = 'staged_payout'");
  await ctx.admin.query("update public.price_settings set value_minor = 4000000 where key = 'staged_min_booking'");
  await ctx.admin.query('update public.staged_payout_plans set is_default = false');
  await ctx.admin.query('update public.staged_payout_plans set is_default = true where name = $1', [plan]);
  await ctx.admin.query('insert into public.staged_payout_categories (category_slug) values ($1) on conflict do nothing', [w.cat]);
}
export async function partsOff(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = false where key = 'staged_payout'");
  await ctx.admin.query("update public.price_settings set value_minor = 5000000 where key = 'staged_min_booking'");
}
export const partRows = async (ctx, bookingId) =>
  (await ctx.admin.query(`select o.*, public.payout_part_state(o) as state from public.payouts o where booking_id = $1 order by stage_no`, [bookingId])).rows;
export const checkout = async (ctx, w, quoteId) => {
  const seen = await rpc(ctx, w.buyer, 'select public.buyer_payment_check($1) as r', [quoteId]);
  const r = await rpc(ctx, w.buyer, 'select public.buyer_checkout_quote($1, null, $2) as r', [quoteId, seen.plan?.key ?? null]);
  return { seen, bookingId: r.booking_id, paymentId: r.payment.payment_id, r };
};
export const confirmPayment = async (ctx, paymentId, event = `evt-${paymentId}`) =>
  (await row(ctx, 'select public.service_confirm_payment_verified($1, $2, $3) as r', [paymentId, `ref-${paymentId.slice(0, 8)}`, event])).r;
/** A booking paid in parts, work not started. */
export async function partsJob(ctx, { plan, type = 'fixed', live = false } = {}) {
  const w = await makeWorld(ctx);
  await partsOn(ctx, w, plan);
  const quote = await addQuote(ctx, w, { type, amount: JOB });
  const c = await checkout(ctx, w, quote.quoteId);
  if (live) await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [c.paymentId]);
  await confirmPayment(ctx, c.paymentId);
  return { w, quote, vendor: quote.vendor, buyer: w.buyer, ops: w.ops, requestId: w.created.request_id, bookingId: c.bookingId, payment: { payment_id: c.paymentId }, seen: c.seen };
}
export const startWork = (ctx, x) => rpc(ctx, x.vendor, 'select public.vendor_start_booking($1) as r', [x.bookingId]);
export async function finishWork(ctx, x) {
  const b = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
  const b2 = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, x.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b2.state_version]);
}
export const releasePart = (ctx, who, id) => rpc(ctx, who, "select public.admin_release_payout($1, 'Checked by finance') as r", [id]);
