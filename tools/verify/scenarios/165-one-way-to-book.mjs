import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { call } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'One way to book: WhatsApp Choose and the app Book end in the same state; one payment notice; confirmed only after payment; reminders stop once paid';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (name) => readFileSync(join(repo, 'supabase', 'migrations', name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const VISIT = new Date(Date.now() + 2 * 24 * 3600 * 1000);
VISIT.setUTCHours(9, 0, 0, 0);

async function setup(admin, as) {
  await admin.query(read('20261211000100_vendor_offer_notice.sql'));
  await admin.query(read('20261211000107_one_way_to_book.sql'));
  // 107 puts its three-argument Choose function back; 111 (the stale-offer guard) is applied again so a Choose call is unambiguous.
  await admin.query(read('20261211000111_stale_choose_guard.sql'));
  const w = await world(admin, as);
  await admin.query("update public.requests set status = 'active', need_payload = coalesce(need_payload, '{}'::jsonb) || '{\"title\":\"Generator repair\"}'::jsonb where id = $1", [w.requestId]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  await admin.query('delete from public.buyer_update_deliveries');
  return w;
}
const sendQuote = async (as, w, kind, amount, breakdown = {}) => {
  await svc(as, "select public.vendor_send_quote_internal($1, $2, $3, $4::jsonb, '', null, 48, 'system', null) as r", [w.leadId, kind, amount, JSON.stringify(breakdown)]);
  return (await svc(as, 'select id from public.quotes where request_id = $1 order by created_at desc limit 1', [w.requestId])).rows[0].id;
};
const viaWhatsApp = (as, w) => svc(as, 'select public.service_buyer_accept_quote_choice($1, 1, $2) as r', [w.requestId, w.buyer]).then((r) => r.rows[0].r);
const viaApp = (as, w, quoteId) => call(as, w.buyer, 'select public.buyer_accept_quote($1) as r', [quoteId]).then((r) => r.rows[0].r);

async function snapshot(admin, w) {
  const b = (await admin.query(
    `select status, quote_type, current_stage, total_minor, (quote_id is not null) as has_quote, (slot_label is not null or quote_type = 'inspection_first') as has_slot,
            inspection_fee_minor, (inspection_booking_id is not null) as has_ib
       from public.bookings b where b.mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1)`, [w.requestId])).rows;
  const ib = (await admin.query(
    `select state, fee_minor, (quote_id is not null) as has_quote, (check_in_code is not null) as has_code, (scheduled_at is not null) as has_visit, (booking_id is not null) as has_booking
       from public.inspection_bookings where request_id = $1`, [w.requestId])).rows;
  const holds = (await admin.query('select count(*)::int as n from public.vendor_slot_holds where request_id = $1', [w.requestId])).rows[0].n;
  const events = (await admin.query("select kind from public.request_events where request_id = $1 and kind in ('booked', 'payment_due') order by kind", [w.requestId])).rows.map((r) => r.kind);
  return { b, ib, holds, events };
}
const notices = async (admin, w, milestone) => (await admin.query(
  'select channel, status, title, body from public.buyer_update_deliveries where request_id = $1 and milestone = $2 order by channel', [w.requestId, milestone])).rows;


// world() publishes a throwaway catalog. Leave the live catalog as it was, or later scenarios lose their categories.
const cleanupWorld = async (admin) => {
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
};
const cleaned = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { return await t.run(ctx); } finally { await cleanupWorld(ctx.admin); } } }));

const allTests = [
  {
    name: 'a job quote chosen on WhatsApp ends in the same state as the app Book button',
    async run({ admin, as }) {
      const a = await setup(admin, as);
      const qa = await sendQuote(as, a, 'custom', 4500000);
      await viaWhatsApp(as, a);
      const b = await setup(admin, as);
      const qb = await sendQuote(as, b, 'custom', 4500000);
      await viaApp(as, b, qb);
      assert.ok(qa && qb);
      const sa = await snapshot(admin, a);
      const sb = await snapshot(admin, b);
      assert.deepEqual(sa, sb);
      assert.equal(sa.b.length, 1);
      assert.equal(sa.b[0].status, 'awaiting_payment');
      assert.equal(sa.b[0].has_quote, true);
    },
  },
  {
    name: 'an inspection offer chosen on WhatsApp ends in the same state as the app: booking row, visit time, code, pay step',
    async run({ admin, as }) {
      const a = await setup(admin, as);
      await sendQuote(as, a, 'inspection_offer', 500000, { visitAt: VISIT.toISOString(), conditions: 'Clear the area' });
      await viaWhatsApp(as, a);
      const b = await setup(admin, as);
      const qb = await sendQuote(as, b, 'inspection_offer', 500000, { visitAt: VISIT.toISOString(), conditions: 'Clear the area' });
      await viaApp(as, b, qb);
      const sa = await snapshot(admin, a);
      const sb = await snapshot(admin, b);
      assert.deepEqual(sa, sb);
      assert.equal(sa.ib.length, 1);
      assert.deepEqual({ q: sa.ib[0].has_quote, code: sa.ib[0].has_code, visit: sa.ib[0].has_visit, booking: sa.ib[0].has_booking }, { q: true, code: true, visit: true, booking: true });
      assert.equal(sa.b[0].current_stage, 'inspection_fee');
      const at = (await admin.query('select scheduled_at from public.inspection_bookings where request_id = $1', [a.requestId])).rows[0].scheduled_at;
      assert.equal(new Date(at).toISOString(), VISIT.toISOString());
    },
  },
  {
    name: 'choosing sends ONE notice, payment_due, with the vendor, the request and what to pay; no booking_confirmed before payment',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await sendQuote(as, w, 'custom', 14500000);
      await viaWhatsApp(as, w);
      const due = await notices(admin, w, 'payment_due');
      assert.ok(due.length >= 1);
      assert.match(due[0].body, /^You chose .+ for Generator repair\. Pay ₦145,000 in the app to confirm your booking\.$/);
      assert.deepEqual(await notices(admin, w, 'booking_confirmed'), [], 'not confirmed before payment');
      assert.deepEqual(await notices(admin, w, 'deal_agreed'), []);
      assert.ok(!/\+234|@|budget/i.test(due[0].body));
      const perChannel = due.map((d) => d.channel);
      assert.equal(new Set(perChannel).size, perChannel.length, 'one notice per channel');
    },
  },
  {
    name: 'an inspection notice carries the visit and the credit line',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await sendQuote(as, w, 'inspection_offer', 500000, { visitAt: VISIT.toISOString() });
      await viaWhatsApp(as, w);
      const due = await notices(admin, w, 'payment_due');
      assert.match(due[0].body, /^You chose .+ for Generator repair\. Visit: .+ (AM|PM)\. Pay the ₦5,000 inspection fee to confirm the visit\. It is credited to the job if you hire this vendor\.$/);
    },
  },
  {
    name: 'booking_confirmed is sent once the first payment is verified, not before; WhatsApp is left to the booking engine',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await sendQuote(as, w, 'inspection_offer', 500000, { visitAt: VISIT.toISOString() });
      await viaWhatsApp(as, w);
      const booking = (await admin.query('select id, state_version from public.bookings where mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1)', [w.requestId])).rows[0];
      assert.deepEqual(await notices(admin, w, 'booking_confirmed'), []);
      await svc(as, 'select public.booking_fee_paid_advance($1, $2, 500000, $3)', [booking.id, booking.state_version, `t165:${booking.id}`]);
      const done = await notices(admin, w, 'booking_confirmed');
      assert.ok(done.some((d) => d.channel === 'in_app' && d.status === 'sent'));
      assert.match(done[0].body, /^Payment received\. .+ is confirmed for Generator repair\.$/);
      const wa = done.find((d) => d.channel === 'whatsapp');
      if (wa) assert.equal(wa.status, 'skipped');
      // a second payment event does not announce it again
      await svc(as, "select public.booking_write_event($1, 'inspection_fee_paid', 'system', null, '{}'::jsonb, 'again')", [booking.id]);
      assert.equal((await notices(admin, w, 'booking_confirmed')).length, done.length);
    },
  },
  {
    name: 'a reminder goes out while unpaid and stops once paid or cancelled',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      const r = await viaWhatsApp(as, w);
      const remind = (which) => svc(as, 'select public.payment_reminder_run($1, $2, null, $3) as r', [w.requestId, r.booking_id, which]).then((x) => x.rows[0].r);
      await admin.query("update public.buyer_update_deliveries set status = 'sent' where request_id = $1", [w.requestId]);
      const first = await remind('30m');
      assert.equal(first.ran, true);
      const rem = (await notices(admin, w, 'payment_due')).filter((d) => /^Still to pay/.test(d.body));
      assert.ok(rem.length >= 1);
      assert.match(rem[0].body, /^Still to pay: ₦45,000 for .+ on Generator repair\. Pay in the app to confirm your booking\.$/);
      await admin.query("update public.bookings set status = 'paid', current_stage = 'service' where id = $1", [r.booking_id]);
      assert.equal((await remind('24h')).ran, false, 'paid: no reminder');
      await admin.query("update public.bookings set status = 'cancelled', current_stage = 'cancelled' where id = $1", [r.booking_id]);
      assert.equal((await remind('24h')).ran, false, 'cancelled: no reminder');
    },
  },
  {
    name: 'a scheduled visit notice says when, in Lagos time',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      await svc(as, "select public.request_record_event($1, 'inspection_scheduled', 'app', $2, $3::jsonb)", [w.requestId, w.buyer, JSON.stringify({ scheduledAt: '2026-12-19T09:00:00Z' })]);
      const n = await notices(admin, w, 'inspection_scheduled');
      assert.equal(n.find((d) => d.channel === 'in_app').body, 'Visit scheduled for Sat 19 Dec, 10:00 AM.');
    },
  },
];
export const tests = cleaned(allTests);
