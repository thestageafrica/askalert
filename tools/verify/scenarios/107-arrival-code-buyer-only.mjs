/**
 * Scenario 107: the arrival code is for the buyer only.
 *
 * It is made when the inspection fee is paid. The buyer's plan returns it, the vendor's plan and
 * the vendor's booking list never do, and a stranger cannot read it.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay, plan } from '../p13x-fixtures.mjs';

export const title = 'Arrival code: shown to the buyer, never to the vendor';

export const tests = [
  {
    name: 'the buyer sees the code after paying; the vendor plan and the vendor list do not',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);

      const before = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(before.arrival_code ?? null, null, 'no code before the fee is paid');

      await pay(ctx, w.buyer, bookingId, 'inspection_fee');

      const buyerPlan = await plan(ctx.as, w.buyer, bookingId);
      assert.match(buyerPlan.arrival_code, /^[0-9]{4}$/, 'the buyer gets a 4 digit code');

      const vendorPlan = await plan(ctx.as, q.vendor, bookingId);
      assert.equal(vendorPlan.arrival_code ?? null, null, 'the vendor plan has no code');

      const list = (await call(ctx.as, q.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      assert.equal(JSON.stringify(list).includes(buyerPlan.arrival_code), false, 'the code is not in the vendor list');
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
