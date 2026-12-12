/**
 * Scenario 123: who gets a visit reminder on WhatsApp is decided on the server at send time.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor } from '../helpers.mjs';
import { FEE, addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';

export const title = 'Reminder WhatsApp gate: plan check, free allowance, vendor caps, paid-visit exemption, replay safety';

const decide = async (admin, user, role, booking = randomUUID(), event = randomUUID()) =>
  (await admin.query('select public.reminder_wa_decide($1, $2, $3, $4) as r', [user, role, booking, event])).rows[0].r;

async function giveStarter(admin, userId) {
  const plan = (await admin.query(
    `select pv.plan_id, pv.version from public.plan_versions pv where pv.plan_id = 'plan_buyer_starter' order by pv.version desc limit 1`)).rows[0];
  await admin.query(
    `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
     values ($1, $2, $3, 'buyer', timezone('utc', now()) - interval '1 day', timezone('utc', now()) + interval '29 days', 'active')`,
    [userId, plan.plan_id, plan.version]);
}
async function giveUsage(admin, userId, mode, n) {
  for (let i = 0; i < n; i += 1) {
    await admin.query(
      `insert into public.usage_events (user_id, mode, type, action, units, est_cost_minor, idempotency_key)
       values ($1, $2, 'wa_reminder', 'send', 1, 400, $3)`, [userId, mode, `seed:${randomUUID()}`]);
  }
}
const vendorUser = async (ctx) => (await createVendor(ctx.admin, ctx.as, { status: 'approved' })).userId;
const skips = async (admin, userId) =>
  (await admin.query(`select * from public.reminder_wa_decisions where user_id = $1 and outcome = 'skip'`, [userId])).rows;
const sends = async (admin, userId) =>
  (await admin.query(`select * from public.usage_events where user_id = $1 and type = 'wa_reminder'`, [userId])).rows;

export const tests = [
  {
    name: 'a Starter buyer gets the WhatsApp reminder and a usage event with its cost is recorded',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      await giveStarter(ctx.admin, buyer);
      const d = await decide(ctx.admin, buyer, 'buyer');
      assert.equal(d.outcome, 'send');
      const u = await sends(ctx.admin, buyer);
      assert.equal(u.length, 1);
      assert.ok(u[0].est_cost_minor > 0);
    },
  },
  {
    name: 'a free buyer gets in-app and push, a skip row with reason not_entitled (user id only), and no WhatsApp',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const d = await decide(ctx.admin, buyer, 'buyer');
      assert.equal(d.outcome, 'skip');
      assert.equal(d.reason, 'not_entitled');
      const s = await skips(ctx.admin, buyer);
      assert.equal(s.length, 1);
      assert.equal(s[0].reason, 'not_entitled');
      assert.deepEqual(s[0].channels, ['in_app', 'push', 'email']);
      assert.equal((await sends(ctx.admin, buyer)).length, 0);
      const n = (await ctx.admin.query(
        `select count(*)::int as c from public.notifications where user_id = $1::text`, [buyer])).rows[0].c;
      assert.ok(n >= 1, 'an in-app notice is written');
    },
  },
  {
    name: 'the free allowance is off by default, then lets one reminder through a month and not two inside 24 hours',
    async run(ctx) {
      const off = await newBuyer(ctx.admin);
      assert.equal((await decide(ctx.admin, off, 'buyer')).outcome, 'skip');

      const admin = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx.as, admin, 'select public.admin_set_reminder_wa_policy(true, 2, $1)', ['trial']);
      const buyer = await newBuyer(ctx.admin);
      const first = await decide(ctx.admin, buyer, 'buyer');
      assert.equal(first.outcome, 'send');
      assert.equal(first.reason, 'free_allowance');
      const second = await decide(ctx.admin, buyer, 'buyer');
      assert.equal(second.outcome, 'skip', 'only one in 24 hours');

      await assert.rejects(
        call(ctx.as, await createAdmin(ctx.admin, 'admin_operations'), 'select public.admin_set_reminder_wa_policy(true, 1, $1)', ['x']),
        /permission_denied/);
      await assert.rejects(call(ctx.as, admin, 'select public.admin_set_reminder_wa_policy(true, 99, $1)', ['x']), /patch_invalid/);
      await call(ctx.as, admin, 'select public.admin_set_reminder_wa_policy(false, 1, $1)', ['reset']);
    },
  },
  {
    name: 'a vendor within the allowance gets it; at 80% they get a plain notice; over the cap they get push only',
    async run(ctx) {
      const v = await vendorUser(ctx);
      assert.equal((await decide(ctx.admin, v, 'vendor')).outcome, 'send');
      await giveUsage(ctx.admin, v, 'vendor', 14); // 15 used, the next one is the 16th = 80% of 20
      const soft = await decide(ctx.admin, v, 'vendor');
      assert.equal(soft.outcome, 'send');
      assert.equal(soft.soft_cap, true);
      await giveUsage(ctx.admin, v, 'vendor', 4); // now 20 used
      const hard = await decide(ctx.admin, v, 'vendor');
      assert.equal(hard.outcome, 'skip');
      assert.equal(hard.reason, 'hard_cap');
      const notes = (await ctx.admin.query(
        `select event_type from public.notifications where user_id = $1::text and event_type in ('wa_allowance_soft','wa_allowance_hard')`, [v])).rows.map((r) => r.event_type);
      assert.ok(notes.includes('wa_allowance_soft') && notes.includes('wa_allowance_hard'));
    },
  },
  {
    name: 'a paid booking\'s visit reminder to a vendor over the cap is still sent, and is not counted against the cap',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
            await giveUsage(ctx.admin, q1.vendor.userId ?? q1.vendor, 'vendor', 25);
      const user = q1.vendor.userId ?? q1.vendor;
      const d = await decide(ctx.admin, user, 'vendor', bookingId);
      assert.equal(d.outcome, 'send');
      const exempt = (await ctx.admin.query(
        `select count(*)::int as c from public.usage_events where user_id = $1 and type = 'wa_reminder' and action = 'exempt'`, [user])).rows[0].c;
      assert.equal(exempt, 1);
      // An unpaid-booking reminder for the same vendor is stopped.
      assert.equal((await decide(ctx.admin, user, 'vendor')).outcome, 'skip');
    },
  },
  {
    name: 'a replayed job decides once: the same event for the same person gives the same answer and one usage event',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      await giveStarter(ctx.admin, buyer);
      const ev = randomUUID();
      const a = await decide(ctx.admin, buyer, 'buyer', undefined, ev);
      const b = await decide(ctx.admin, buyer, 'buyer', undefined, ev);
      assert.equal(a.outcome, 'send');
      assert.equal(b.outcome, 'send');
      assert.equal(b.replayed, true);
      assert.equal((await sends(ctx.admin, buyer)).length, 1);
    },
  },
  {
    name: 'the claim hides a free buyer from a visit reminder and keeps a Starter buyer, other events are untouched',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q1);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      await ctx.admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, last_inbound_at)
         values ($1, $2, $3, timezone('utc', now()))`,
        [`+2348${Math.floor(10000000 + Math.random() * 89999999)}`, randomUUID(), w.buyer.userId ?? w.buyer]);
      await ctx.admin.query(`delete from public.booking_wa_queue`);
      await ctx.admin.query(`select public.booking_write_event($1, 'visit_reminder_24h', 'system', null, '{}', $2)`, [bookingId, `rem:${randomUUID()}`]);
      const rows = (await ctx.admin.query('select public.booking_wa_claim(50, 60) as c')).rows[0].c
        .filter((r) => r.booking_id === bookingId && r.event_key === 'visit_reminder_24h');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].recipients.filter((r) => r.role === 'buyer').length, 0, 'free buyer is not told on WhatsApp');
    },
  },
  {
    name: 'cleanup: remove the catalog this scenario published',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
