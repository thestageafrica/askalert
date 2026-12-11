/**
 * Scenario 112: the vendor cannot read the arrival code straight from the table, and the app's
 * inspection pay button makes a full invoice.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay, plan } from '../p13x-fixtures.mjs';

export const title = 'Arrival code hidden from vendor; inspection pay button makes a full invoice';

export const tests = [
  {
    name: 'a vendor selecting from inspection_bookings gets no rows; the buyer gets the code',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      const code = (await plan(ctx.as, w.buyer, bookingId)).arrival_code;
      assert.match(code, /^[0-9]{4}$/);

      const vendorRows = (await call(ctx.as, q.vendor, 'select check_in_code from public.inspection_bookings')).rows;
      assert.equal(vendorRows.length, 0, 'vendor sees no inspection_bookings rows');

      const buyerRows = (await call(ctx.as, w.buyer, 'select check_in_code from public.inspection_bookings where check_in_code is not null')).rows;
      assert.ok(buyerRows.some((r) => r.check_in_code === code), 'buyer can still read the code');
    },
  },
  {
    name: 'the app inspection pay button makes a full invoice: pay number, line items, VAT, expiry',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const ib = (await ctx.admin.query('select inspection_booking_id as id from public.bookings where id = $1', [bookingId])).rows[0].id;
      assert.ok(ib, 'the booking is linked to an inspection booking');
      const r = (await call(ctx.as, w.buyer, `select public.buyer_initiate_inspection_payment('${ib}'::uuid, null) as r`)).rows[0].r;
      const p = (await ctx.admin.query('select pay_number, expires_at, breakdown_snapshot from public.payments where id = $1', [r.payment_id])).rows[0];
      assert.ok(p.pay_number, 'has a pay number');
      assert.ok(p.expires_at, 'has an expiry');
      assert.ok(p.breakdown_snapshot?.line_items?.length > 0, 'has line items');
      assert.ok('vat_minor' in p.breakdown_snapshot, 'has a VAT line');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
