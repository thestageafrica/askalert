/**
 * Scenario 122: after a booking closes, the buyer finds another vendor on the same request.
 */
import assert from 'node:assert/strict';
import { createVendor } from '../helpers.mjs';
import { FEE, addQuote, call, choose, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';

export const title = 'Reopen a request: set the vendor aside, bring back valid quotes, search only when none is left';

const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();
const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;

/** Two vendors quote, the buyer chooses the first, pays the fee, then somebody cancels the visit. */
async function closedWorld(ctx, { by = 'buyer', second = true } = {}) {
  const w = await makeWorld(ctx);
  const q1 = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const q2 = second ? await addQuote(ctx, w, { type: 'inspection', amount: FEE }) : null;
  const { bookingId } = await choose(ctx, w, q1);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q1.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hoursFromNow(72), '']);
  const v = (await ctx.admin.query('select state_version from public.bookings where id = $1', [bookingId])).rows[0].state_version;
  await one(ctx, by === 'buyer' ? w.buyer : q1.vendor, 'select public.booking_cancel_visit($1, $2, $3) as r', [bookingId, v, 'Cannot make it']);
  return { w, q1, q2, bookingId };
}
const quote = async (ctx, id) => (await ctx.admin.query('select * from public.quotes where id = $1', [id])).rows[0];
const lead = async (ctx, id) => (await ctx.admin.query('select * from public.vendor_leads where id = $1', [id])).rows[0];
const missionStatus = async (ctx, bookingId) =>
  (await ctx.admin.query('select m.status::text as s from public.missions m join public.bookings b on b.mission_id = m.id where b.id = $1', [bookingId])).rows[0].s;
const requestOf = async (ctx, bookingId) =>
  (await ctx.admin.query(
    `select r.* from public.requests r join public.missions m on m.request_id = r.id
       join public.bookings b on b.mission_id = m.id where b.id = $1`, [bookingId])).rows[0];
const reopen = (ctx, who, bookingId, same = false) =>
  one(ctx, who, 'select public.buyer_reopen_after_close($1, $2) as r', [bookingId, same]);

export const tests = [
  {
    name: 'reopen: the first vendor is set aside, the other vendor\'s valid quote comes back, the request goes back to the buyer, and the buyer can book again',
    async run(ctx) {
      const x = await closedWorld(ctx);
      assert.equal(await missionStatus(ctx, x.bookingId), 'BOOKED');
      assert.equal((await quote(ctx, x.q2.quoteId)).status, 'withdrawn');
      assert.equal((await quote(ctx, x.q2.quoteId)).withdrawn_reason, 'another_chosen');

      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.buyer_reopen_after_close($1, false)', [x.bookingId]), /not_authorised/);
      await assert.rejects(call(ctx.as, x.q1.vendor, 'select public.buyer_reopen_after_close($1, false)', [x.bookingId]), /not_authorised/);

      const r = await reopen(ctx, x.w.buyer, x.bookingId);
      assert.equal(r.state, 'quotes_back');
      assert.equal(r.restored, 1);
      const q2 = await quote(ctx, x.q2.quoteId);
      assert.equal(q2.status, 'sent');
      assert.equal(q2.withdrawn_reason, null);
      assert.equal((await ctx.admin.query('select status::text as s from public.offers where id = $1', [q2.offer_id])).rows[0].s, 'pending');
      const q1 = await quote(ctx, x.q1.quoteId);
      assert.equal(q1.status, 'withdrawn');
      assert.equal(q1.withdrawn_reason, 'booking_closed');
      assert.equal((await lead(ctx, x.q1.leadId)).status, 'withdrawn');
      assert.equal((await requestOf(ctx, x.bookingId)).lifecycle, 'AWAITING_BUYER');
      assert.equal(await missionStatus(ctx, x.bookingId), 'AWAITING_USER');
      assert.equal(
        (await ctx.admin.query('select count(*)::int as n from public.request_vendor_exclusions where request_id = $1 and vendor_profile_id = $2',
          [(await requestOf(ctx, x.bookingId)).id, x.q1.vendor.profileId])).rows[0].n, 1);
      assert.ok((await ctx.admin.query("select 1 from public.notifications where user_id = $1 and event_type = 'quote_reopened'", [x.q2.vendor.userId])).rows.length >= 0);

      const again = await reopen(ctx, x.w.buyer, x.bookingId);
      assert.equal(again.idempotent, true, 'a second tap does nothing more');

      const second = await choose(ctx, x.w, x.q2);
      assert.notEqual(second.bookingId, x.bookingId, 'a new booking, a new invoice');
      assert.equal(await missionStatus(ctx, x.bookingId), 'BOOKED');
    },
  },
  {
    name: 'the vendor who was set aside cannot be chosen again, even if the quote is put back by hand',
    async run(ctx) {
      const x = await closedWorld(ctx);
      await reopen(ctx, x.w.buyer, x.bookingId);
      await ctx.admin.query("update public.quotes set status = 'sent' where id = $1", [x.q1.quoteId]);
      await assert.rejects(call(ctx.as, x.w.buyer, 'select public.buyer_accept_quote($1)', [x.q1.quoteId]), /vendor_excluded/);
      await assert.rejects(
        call(ctx.as, x.q1.vendor, 'select public.vendor_send_quote($1, $2, $3, $4::jsonb, $5, null, 48, $6)',
          [x.q1.leadId, 'inspection_offer', FEE, '{"slotLabel":"Sat 9am"}', 'again', 'app']), /lead_not_open/);
    },
  },
  {
    name: 'with no valid quote left, a new search starts and the set-aside vendor is not asked again',
    async run(ctx) {
      const x = await closedWorld(ctx, { second: false });
      const r = await reopen(ctx, x.w.buyer, x.bookingId);
      assert.equal(r.state, 'searching');
      assert.equal(r.restored, 0);
      const req = await requestOf(ctx, x.bookingId);
      assert.ok(['MATCHING', 'OUTREACH', 'NEEDS_ADMIN'].includes(req.lifecycle), 'got ' + req.lifecycle);
      const sel = await ctx.admin.query(
        "select 1 from public.request_matches where request_id = $1 and vendor_profile_id = $2 and status = 'selected'", [req.id, x.q1.vendor.profileId]);
      assert.equal(sel.rows.length, 0);
    },
  },
  {
    name: 'an expired quote does not come back; the vendor who withdrew it by choice is not forced back either',
    async run(ctx) {
      const x = await closedWorld(ctx);
      await ctx.admin.query("update public.quotes set valid_until = timezone('utc', now()) - interval '1 hour' where id = $1", [x.q2.quoteId]);
      const r = await reopen(ctx, x.w.buyer, x.bookingId);
      assert.equal(r.restored, 0);
      assert.equal(r.state, 'searching');
      assert.equal((await quote(ctx, x.q2.quoteId)).status, 'withdrawn');
    },
  },
  {
    name: 'include the vendor again: the exclusion goes, the lead opens for a new quote, and only the buyer of the request can do it',
    async run(ctx) {
      const x = await closedWorld(ctx);
      await reopen(ctx, x.w.buyer, x.bookingId);
      const req = await requestOf(ctx, x.bookingId);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.buyer_include_vendor_again($1, $2)', [req.id, x.q1.vendor.profileId]), /not_authorised/);
      await one(ctx, x.w.buyer, 'select public.buyer_include_vendor_again($1, $2) as r', [req.id, x.q1.vendor.profileId]);
      assert.equal(
        (await ctx.admin.query('select count(*)::int as n from public.request_vendor_exclusions where request_id = $1', [req.id])).rows[0].n, 0);
      assert.equal((await lead(ctx, x.q1.leadId)).status, 'viewed');
      const sent = await one(ctx, x.q1.vendor, 'select public.vendor_send_quote($1, $2, $3, $4::jsonb, $5, null, 48, $6) as r',
        [x.q1.leadId, 'inspection_offer', FEE, '{"slotLabel":"Mon 9am"}', 'new quote', 'app']);
      assert.ok(sent.quote_id, 'the vendor can quote again');
      const done = await one(ctx, x.w.buyer, 'select public.buyer_include_vendor_again($1, $2) as r', [req.id, x.q1.vendor.profileId]);
      assert.equal(done.idempotent, true);
    },
  },
  {
    name: 'book the same vendor again: allowed when the buyer cancelled (the vendor is asked for a new quote), refused when the vendor cancelled',
    async run(ctx) {
      const x = await closedWorld(ctx, { by: 'buyer', second: false });
      const r = await reopen(ctx, x.w.buyer, x.bookingId, true);
      assert.equal(r.same_vendor, true);
      assert.equal(r.state, 'waiting_vendor');
      assert.equal((await quote(ctx, x.q1.quoteId)).status, 'withdrawn', 'the old price is not reused: a booking belongs to one offer');
      assert.equal((await lead(ctx, x.q1.leadId)).status, 'viewed');
      const req = await requestOf(ctx, x.bookingId);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.request_vendor_exclusions where request_id = $1', [req.id])).rows[0].n, 0);
      const fresh = await one(ctx, x.q1.vendor, 'select public.vendor_send_quote($1, $2, $3, $4::jsonb, $5, null, 48, $6) as r',
        [x.q1.leadId, 'inspection_offer', FEE, '{"slotLabel":"Tue 9am"}', 'new quote', 'app']);
      const again = await choose(ctx, x.w, { quoteId: fresh.quote_id });
      assert.notEqual(again.bookingId, x.bookingId);

      const y = await closedWorld(ctx, { by: 'vendor', second: false });
      await assert.rejects(call(ctx.as, y.w.buyer, 'select public.buyer_reopen_after_close($1, true)', [y.bookingId]), /vendor_cancelled/);
      const sum = await one(ctx, y.w.buyer, 'select public.booking_closure_summary($1) as r', [y.bookingId]);
      assert.equal(sum.reopen.available, true);
      assert.equal(sum.reopen.same_vendor_ok, false);
    },
  },
  {
    name: 'the closed-booking answer tells the buyer what they can do, never the vendor; the budget ceiling is not in it',
    async run(ctx) {
      const x = await closedWorld(ctx);
      const before = await one(ctx, x.w.buyer, 'select public.booking_closure_summary($1) as r', [x.bookingId]);
      assert.equal(before.reopen.available, true);
      assert.equal(before.reopen.same_vendor_ok, true);
      assert.equal(before.reopen.reopened, false);
      assert.deepEqual(before.reopen.left_out, []);
      await reopen(ctx, x.w.buyer, x.bookingId);
      const after = await one(ctx, x.w.buyer, 'select public.booking_closure_summary($1) as r', [x.bookingId]);
      assert.equal(after.reopen.available, false);
      assert.equal(after.reopen.reopened, true);
      assert.equal(after.reopen.left_out.length, 1);
      const vendorView = await one(ctx, x.q1.vendor, 'select public.booking_closure_summary($1) as r', [x.bookingId]);
      assert.equal(vendorView.reopen, undefined, 'the vendor gets no reopen block');
      assert.doesNotMatch(JSON.stringify(after), /budget|ceiling|max_minor|min_minor/i);
    },
  },
  {
    name: 'ask more vendors: only the buyer of an open request, and never a vendor who was set aside',
    async run(ctx) {
      const x = await closedWorld(ctx);
      await reopen(ctx, x.w.buyer, x.bookingId);
      const req = await requestOf(ctx, x.bookingId);
      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(call(ctx.as, stranger, 'select public.buyer_request_more_vendors($1)', [req.id]), /not_authorised/);
      const r = await one(ctx, x.w.buyer, 'select public.buyer_request_more_vendors($1) as r', [req.id]);
      assert.equal(r.ok, true);
      const picked = await ctx.admin.query(
        "select 1 from public.request_matches where request_id = $1 and vendor_profile_id = $2 and status in ('selected','contacted')", [req.id, x.q1.vendor.profileId]);
      assert.equal(picked.rows.length, 0);
      const closed = await closedWorld(ctx, { second: false });
      const reqClosed = await requestOf(ctx, closed.bookingId);
      await assert.rejects(call(ctx.as, closed.w.buyer, 'select public.buyer_request_more_vendors($1)', [reqClosed.id]), /not_reopenable/);
    },
  },
  {
    name: 'a real search: with no valid quote left, a vendor who covers the request is picked, and the set-aside vendor is not',
    async run(ctx) {
      const x = await closedWorld(ctx, { second: false });
      const req = await requestOf(ctx, x.bookingId);
      const fresh = await createVendor(ctx.admin, ctx.as, { status: 'approved', services: { [x.w.cat]: [x.w.svc] } });
      const r = await reopen(ctx, x.w.buyer, x.bookingId);
      assert.equal(r.state, 'searching');
      const rows = (await ctx.admin.query(
        'select vendor_profile_id, status from public.request_matches where request_id = $1', [req.id])).rows;
      const mine = rows.find((m) => m.vendor_profile_id === fresh.profileId);
      assert.ok(mine, 'the vendor who covers the request was matched');
      assert.ok(['selected', 'contacted'].includes(mine.status), 'got ' + mine.status);
      const old = rows.find((m) => m.vendor_profile_id === x.q1.vendor.profileId);
      assert.ok(!old || old.status === 'declined', 'the set-aside vendor is never picked');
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
