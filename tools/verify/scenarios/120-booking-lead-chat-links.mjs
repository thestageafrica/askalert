/**
 * Scenario 120: the booking page and the lead page point at each other and share one chat channel.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';

export const title = 'Booking and lead pages: links both ways and one shared chat channel';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;

export const tests = [
  {
    name: 'the lead shows no booking until the buyer chooses; then it shows the booking, and only the vendor who owns the lead can ask',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      assert.equal(await one(ctx, q.vendor, 'select public.vendor_lead_booking($1) as r', [q.leadId]), null, 'no booking yet');
      const { bookingId } = await choose(ctx, w, q);
      const lb = await one(ctx, q.vendor, 'select public.vendor_lead_booking($1) as r', [q.leadId]);
      assert.equal(lb.booking_id, bookingId);
      assert.ok(lb.request_id);
      assert.ok(lb.current_stage);

      const other = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      await assert.rejects(call(ctx.as, other.vendor, 'select public.vendor_lead_booking($1)', [q.leadId]), /not_authorised/);
      await assert.rejects(call(ctx.as, other.vendor, 'select public.vendor_lead_open_chat($1)', [q.leadId]), /not_authorised/);
    },
  },
  {
    name: 'booking_links: the vendor gets the lead, the buyer does not, a stranger is refused',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      await pay(ctx, w.buyer, bookingId, 'inspection_fee');
      const v = await one(ctx, q.vendor, 'select public.booking_links($1) as r', [bookingId]);
      assert.equal(v.lead_id, q.leadId);
      assert.ok(v.request_id);
      assert.equal(v.conversation_id, null, 'no channel until someone opens it');
      const b = await one(ctx, w.buyer, 'select public.booking_links($1) as r', [bookingId]);
      assert.equal(b.lead_id, null);
      assert.equal(b.request_id, v.request_id);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.booking_links($1)', [bookingId]), /not_authorised/);
      await assert.rejects(call(ctx.as, stranger, 'select public.booking_open_chat($1)', [bookingId]), /not_authorised/);
    },
  },
  {
    name: 'one channel: the booking page, the lead page, the vendor and the buyer all open the same one, and none is created twice',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const fromVendorBooking = (await one(ctx, q.vendor, 'select public.booking_open_chat($1) as r', [bookingId])).conversation_id;
      assert.ok(fromVendorBooking);
      const fromLead = (await one(ctx, q.vendor, 'select public.vendor_lead_open_chat($1) as r', [q.leadId])).conversation_id;
      const fromBuyer = (await one(ctx, w.buyer, 'select public.booking_open_chat($1) as r', [bookingId])).conversation_id;
      const again = (await one(ctx, q.vendor, 'select public.booking_open_chat($1) as r', [bookingId])).conversation_id;
      assert.equal(fromLead, fromVendorBooking);
      assert.equal(fromBuyer, fromVendorBooking);
      assert.equal(again, fromVendorBooking);
      const kinds = (await ctx.admin.query(
        "select count(*)::int as n from public.conversations where request_id = (select request_id from public.missions where id = (select mission_id from public.bookings where id = $1)) and kind = 'buyer_vendor'",
        [bookingId])).rows[0].n;
      assert.equal(kinds, 1, 'one channel for the lead');
      const links = await one(ctx, q.vendor, 'select public.booking_links($1) as r', [bookingId]);
      assert.equal(links.conversation_id, fromVendorBooking, 'the links now point at it');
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
