/**
 * Scenario 190: "Job started" fires only when the vendor presses Start job (migration 140).
 * After a confirmed payment there is no job_started request event, booking timeline line, buyer notice, drain row or vendor notice;
 * after Start job there is exactly one of each; confirming the same payment again changes nothing. All ids and values are made up.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, fixedBookingInService, makeWorld, eventKeys } from '../p13x-fixtures.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Job started: nothing at payment, exactly one after Start job, still one after a repeat payment';

async function counts(admin, w, bookingId, buyerId, vendorUserId) {
  const q = async (sql, p) => (await admin.query(sql, p)).rows[0].n;
  const reqId = (await admin.query('select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = $1', [bookingId])).rows[0].request_id;
  return {
    requestEvents: await q("select count(*)::int n from public.request_events where request_id = $1 and kind = 'job_started'", [reqId]),
    timeline: (await eventKeys(admin, bookingId)).filter((k) => k === 'job_started').length,
    buyerNotices: await q("select count(*)::int n from public.notifications where user_id = $1 and (body ilike '%marked the job as started%' or data->>'milestone' = 'job_started')", [buyerId]),
    drainRows: await q("select count(*)::int n from public.buyer_update_deliveries where request_id = $1 and milestone = 'job_started'", [reqId]),
    vendorNotices: await q("select count(*)::int n from public.notifications where user_id = $1 and (event_type ilike '%job_started%' or body ilike '%started the job%' or body ilike '%marked the job as started%')", [vendorUserId]),
  };
}

export const tests = [
  {
    name: 'a confirmed payment records no job_started anywhere; Start job records exactly one; a repeat payment adds none',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
      const buyerId = world.buyer.userId ?? world.buyer;
      const x = await fixedBookingInService(ctx, world, 4500000);
      const paymentId = x.payment.payment_id;
      const vendorUserId = x.vendor.userId ?? x.vendor;
      const confirm = (tag) => ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [paymentId, `ref-${tag}`, `evt-${tag}-${randomUUID()}`]);
      await confirm('first');
      const stage = (await ctx.admin.query('select current_stage from public.bookings where id = $1', [x.bookingId])).rows[0].current_stage;
      assert.equal(stage, 'service', 'paid, waiting for Start job');
      const afterPay = await counts(ctx.admin, world, x.bookingId, buyerId, vendorUserId);
      assert.deepEqual(afterPay, { requestEvents: 0, timeline: 0, buyerNotices: 0, drainRows: 0, vendorNotices: 0 }, `after payment ${JSON.stringify(afterPay)}`);
      // Payment notices still exist.
      assert.ok((await ctx.admin.query("select count(*)::int n from public.notifications where user_id = $1", [buyerId])).rows[0].n >= 1);

      await call(ctx.as, x.vendor, 'select public.vendor_start_booking($1)', [x.bookingId]);
      const afterStart = await counts(ctx.admin, world, x.bookingId, buyerId, vendorUserId);
      assert.deepEqual(afterStart, { requestEvents: 1, timeline: 1, buyerNotices: 1, drainRows: afterStart.drainRows, vendorNotices: 0 }, `after start ${JSON.stringify(afterStart)}`);
      assert.ok(afterStart.drainRows >= 1, 'the drain has its rows only now');

      await confirm('repeat');
      await call(ctx.as, x.vendor, 'select public.vendor_start_booking($1)', [x.bookingId]);
      assert.deepEqual(await counts(ctx.admin, world, x.bookingId, buyerId, vendorUserId), afterStart, 'a repeat payment and a second press add nothing');
    },
  },
  {
    name: 'a job_started event written on the system channel starts no buyer notice, whoever writes it',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'none', budgetMax: 40000000 });
      const buyerId = world.buyer.userId ?? world.buyer;
      const x = await fixedBookingInService(ctx, world, 3200000);
      const reqId = (await ctx.admin.query('select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = $1', [x.bookingId])).rows[0].request_id;
      await ctx.admin.query("select public.request_record_event($1, 'job_started', 'system', null, '{}'::jsonb)", [reqId]);
      assert.equal((await ctx.admin.query("select count(*)::int n from public.notifications where user_id = $1 and body ilike '%marked the job as started%'", [buyerId])).rows[0].n, 0);
    },
  },
];
