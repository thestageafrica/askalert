/**
 * Scenario 128: the vendor booking page opens from a stored notification link; the job price is an
 * itemised, versioned quote; the accepted version is frozen into the invoice; contact details are hidden.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld, pay, plan } from '../p13x-fixtures.mjs';

export const title = 'Booking links open the booking; itemised job quotes are versioned and frozen; contact filter';

async function atJobPrice(ctx) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const { bookingId } = await choose(ctx, w, q);
  await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, q.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)',
    [bookingId, new Date(Date.now() + 3 * 86400000).toISOString(), 'call me on 0803 123 4567']);
  // Visit done needs a check-in with the buyer's code; scenarios 108 and 133 cover that step.
  await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()), arrival_proof = 'code' where id = $1", [bookingId]);
  const v = await state(ctx, bookingId);
  await call(ctx.as, q.vendor, 'select public.booking_vendor_mark_visit_done($1, $2)', [bookingId, v]);
  return { w, q, vendor: q.vendor, buyer: w.buyer, bookingId };
}
const state = async (ctx, id) =>
  (await ctx.admin.query('select state_version from public.bookings where id = $1', [id])).rows[0].state_version;
const send = (ctx, x, who, version, items, note = '') =>
  call(ctx.as, who, 'select public.booking_vendor_send_job_quote($1, $2, $3::jsonb, $4) as r',
    [x.bookingId, version, JSON.stringify(items), note]).then((r) => r.rows[0].r);
const items = (labour) => [{ name: 'Labour', amount_minor: labour }, { name: 'Gas refill', amount_minor: 1_000_000 }];

let shared;

export const tests = [
  {
    name: 'a stored vendor notification link opens the booking: the id in it finds the booking and its plan',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      shared = x;
      const url = (await ctx.admin.query(
        `insert into public.notifications (user_id, event_type, title, body, url, data)
         values ($1, 'reminder', 't', 'b', '/vendor/bookings/', $2::jsonb) returning url`,
        [x.vendor.userId, JSON.stringify({ booking_id: x.bookingId })])).rows[0].url;
      assert.match(url, /^\/vendor\/bookings\/detail\/\?id=/);
      const idInLink = url.split('id=')[1];
      // Exactly what the page does with ?id=.
      const found = (await call(ctx.as, x.vendor, 'select public.get_request_booking_id($1) as id', [idInLink])).rows[0].id;
      assert.equal(found, x.bookingId);
      assert.equal((await plan(ctx.as, x.vendor, found)).booking_id, x.bookingId);
      const other = await makeWorld(ctx);
      assert.equal((await call(ctx.as, other.buyer, 'select public.get_request_booking_id($1) as id', [x.bookingId])).rows[0].id, null, 'a stranger finds nothing');
    },
  },
  {
    name: 'the vendor sends lines; the server adds them up and hides contact details in the lines and note',
    async run(ctx) {
      const x = shared;
      assert.ok((await plan(ctx.as, x.buyer, x.bookingId)).job_price_due_at, 'the buyer sees when the price is due');
      await assert.rejects(send(ctx, x, x.buyer, await state(ctx, x.bookingId), items(2_000_000)), /not_authorised/);
      await assert.rejects(send(ctx, x, x.vendor, await state(ctx, x.bookingId), [{ name: 'x', amount_minor: 10.5 }]), /invalid_items/);
      await send(ctx, x, x.vendor, await state(ctx, x.bookingId), [...items(2_000_000), { name: 'WhatsApp me 08031234567', amount_minor: 100 }],
        'Reach me at vendor@example.com or www.myshop.ng or zero eight zero three one two three four');
      const p = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(p.job_quote.version, 1);
      assert.equal(p.job_quote.total_minor, 3_000_100);
      assert.equal(p.job_price_minor, 3_000_100);
      const text = JSON.stringify(p.job_quote);
      assert.doesNotMatch(text, /08031234567|vendor@example|myshop|zero eight zero/);
      const note = (await ctx.admin.query('select schedule_note from public.bookings where id = $1', [x.bookingId])).rows[0].schedule_note;
      assert.doesNotMatch(note ?? '', /123 4567/, 'the visit note is filtered too');
    },
  },
  {
    name: 'a change request and an edit make version 2; the old screen cannot accept the old price',
    async run(ctx) {
      const x = shared;
      const stale = await state(ctx, x.bookingId);
      await call(ctx.as, x.buyer, 'select public.booking_buyer_request_quote_changes($1, $2, $3)', [x.bookingId, stale, 'Labour is high, text me 08031234567']);
      const asked = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(asked.next_action.key, 'revise_job_quote');
      assert.doesNotMatch(asked.job_quote.change_note, /0803/);
      await send(ctx, x, x.vendor, asked.state_version, items(1_500_000), 'Lower labour');
      await assert.rejects(
        call(ctx.as, x.buyer, 'select public.booking_buyer_accept_job_price($1, $2)', [x.bookingId, stale + 1]),
        /stale_state_version/, 'the price the buyer was looking at is gone');
      const p = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(p.job_quote.version, 2);
      assert.equal(p.job_quote.total_minor, 2_500_000);
      assert.equal(p.job_quote.previous.total_minor, 3_000_100);
      assert.ok(p.next_action.secondary.some((a) => a.key === 'request_quote_changes' && !a.disabled));
    },
  },
  {
    name: 'accepting freezes the version; the vendor cannot change it; the invoice shows its lines',
    async run(ctx) {
      const x = shared;
      await call(ctx.as, x.buyer, 'select public.booking_buyer_accept_job_price($1, $2)', [x.bookingId, await state(ctx, x.bookingId)]);
      await assert.rejects(send(ctx, x, x.vendor, await state(ctx, x.bookingId), items(9_000_000)), /wrong_stage/);
      await assert.rejects(
        ctx.admin.query("update public.booking_job_quotes set total_minor = 1 where booking_id = $1 and status = 'accepted'", [x.bookingId]),
        /quote_version_frozen/);
      const res = await pay(ctx, x.buyer, x.bookingId, 'inspection_balance');
      const paymentId = res.payment_id ?? res.paymentId ?? (await ctx.admin.query(
        "select id from public.payments where booking_id = $1 and purpose = 'inspection_balance' order by created_at desc limit 1", [x.bookingId])).rows[0].id;
      const inv = (await call(ctx.as, x.buyer, 'select public.get_payment_invoice($1) as r', [paymentId])).rows[0].r;
      assert.equal(inv.job_quote.version, 2);
      assert.equal(inv.job_quote.items.length, 2);
      assert.equal(inv.job_quote.total_minor, 2_500_000);
    },
  },
  {
    name: 'a single price (WhatsApp) still works and becomes a one-line version; an agreed counter offer adds its own line',
    async run(ctx) {
      const x = await atJobPrice(ctx);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_send_job_price($1, $2, $3)', [x.bookingId, await state(ctx, x.bookingId), 4_000_000]);
      await call(ctx.as, x.buyer, 'select public.booking_buyer_counter_job_price($1, $2, $3)', [x.bookingId, await state(ctx, x.bookingId), 3_500_000]);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_respond_job_counter($1, $2, true)', [x.bookingId, await state(ctx, x.bookingId)]);
      const rows = (await ctx.admin.query('select version, status, total_minor, items from public.booking_job_quotes where booking_id = $1 order by version', [x.bookingId])).rows;
      assert.deepEqual(rows.map((r) => [r.status, r.total_minor]), [['superseded', 4_000_000], ['accepted', 3_500_000]]);
      assert.equal(rows[1].items.at(-1).amount_minor, -500_000);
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
