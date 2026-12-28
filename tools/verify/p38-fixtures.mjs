/** Ivy Club fixtures for scenarios 385 to 393. */
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor } from './helpers.mjs';
import { call, newBuyer } from './p13x-fixtures.mjs';
import { one } from './p35-fixtures.mjs';

export const COST = { product_usd_cents: 600, shipping_usd_cents: 150, duty_usd_cents: 100, handling_usd_cents: 50, local_minor: 50000, fee_minor: 100000 };

export const buyer = async (ctx) => ({ userId: await newBuyer(ctx.admin) });
export const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
export const vendor = async (ctx) => ({ userId: (await createVendor(ctx.admin, ctx.as, { status: 'approved' })).userId });
export const flip = async (ctx, key, on) =>
  one(ctx, await staff(ctx, 'admin_super'), 'select public.admin_set_feature_switch($1, $2, $3) as r', [key, on, 'scenario']);

export const migration = (name, down) =>
  readFileSync(new URL(`../../supabase/${down ? 'rollbacks' : 'migrations'}/${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');

/** A published product with a batch in INTEREST. */
export async function makeBatch(ctx, { target = 30, maxUnits = 1, priorityHours = 0 } = {}) {
  const sup = await staff(ctx, 'admin_super');
  const productId = await one(ctx, sup, 'select public.admin_save_club_product(null, $1) as r',
    [{ name: 'Scenario lamp', category: 'Home', max_units: maxUnits, published: true }]);
  const data = { product_id: productId, target_units: target, gate_multiple: 1, priority_hours: priorityHours, cost: COST,
    rate_kobo_per_usd: 150000, rate_source: 'scenario', supplier_confirmed: true };
  const batchId = await one(ctx, sup, 'select public.admin_save_club_batch(null, $1) as r', [data]);
  await one(ctx, sup, "select public.admin_move_club_batch($1, 'INTEREST') as r", [batchId]);
  return { sup, productId, batchId, data };
}

export const interest = (ctx, who, batchId, units = 1) =>
  one(ctx, who, 'select public.club_set_interest($1, $2) as r', [batchId, units]);
export const checkout = (ctx, who, batchId, units = 1) =>
  one(ctx, who, "select public.club_checkout($1, $2, 'preorder-v1') as r", [batchId, units]);
export const pay = (ctx, paymentId) => ctx.admin.query('select public.service_confirm_payment_verified($1)', [paymentId]);
export const row = async (ctx, table, id) => (await ctx.admin.query(`select * from public.${table} where id = $1`, [id])).rows[0];

/** A batch with the window open, the switches on and the provider in sandbox. */
export async function openBatch(ctx, options = {}, people = []) {
  await flip(ctx, 'club_enabled', true);
  await flip(ctx, 'club_payments', true);
  await ctx.admin.query("update public.payment_provider_settings set sandbox = true where id = 'default'");
  const made = await makeBatch(ctx, options);
  const interested = people.length ? people : [await buyer(ctx)];
  // Enough interest to open the gate.
  const need = options.target ?? 30;
  let have = 0;
  for (const who of interested) {
    await interest(ctx, who, made.batchId);
    have += 1;
  }
  for (; have < need; have += 1) await interest(ctx, await buyer(ctx), made.batchId);
  await one(ctx, made.sup, 'select public.admin_open_club_window($1) as r', [made.batchId]);
  return made;
}

export { call, one };

/** Upload one picture as `who` and let the photo job answer. `answer` null leaves it waiting. */
export async function picture(ctx, who, kind, ownerId, { status = 'clean', qr = false, type = 'image/jpeg', size = 20000 } = {}) {
  const slot = await one(ctx, who, 'select public.club_image_start($1, $2, $3) as r', [kind, ownerId, type]);
  await ctx.as({ role: 'authenticated', sub: who.userId }, (x) => x.query("insert into storage.objects (bucket_id, name, metadata) values ('club-media', $1, $2)", [slot.path, JSON.stringify({ mimetype: type, size })]));
  await one(ctx, who, 'select public.club_image_submit($1) as r', [slot.image_id]);
  if (status) {
    await ctx.admin.query('select public.record_photo_thumb($1, $2)', [slot.image_id, slot.path.replace(/\.[a-z]+$/, '_small.jpg')]);
    await ctx.admin.query('select public.record_club_image_check($1, $2, $3, null)', [slot.image_id, status, qr]);
  }
  return { id: slot.image_id, path: slot.path };
}
export const scannerOn = (ctx) =>
  ctx.admin.query("insert into public.app_runtime_config (key, value) values ('vendor_scanner_url', 'https://scanner.test') on conflict (key) do update set value = excluded.value");
/** Can this person open the file through the storage rules? */
export const opens = async (ctx, who, path) =>
  (await ctx.as({ role: 'authenticated', sub: who.userId }, (x) => x.query("select 1 from storage.objects where bucket_id = 'club-media' and name = $1", [path]))).rowCount === 1;
export const STAFF_ROLES = ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance'];
export const refusedFor = async (ctx, who, sql, params = []) => {
  try {
    await one(ctx, who, sql, params);
    return null;
  } catch (error) {
    return error.message;
  }
};

const STEPS = ['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup'];
export const step = (ctx, who, batchId, milestone) => one(ctx, who, 'select public.admin_add_club_milestone($1, $2) as r', [batchId, milestone]);
/** One paid order in a full shipment, taken as far as `upTo` (or collected). */
export async function delivered(ctx, { collect = true, upTo = 'ready_for_pickup' } = {}) {
  const me = await buyer(ctx);
  const made = await openBatch(ctx, { target: 1 }, [me]);
  const order = await checkout(ctx, me, made.batchId);
  await pay(ctx, order.payment_id);
  for (const s of STEPS.slice(0, STEPS.indexOf(upTo) + 1)) await step(ctx, made.sup, made.batchId, s);
  if (collect) {
    const { pickup } = await one(ctx, me, 'select public.club_tracking($1) as r', [order.order_id]);
    await one(ctx, made.sup, 'select public.admin_club_collect($1, $2) as r', [order.order_id, pickup.code]);
  }
  return { ...made, me, order };
}
export const notices = async (ctx, who, title) =>
  (await ctx.admin.query('select body, deep_link from public.notifications where user_id = $1 and ($2::text is null or title = $2) order by created_at', [who.userId, title ?? null]).catch(async () =>
    ctx.admin.query('select * from public.notifications where user_id = $1 and ($2::text is null or title = $2) order by created_at', [who.userId, title ?? null]))).rows;
/** Put the club switches back as they were found. */
export async function clubOff(ctx) {
  for (const key of ['club_savings_claims', 'club_payments', 'club_enabled']) await flip(ctx, key, false);
}
