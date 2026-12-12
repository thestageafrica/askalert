/**
 * Scenario 110: a reschedule request reaches the other side. They get an in-app notification that
 * opens the right screen, their booking list shows a change is waiting, and the answer notifies
 * the person who asked.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay } from '../p13x-fixtures.mjs';

export const title = 'R2: a reschedule request notifies the other side and shows in their list';

const days = (n) => new Date(Date.now() + n * 86400000).toISOString();
const notes = async (admin, user, key) =>
  (await admin.query('select event_type, url, title from public.notifications where user_id = $1 and event_type = $2', [user, key])).rows;

export const tests = [
  {
    name: 'buyer asks to move the visit: the vendor is notified, sees it in the list, and the answer notifies the buyer',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, days(3), '']);
      assert.equal((await notes(ctx.admin, w.buyer.userId ?? w.buyer.id ?? w.buyer, 'visit_time_set')).length, 1, 'the buyer is told the time was set');

      const r = (await call(ctx.as, w.buyer, 'select public.booking_propose_visit_change($1, $2::timestamptz, $3) as r', [bookingId, days(4), 'Traffic'])).rows[0].r;
      const got = await notes(ctx.admin, q.vendor.userId, 'visit_change_requested');
      assert.equal(got.length, 1, 'the vendor gets a notification');
      assert.equal(got[0].url, `/vendor/bookings/detail/?id=${bookingId}`, 'it opens this booking');
      assert.equal((await notes(ctx.admin, w.buyer.userId ?? w.buyer.id ?? w.buyer, 'visit_change_requested')).length, 0, 'the asker is not notified of their own request');

      const list = (await call(ctx.as, q.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      const mine = list.filter((row) => row.visit_change_by === 'buyer');
      assert.ok(mine.length > 0, 'the vendor list shows a change waiting from the buyer');
      assert.ok(mine[0].visit_at, 'and the visit time');

      await call(ctx.as, q.vendor, 'select public.booking_respond_visit_change($1, $2)', [r.change_id, true]);
      const back = await notes(ctx.admin, w.buyer.userId ?? w.buyer.id ?? w.buyer, 'visit_rescheduled');
      assert.equal(back.length, 1, 'the buyer is told the new time');
      assert.match(back[0].url, /^\/app\/request\/open\/\?id=[0-9a-f-]{36}$/, 'it opens this request');
      const after = (await call(ctx.as, q.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      assert.equal(after.filter((row) => row.visit_change_by).length, 0, 'nothing is waiting any more');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
