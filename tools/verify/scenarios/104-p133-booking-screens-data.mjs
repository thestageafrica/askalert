/**
 * Scenario 104: Prompt 133 data behind the booking screens.
 *
 * The screens read get_booking_plan (checked in scenarios 100 to 103), find the booking behind a
 * request with get_request_booking_id, and the vendor's job card with get_booking_vendor_card.
 * This checks who can see what, and that the address stays hidden until money is paid.
 */
import assert from 'node:assert/strict';
import { createVendor } from '../helpers.mjs';
import {
  FEE, addQuote, call, choose, inspectionBookingWithFeePaid, makeWorld, newBuyer, pay,
} from '../p13x-fixtures.mjs';

export const title = 'Prompt 133: booking lookup and the vendor job card';

export const tests = [
  {
    name: 'the request page finds its booking for the buyer and the vendor, and for nobody else',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const requestId = w.created.request_id;
      const lookup = (who) => call(ctx.as, who, 'select public.get_request_booking_id($1) as id', [requestId]).then((r) => r.rows[0].id);
      assert.equal(await lookup(w.buyer), bookingId);
      assert.equal(await lookup(q.vendor), bookingId);
      const stranger = await newBuyer(ctx.admin);
      assert.equal(await lookup(stranger), null, 'a stranger finds nothing');
      const otherVendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      assert.equal(await lookup(otherVendor), null, 'another vendor finds nothing');
    },
  },
  {
    name: 'a request with no booking has none to find',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const id = (await call(ctx.as, w.buyer, 'select public.get_request_booking_id($1) as id', [w.created.request_id])).rows[0].id;
      assert.equal(id, null);
    },
  },
  {
    name: 'vendor job card: first name and area only; the address opens when the fee is paid; no phone number ever',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await ctx.admin.query(
        `update public.requests
            set need_payload = need_payload || jsonb_build_object('structured',
                  coalesce(need_payload->'structured', '{}'::jsonb) || '{"venueText":"12 Admiralty Way"}'::jsonb)
          where id = $1`,
        [w.created.request_id],
      );
      await ctx.admin.query(`update public.profiles set display_name = 'Ada Obi' where id = $1`, [w.buyer]);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const cardOf = async () =>
        (await call(ctx.as, q.vendor, 'select public.get_booking_vendor_card($1) as c', [bookingId])).rows[0].c;

      let card = await cardOf();
      assert.equal(card.address_unlocked, false);
      assert.equal(card.address, null, 'no address before payment');
      assert.equal(card.buyer_first_name, 'Ada', 'first name only');
      assert.ok(card.preview_receive_minor > 0 && card.preview_receive_minor < FEE, 'the preview is after commission');
      assert.doesNotMatch(JSON.stringify(card), /\+234|phone|ada obi/i, 'no phone number and no full name');

      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      card = await cardOf();
      assert.equal(card.address_unlocked, true);
      assert.equal(card.address, '12 Admiralty Way');
      assert.ok(card.received_minor > 0);

      await assert.rejects(
        () => call(ctx.as, w.buyer, 'select public.get_booking_vendor_card($1)', [bookingId]),
        /not_authorised/,
        'the buyer cannot read the vendor card',
      );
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
