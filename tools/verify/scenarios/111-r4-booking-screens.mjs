/**
 * Scenario 111: the vendor list says what each booking needs next, and admins can list and open
 * bookings without seeing any personal details.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay } from '../p13x-fixtures.mjs';

export const title = 'R4: vendor list next action and the admin bookings view';

export const tests = [
  {
    name: 'the vendor list carries the stage and the next action; admins can list and open the booking; others cannot',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');

      const list = (await call(ctx.as, q.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      const mine = list.find((row) => row.id === bookingId);
      assert.ok(mine, 'the booking is in the vendor list');
      assert.equal(mine.current_stage, 'visit');
      assert.equal(mine.next_action_key, 'set_visit_time', 'the vendor must set the visit time');
      assert.equal(typeof mine.owed_minor, 'number');
      assert.equal(mine.paid_out_minor, 0);

      const adminList = (await call(ctx.as, w.ops, 'select public.admin_list_bookings($1, null, null, null, 50, 0) as r', ['visit'])).rows[0].r;
      assert.ok(adminList.total >= 1);
      const row = adminList.rows.find((x) => x.id === bookingId);
      assert.ok(row, 'the admin sees the booking');
      assert.equal(row.current_stage, 'visit');
      assert.equal(JSON.stringify(adminList).includes('@'), false, 'no email addresses in the list');

      const detail = (await call(ctx.as, w.ops, 'select public.admin_get_booking($1) as r', [bookingId])).rows[0].r;
      assert.equal(detail.booking.id, bookingId);
      assert.ok(detail.timeline.length > 0, 'the timeline is there');
      assert.ok(detail.payments.some((p) => p.purpose === 'inspection_fee'), 'the fee payment is there');
      assert.ok(detail.ledger.length > 0, 'ledger lines are there');

      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_list_bookings() as r'), /not_authorised/);
      await assert.rejects(() => call(ctx.as, q.vendor, 'select public.admin_get_booking($1) as r', [bookingId]), /not_authorised/);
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
