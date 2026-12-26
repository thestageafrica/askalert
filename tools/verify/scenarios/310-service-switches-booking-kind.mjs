import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignHighRequestPlan, createAdmin, signedIn } from '../helpers.mjs';
import { addQuote, choose, makeWorld, newBuyer, clearTestCatalog } from '../p13x-fixtures.mjs';

export const title = 'Service switches and booking kind: off refuses, on books a scheduled service, old requests carry on';

const AIRPORT = 'auto-services/airport-transfer';
const call = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));
const flip = (ctx, admin, category, service, on, reason = 'pilot test reason') =>
  call(ctx.as, admin.userId, 'select public.admin_set_service_switch($1, $2, $3, $4) as r', [category, service, on, reason]);
const flags = async (ctx) => (await ctx.as({ role: 'anon' }, (c) => c.query('select public.public_service_switches() as r'))).rows[0].r;

let day = 1;
async function request(ctx, buyer, services) {
  day += 1;
  const payload = {
    structured: {
      typeSlug: 'sedan',
      items: services.map((serviceSlug) => ({ serviceSlug, quantity: 2, attributes: { flight_number: 'AB123' } })),
      startDate: `2030-03-${String(day).padStart(2, '0')}`,
      startTime: '15:30',
      venueText: 'Arrivals, invented terminal',
    },
  };
  const res = await call(ctx.as, buyer, "select public.buyer_create_request('auto-services', 'lagos:lekki', $1::jsonb, null, null) as r", [JSON.stringify(payload)]);
  return res.rows[0].r.request_id;
}
const row = async (ctx, id) => (await ctx.admin.query('select booking_kind, need_payload from public.requests where id = $1', [id])).rows[0];
async function buyerWithPlan(ctx) {
  const id = await newBuyer(ctx.admin);
  await assignHighRequestPlan(ctx.admin, id);
  return id;
}

export async function setup({ admin }) {
  await clearTestCatalog(admin);
  return {};
}

export const tests = [
  {
    name: '1. everything ships off: the flags say off and a forced airport request is refused; another auto service works',
    async run(ctx) {
      const f = await flags(ctx);
      assert.deepEqual([f[AIRPORT], f['travel-tour']], [false, false]);
      const buyer = await buyerWithPlan(ctx);
      await assert.rejects(request(ctx, buyer, ['airport-transfer']), /service_not_available/);
      const other = await request(ctx, buyer, ['car-rental-with-driver']);
      assert.equal((await row(ctx, other)).booking_kind, 'on_site_job');
    },
  },
  {
    name: '2. only a super admin changes a switch, with a reason, audited; unknown rows cannot be switched; clients cannot write',
    async run(ctx) {
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const boss = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(flip(ctx, ops, 'auto-services', 'airport-transfer', true), /permission_denied/);
      await assert.rejects(call(ctx.as, ops.userId, 'select public.admin_get_service_switches()'), /permission_denied/);
      await assert.rejects(flip(ctx, boss, 'auto-services', 'airport-transfer', true, ''), /reason_required/);
      await assert.rejects(flip(ctx, boss, 'auto-services', 'mechanic', false), /switch_not_found/);
      await assert.rejects(call(ctx.as, boss.userId, 'update public.service_switches set enabled = true'), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_set_service_switch('travel-tour', '', true, 'abcdef')")), /permission denied/);
      await flip(ctx, boss, 'auto-services', 'airport-transfer', true);
      const audit = (await ctx.admin.query("select payload from public.audit_log where action = 'service_switch_changed'")).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].payload.reason, 'pilot test reason');
      const list = (await call(ctx.as, boss.userId, 'select public.admin_get_service_switches() as r')).rows[0].r;
      const airport = list.find((s) => s.service_slug === 'airport-transfer');
      assert.ok(airport.enabled && airport.changed_at && airport.changed_by);
    },
  },
  {
    name: '3. on: an app request is a scheduled service with time, pickup place and flight number; it cannot be mixed',
    async run(ctx) {
      const buyer = await buyerWithPlan(ctx);
      const id = await request(ctx, buyer, ['airport-transfer']);
      const r = await row(ctx, id);
      assert.equal(r.booking_kind, 'scheduled_service');
      const s = r.need_payload.structured;
      assert.deepEqual([s.startTime, s.venueText, s.items[0].attributes.flight_number], ['15:30', 'Arrivals, invented terminal', 'AB123']);
      await assert.rejects(request(ctx, buyer, ['airport-transfer', 'car-rental-with-driver']), /booking_kind_mixed/);
    },
  },
  {
    name: '4. switched off again: no new request, but the one already made keeps its items and can be rewritten',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const buyer = await buyerWithPlan(ctx);
      const id = await request(ctx, buyer, ['airport-transfer']);
      await flip(ctx, boss, 'auto-services', 'airport-transfer', false);
      await assert.rejects(request(ctx, buyer, ['airport-transfer']), /service_not_available/);
      await ctx.admin.query('delete from public.request_items where request_id = $1', [id]);
      await ctx.admin.query("insert into public.request_items (request_id, service_slug, quantity) values ($1, 'airport-transfer', 3)", [id]);
      assert.equal((await row(ctx, id)).booking_kind, 'scheduled_service');
    },
  },
  {
    name: '5. a booking takes the kind of its request, and a scheduled service takes no inspection quote',
    async run(ctx) {
      const world = await makeWorld(ctx);
      const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1800000 });
      await ctx.admin.query("update public.requests set booking_kind = 'scheduled_service' where id = $1", [world.created.request_id]);
      const booked = await choose(ctx, world, quote);
      const id = booked.bookingId;
      assert.equal((await ctx.admin.query('select booking_kind from public.bookings where id = $1', [id])).rows[0].booking_kind, 'scheduled_service');
      await assert.rejects(addQuote(ctx, world, { type: 'inspection', amount: 500000 }), /inspection_not_for_this_booking|quotes_closed|request_closed/);
    },
  },
  {
    name: '6. the rollback removes everything and the migration applies again',
    async run({ admin }) {
      const read = (dir, suffix) => readFileSync(new URL(`../../../supabase/${dir}/20261211000250_service_switches_booking_kind${suffix}.sql`, import.meta.url), 'utf8');
      await admin.query(read('rollbacks', '.down'));
      const gone = (await admin.query("select to_regclass('public.service_switches') as t, to_regprocedure('public.public_service_switches()') as f")).rows[0];
      assert.deepEqual([gone.t, gone.f], [null, null]);
      await admin.query(read('migrations', ''));
    },
  },
];
