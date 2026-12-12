/**
 * Scenario 127: a notification opens the lead, booking or request it is about, not a list page.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, choose, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Notification links open the specific lead, booking or request';

const insert = (ctx, userId, url, data) =>
  ctx.admin.query(
    `insert into public.notifications (user_id, event_type, title, body, url, data)
     values ($1, 'reminder', 't', 'b', $2, $3::jsonb) returning url`,
    [userId, url, JSON.stringify(data)]).then((r) => r.rows[0].url);

export const tests = [
  {
    name: 'vendor booking and buyer request links name the record, from a booking id or only a request id',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const b = (await ctx.admin.query(
        `select m.request_id, vp.user_id::text as vendor_user from public.bookings b
           join public.missions m on m.id = b.mission_id join public.vendor_profiles vp on vp.id = b.vendor_profile_id
          where b.id = $1`, [bookingId])).rows[0];
      assert.equal(await insert(ctx, b.vendor_user, '/vendor/bookings/', { booking_id: bookingId }), `/vendor/bookings/detail/?id=${bookingId}`);
      assert.equal(await insert(ctx, b.vendor_user, '/vendor/bookings/', { request_id: b.request_id }), `/vendor/bookings/detail/?id=${bookingId}`, 'found from the request');
      assert.equal(await insert(ctx, b.vendor_user, '/vendor/bookings/?id={{booking_id}}', { booking_id: bookingId }), `/vendor/bookings/detail/?id=${bookingId}`);
      assert.equal(await insert(ctx, 'someone-else', '/app/requests/', { request_id: b.request_id }), `/app/request/open/?id=${b.request_id}`);
      assert.equal(await insert(ctx, 'someone-else', '/app/requests/', { booking_id: bookingId }), `/app/request/open/?id=${b.request_id}`);
      assert.equal(await insert(ctx, 'someone-else', '/app/requests/', {}), '/app/requests/', 'no id: the list stays');
      assert.equal(await insert(ctx, b.vendor_user, '/vendor/bookings/', {}), '/vendor/bookings/', 'no id: the list stays');
    },
  },
  {
    name: 'a vendor lead link carries the lead id',
    async run(ctx) {
      const id = '11111111-1111-4111-8111-111111111111';
      assert.equal(await insert(ctx, 'u1', '/vendor/leads/', { lead_id: id }), `/vendor/leads/?lead=${id}`);
      assert.equal(await insert(ctx, 'u1', `/vendor/leads/?lead=${id}`, { lead_id: id }), `/vendor/leads/?lead=${id}`, 'already specific');
      assert.equal(await insert(ctx, 'u1', '/vendor/leads/', {}), '/vendor/leads/');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run(ctx) {
      await ctx.admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await ctx.admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await ctx.admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
