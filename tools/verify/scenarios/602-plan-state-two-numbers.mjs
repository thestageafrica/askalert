import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Plan and usage opens for everybody: two WhatsApp numbers, no plan row, old and waiting plan rows, and a Plug discount';

const signedIn = (sub) => ({ role: 'authenticated', sub, aal: 'aal2' });
const state = async (ctx, who, user, mode = 'buyer') => (await ctx.as(who, (c) => c.query('select public.get_plan_state_for_user($1, $2) as r', [user, mode]))).rows[0].r;
const person = (ctx) => newBuyer(ctx.admin);
const number = (ctx, user, used) => ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, free_requests_used) values ($1, $2, $3, $4)',
  [`+23470${String(Math.floor(10000000 + Math.random() * 89999999))}`, randomUUID(), user, used]);
const plan = (ctx, user, id, status, from, days, mode = 'buyer') => ctx.admin.query(
  `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
   select $1, $2, max(version), $3, timezone('utc', now()) + make_interval(days => $5), timezone('utc', now()) + make_interval(days => $5 + $6), $4 from public.plan_versions where plan_id = $2`,
  [user, id, mode, status, from, days]);
let staff;
export const setup = async (ctx) => { staff = signedIn((await createAdmin(ctx.admin, 'admin_support')).userId); return {}; };

export const tests = [
  {
    name: 'two and three WhatsApp numbers: both modes open, and the free asks of all numbers are added up',
    async run(ctx) {
      const user = await person(ctx);
      await number(ctx, user, 1);
      assert.equal((await state(ctx, staff, user)).usage.whatsappFreeAsks, 1);
      await number(ctx, user, 2);
      for (const mode of ['buyer', 'vendor']) assert.equal((await state(ctx, staff, user, mode)).usage.whatsappFreeAsks, 3);
      await number(ctx, user, 0);
      assert.equal((await state(ctx, staff, user)).usage.whatsappFreeAsks, 3);
      // The WhatsApp worker asks the same question before it takes a request.
      await plan(ctx, user, 'plan_buyer_starter', 'expired', -60, 30);
      assert.equal((await state(ctx, { role: 'service_role' }, user)).planId, 'plan_buyer_free');
    },
  },
  {
    name: 'several plan rows: the active one is shown; waiting, upgraded and ended ones do not break it, and two active ones cannot exist',
    async run(ctx) {
      const user = await person(ctx);
      await number(ctx, user, 0);
      await number(ctx, user, 0);
      await plan(ctx, user, 'plan_buyer_free', 'expired', -90, 30);
      await plan(ctx, user, 'plan_buyer_starter', 'upgraded', -40, 30);
      await plan(ctx, user, 'plan_buyer_starter', 'active', -5, 30);
      await plan(ctx, user, 'plan_buyer_starter', 'scheduled', 25, 30);
      await plan(ctx, user, 'plan_vendor_pro', 'active', -5, 30, 'vendor');
      assert.equal((await state(ctx, staff, user)).planId, 'plan_buyer_starter');
      assert.equal((await state(ctx, staff, user, 'vendor')).planId, 'plan_vendor_pro');
      await assert.rejects(plan(ctx, user, 'plan_buyer_starter', 'active', -1, 30), /subscriptions_one_active_per_mode_idx/);
    },
  },
  {
    name: 'no plan row: the free plan, with no number and with two',
    async run(ctx) {
      const user = await person(ctx);
      const got = await state(ctx, staff, user);
      assert.deepEqual([got.planId, got.status, got.usage.whatsappFreeAsks], ['plan_buyer_free', 'active', 0]);
      const other = await person(ctx);
      await number(ctx, other, 1);
      await number(ctx, other, 1);
      assert.equal((await state(ctx, staff, other, 'vendor')).planId, 'plan_vendor_free');
    },
  },
  {
    name: 'a person with a Plug discount and two numbers',
    async run(ctx) {
      const user = await person(ctx);
      await number(ctx, user, 0);
      await number(ctx, user, 4);
      await plan(ctx, user, 'plan_buyer_starter', 'active', -5, 30);
      await ctx.admin.query(`insert into public.plug_rewards (user_id, mode, step, kind, amount_minor, value_minor, status, vested_at, expires_at)
        values ($1, 'buyer', 2, 'STARTER_DISCOUNT', 150000, 150000, 'VESTED', timezone('utc', now()), timezone('utc', now()) + interval '30 days')`, [user]);
      assert.equal((await ctx.admin.query("select public.plug_plan_discount($1, 'buyer') as r", [user])).rows[0].r, 150000);
      const got = await state(ctx, staff, user);
      assert.deepEqual([got.planId, got.usage.whatsappFreeAsks], ['plan_buyer_starter', 4]);
    },
  },
  {
    name: 'still only for staff and the server',
    async run(ctx) {
      const user = await person(ctx);
      await assert.rejects(state(ctx, signedIn(user), user), /forbidden/);
      await assert.rejects(state(ctx, { role: 'anon' }, user), /permission denied/);
    },
  },
];
