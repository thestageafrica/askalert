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
