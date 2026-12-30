/**
 * Scenario 133: a visit cannot be marked done without the buyer's code, the code can be sent by
 * WhatsApp, the reminder wording covers a same-day visit, and only admin reads the photo log.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { booking, call, inspectionBookingWithFeePaid, makeWorld, plan } from '../p13x-fixtures.mjs';

export const title = 'Visit done needs the code; the photo log';

const soon = () => new Date(Date.now() + 3600000).toISOString();

async function visitSoon(ctx) {
  const w = await makeWorld(ctx, { policy: 'required' });
  const x = await inspectionBookingWithFeePaid(ctx, w);
  await call(ctx.as, x.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [
    x.bookingId, new Date(Date.now() + 72 * 3600000).toISOString(), '',
  ]);
  await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [x.bookingId, soon()]);
  const code = (
    await ctx.admin.query(
      'select ib.check_in_code from public.bookings b join public.inspection_bookings ib on ib.id = b.inspection_booking_id where b.id = $1',
      [x.bookingId],
    )
  ).rows[0].check_in_code;
  return { ...x, w, buyer: w.buyer, code };
}

const wa = async (ctx, x, action, input = {}, hash = randomUUID()) =>
  (
    await ctx.admin.query('select public.booking_wa_apply($1, $2, $3, $4, $5, $6::jsonb) as r', [
      x.vendor.userId, x.bookingId, action, (await booking(ctx.admin, x.bookingId)).state_version, hash, JSON.stringify(input),
    ])
  ).rows[0].r;

const markDone = async (ctx, x) =>
  call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1, $2)', [
    x.bookingId, (await booking(ctx.admin, x.bookingId)).state_version,
  ]);

const keys = (p) => [p.next_action.key, ...(p.next_action.secondary ?? []).map((s) => s.key)];

/** Later scenarios expect no published test catalog. */
const dropCatalog = (ctx) => ctx.admin.query("delete from public.catalog_versions where change_note = 'p13x'");

export const tests = [
  {
    name: 'no code, no visit done: not before check-in, and not after a check-in without the code',
    async run(ctx) {
      const x = await visitSoon(ctx);
      assert.ok(!keys(await plan(ctx.as, x.vendor, x.bookingId)).includes('mark_visit_done'));
      await assert.rejects(() => markDone(ctx, x), /arrival_required/);

      await call(ctx.as, x.vendor, 'select public.booking_vendor_arrive($1, null)', [x.bookingId]);
      const waiting = await plan(ctx.as, x.vendor, x.bookingId);
      assert.deepEqual(keys(waiting), ['vendor_arrive']);
      await assert.rejects(() => markDone(ctx, x), /code_required/);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'visit');
      await dropCatalog(ctx);
    },
  },
  {
    name: 'the code by WhatsApp checks the vendor in, then visit done is offered',
    async run(ctx) {
      const x = await visitSoon(ctx);
      // Since migration 435 every answer names the page this person sees the booking on.
      const page = `/vendor/bookings/detail/?id=${x.bookingId}`;
      assert.deepEqual(await wa(ctx, x, 'vendor_arrive'), { status: 'needs_input', prompt: 'visit_code', page });
      const wrong = await wa(ctx, x, 'vendor_arrive', { code: x.code === '0000' ? '1111' : '0000' });
      assert.equal(wrong.status, 'wrong_code');
      assert.deepEqual(await wa(ctx, x, 'vendor_arrive', { code: x.code }), { status: 'checked_in', page });
      assert.ok(keys(await plan(ctx.as, x.vendor, x.bookingId)).includes('mark_visit_done'));
      assert.equal((await wa(ctx, x, 'mark_visit_done')).status, 'ok');
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'job_price');
      await dropCatalog(ctx);
    },
  },
  {
    name: 'the 24 hour reminder covers a visit that is closer than that',
    async run(ctx) {
      const { rows } = await ctx.admin.query(
        "select title_tmpl from public.notification_templates where event_key in ('visit_rem_vendor_m1440', 'visit_rem_buyer_m1440')",
      );
      assert.equal(rows.length, 2);
      for (const r of rows) assert.match(r.title_tmpl, /24 hours or less/);
    },
  },
  {
    name: 'admin reads the photo log with the job and both people; buyer and vendor cannot',
    async run(ctx) {
      const x = await visitSoon(ctx);
      await ctx.admin.query(
        `insert into public.visit_safety_checks
           (booking_id, visit_kind, visit_at, vendor_profile_id, vendor_user_id, visitor_first_name, storage_path, status)
         select b.id, 'inspection', b.visit_scheduled_at, b.vendor_profile_id, b.vendor_user_id, 'Tunde', $2, 'sent'
           from public.bookings b where b.id = $1`,
        [x.bookingId, `p13x/${x.bookingId}.jpg`],
      );
      const ops = await createAdmin(ctx.admin, 'admin_support');
      const log = (await call(ctx.as, ops, 'select public.admin_visit_photo_log($1) as r', [x.bookingId])).rows[0].r;
      assert.equal(log.length, 1);
      assert.equal(log[0].visitor_first_name, 'Tunde');
      const buyerName = (await ctx.admin.query('select display_name from public.profiles where id = $1', [x.buyer])).rows[0].display_name;
      assert.equal(log[0].buyer_name, buyerName);
      assert.ok(log[0].vendor_name && log[0].service && log[0].request_ref);
      assert.ok(!('storage_path' in log[0]), 'the file is opened only through the visit-photo function');
      for (const who of [x.buyer, x.vendor]) {
        await assert.rejects(() => call(ctx.as, who, 'select public.admin_visit_photo_log()'), /permission_denied/);
      }
      await ctx.admin.query('delete from public.visit_safety_checks where booking_id = $1', [x.bookingId]);
      await dropCatalog(ctx);
    },
  },
];
