import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { call } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

export const title = 'A Choose books only the current open offer; "plus VAT" in the Choose message; quiet-hour exemptions; the offer throttle is per request and vendor; AC in capitals';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (name) => readFileSync(join(repo, 'supabase', 'migrations', name), 'utf8');
const source = (p) => readFileSync(join(repo, p), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const VISIT = new Date(Date.now() + 2 * 24 * 3600 * 1000);
VISIT.setUTCHours(9, 0, 0, 0);

async function applyAll(admin) {
  await admin.query(read('20261211000100_vendor_offer_notice.sql'));
  await admin.query(read('20261211000109_fee_limits_one_source_and_choose_notice.sql'));
  await admin.query(read('20261211000111_stale_choose_guard.sql'));
  await admin.query(read('20261211000112_quiet_hours_exemptions.sql'));
  await admin.query(read('20261211000113_acronyms_in_notices.sql'));
}
async function setup(admin, as) {
  await applyAll(admin);
  const w = await world(admin, as);
  await admin.query("update public.requests set status = 'active', need_payload = coalesce(need_payload, '{}'::jsonb) || '{\"title\":\"Generator repair\"}'::jsonb where id = $1", [w.requestId]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  await admin.query('delete from public.buyer_update_deliveries');
  await whatsappBuyer(admin, w);
  return w;
}
const sendQuote = async (as, w, kind, amount, breakdown = {}) => {
  await svc(as, "select public.vendor_send_quote_internal($1, $2, $3, $4::jsonb, '', null, 48, 'system', null) as r", [w.leadId, kind, amount, JSON.stringify(breakdown)]);
  return (await svc(as, "select id from public.quotes where request_id = $1 and status in ('sent','viewed','countered') order by created_at desc limit 1", [w.requestId])).rows[0].id;
};
const recordList = (as, w, ids, ms) => svc(as, 'select public.service_record_quote_list($1, $2::uuid[], $3)', [w.requestId, ids, ms]);
const choose = (as, w, { quoteId = null, ms = null, n = 1 } = {}) =>
  svc(as, 'select public.service_buyer_accept_quote_choice($1, $2, $3, $4, $5) as r', [w.requestId, n, w.buyer, quoteId, ms == null ? null : Math.floor(ms / 1000)]).then((r) => r.rows[0].r);
const bookings = async (admin, w) =>
  (await admin.query("select (select count(*)::int from public.bookings b join public.missions m on m.id = b.mission_id where m.request_id = $1) + (select count(*)::int from public.inspection_bookings where request_id = $1) as n", [w.requestId])).rows[0].n;
// request_events is append-only; this test moves events back in time for a request, which only a superuser can do.
const setOnRequest = (admin, sql) => admin.query(`begin; set local session_replication_role = replica; ${sql}; commit;`);
const ageEvents = (admin, requestId, interval) => setOnRequest(admin, `update public.request_events set created_at = now() - interval '${interval}' where request_id = '${requestId}'`);
const refused = (r, why) => {
  assert.deepEqual([r.ok, r.reason, r.why], [false, 'offer_changed', why], JSON.stringify(r));
};
const cleanup = async (admin) => {
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
};
const guarded = (tests) => tests.map((t) => ({ ...t, run: async (ctx) => { try { return await t.run(ctx); } finally { await cleanup(ctx.admin); } } }));

async function whatsappBuyer(admin, w, quiet = null) {
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p169-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  const q = quiet ?? { startHour: 0, endHour: 0 };
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer, JSON.stringify(q)]);
  return identityId;
}
const nowQuiet = () => {
  const h = (new Date().getUTCHours() + 1) % 24; // Lagos
  return { startHour: h, endHour: (h + 1) % 24 };
};

export const tests = guarded([
  // ---- 1. Stale Choose ------------------------------------------------------------------------------------------
  {
    name: 'a current list books exactly once: the first tap books, a repeated tap returns the same booking and books nothing more',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      const t = Date.now();
      await recordList(as, w, [quote], t);
      const first = await choose(as, w, { quoteId: quote, ms: t });
      assert.equal(first.ok, true, JSON.stringify(first));
      assert.match(first.notice, /^You chose .+ for Generator repair\. Pay ₦145,000 in the app to confirm your booking\.$/);
      const afterFirst = await bookings(admin, w);
      assert.equal(afterFirst, 1);
      const again = await choose(as, w, { quoteId: quote, ms: t });
      assert.equal(again.ok, true);
      assert.equal(again.notice ?? null, null, 'no second notice');
      assert.equal(await bookings(admin, w), afterFirst, 'no second booking');
    },
  },
  {
    name: 'an expired offer is refused and nothing is booked',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      const t = Date.now();
      await recordList(as, w, [quote], t);
      await admin.query("update public.quotes set valid_until = now() - interval '1 hour' where id = $1", [quote]);
      refused(await choose(as, w, { quoteId: quote, ms: t }), 'expired');
      assert.equal(await bookings(admin, w), 0);
    },
  },
  {
    name: 'an offer revised after the message was sent is refused; the same offer on a message sent after the revision books',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      const sentThen = Date.now() - 120000;
      await recordList(as, w, [quote], sentThen);
      await call(as, w.vendor, "select public.vendor_revise_quote($1, 13000000, '{}'::jsonb, '', 'app')", [quote]);
      refused(await choose(as, w, { quoteId: quote, ms: sentThen }), 'revised');
      assert.equal(await bookings(admin, w), 0);
      const sentNow = Date.now() + 5000;
      await recordList(as, w, [quote], sentNow);
      assert.equal((await choose(as, w, { quoteId: quote, ms: sentNow })).ok, true);
      assert.equal(await bookings(admin, w), 1);
    },
  },
  {
    name: 'a request already booked or cancelled refuses a Choose',
    async run({ admin, as }) {
      for (const lifecycle of ['BOOKED', 'CANCELLED']) {
        const w = await setup(admin, as);
        const quote = await sendQuote(as, w, 'custom', 14500000);
        const t = Date.now();
        await recordList(as, w, [quote], t);
        await setOnRequest(admin, `update public.requests set lifecycle = '${lifecycle}' where id = '${w.requestId}'`);
        refused(await choose(as, w, { quoteId: quote, ms: t }), 'request_closed');
        assert.equal(await bookings(admin, w), 0, lifecycle);
      }
    },
  },
  {
    name: 'a withdrawn offer is refused',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      const t = Date.now();
      await recordList(as, w, [quote], t);
      await admin.query("update public.quotes set status = 'withdrawn' where id = $1", [quote]);
      refused(await choose(as, w, { quoteId: quote, ms: t }), 'withdrawn');
      assert.equal(await bookings(admin, w), 0);
    },
  },
  {
    name: 'an older options message is refused once a newer one has been sent, and the newer one books; a list that moved the offer to another place is refused',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      const older = Date.now() - 3 * 3600 * 1000;
      const newer = Date.now();
      await recordList(as, w, [quote], older);
      await recordList(as, w, [quote], newer);
      refused(await choose(as, w, { quoteId: quote, ms: older }), 'older_list');
      assert.equal(await bookings(admin, w), 0);
      // The newest list put another offer first; a button from it that names this offer at place 1 does not match.
      const other = randomUUID();
      await recordList(as, w, [other, quote], newer + 1000);
      refused(await choose(as, w, { quoteId: quote, ms: newer + 1000, n: 1 }), 'older_list');
      assert.equal((await choose(as, w, { quoteId: quote, ms: newer + 1000, n: 2 })).ok, true);
      assert.equal(await bookings(admin, w), 1);
    },
  },
  {
    name: 'an older stamp can never be written over a newer one, and a button in the old shape (no offer, no time) still books the current offer',
    async run({ admin, as }) {
      const w = await setup(admin, as);
      const quote = await sendQuote(as, w, 'custom', 14500000);
      await recordList(as, w, [quote], 2000000);
      await recordList(as, w, [randomUUID()], 1000000);
      const kept = (await admin.query("select buyer_feedback->>'quoteCardsAtMs' as t from public.requests where id = $1", [w.requestId])).rows[0].t;
      assert.equal(kept, '2000000');
      const legacy = await choose(as, w, {});
      assert.equal(legacy.ok, true, JSON.stringify(legacy));
      assert.equal(await bookings(admin, w), 1);
    },
  },
  // ---- 2. plus VAT ----------------------------------------------------------------------------------------------
  {
    name: 'where the checkout adds VAT, the Choose message says "plus VAT" for a job quote and for an inspection fee; with VAT off the wording is unchanged and no amount changes',
    async run({ admin, as }) {
      const saved = (await admin.query('select id, vat_enabled, buyer_pays_booking_vat from public.rate_settings')).rows;
      try {
        await admin.query('update public.rate_settings set vat_enabled = true, buyer_pays_booking_vat = true');
        const w = await setup(admin, as);
        const quote = await sendQuote(as, w, 'custom', 14500000);
        const r = await choose(as, w, { quoteId: quote });
        assert.match(r.notice, /Pay ₦145,000 plus VAT in the app to confirm your booking\.$/);
        assert.equal(r.total_minor ?? 14500000, 14500000, 'the booking amount is the quote amount, untouched');
        const w2 = await setup(admin, as);
        await sendQuote(as, w2, 'inspection_offer', 700000, { visitAt: VISIT.toISOString() });
        const r2 = await choose(as, w2, {});
        assert.match(r2.notice, /Pay the inspection fee of ₦7,000 plus VAT to confirm the visit\. It is credited to the job if you hire this vendor\.$/);
        await admin.query('update public.rate_settings set vat_enabled = false');
        const w3 = await setup(admin, as);
        const q3 = await sendQuote(as, w3, 'custom', 14500000);
        assert.match((await choose(as, w3, { quoteId: q3 })).notice, /Pay ₦145,000 in the app to confirm your booking\.$/);
      } finally {
        for (const s of saved) await admin.query('update public.rate_settings set vat_enabled = $2, buyer_pays_booking_vat = $3 where id = $1', [s.id, s.vat_enabled, s.buyer_pays_booking_vat]);
      }
    },
  },
  // ---- 4. Quiet hours -------------------------------------------------------------------------------------------
  {
    name: 'during quiet hours payment_due, booking_confirmed and check_in_code are sent; a vendor_offer on a request the buyer has not touched stays held',
    async run({ admin, as }) {
      await applyAll(admin);
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const w = await world(admin, as);
      await admin.query('delete from public.buyer_update_deliveries');
      await whatsappBuyer(admin, w, nowQuiet());
      await ageEvents(admin, w.requestId, '2 hours');
      const ids = {};
      for (const kind of ['payment_due', 'booking_confirmed', 'check_in_code', 'vendor_offer']) {
        ids[kind] = (await admin.query(
          `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body, payload)
           values ($1, $2, $3, 'whatsapp', 'queued', 'Update', 'An update.', '{"vendorProfileId":"00000000-0000-4000-8000-000000000001"}'::jsonb) returning id`, [w.requestId, w.buyer, kind])).rows[0].id;
      }
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      const state = async (id) => (await admin.query('select status, reason from public.buyer_update_deliveries where id = $1', [id])).rows[0];
      for (const kind of ['payment_due', 'booking_confirmed', 'check_in_code']) {
        const s = await state(ids[kind]);
        assert.notEqual(s.reason, 'quiet_hours', `${kind} is not held: ${JSON.stringify(s)}`);
      }
      const held = await state(ids.vendor_offer);
      assert.deepEqual([held.status, held.reason], ['queued', 'quiet_hours']);
    },
  },
  {
    name: 'a buyer who acted on a request in the last 30 minutes has that request’s notices sent; another request, and activity older than 30 minutes, stay held',
    async run({ admin, as }) {
      await applyAll(admin);
      const { drainBuyerUpdateDeliveries } = await loadDrain();
      const a = await world(admin, as);
      const b = await world(admin, as);
      const c = await world(admin, as);
      await admin.query('delete from public.buyer_update_deliveries');
      for (const w of [a, b, c]) await whatsappBuyer(admin, w, nowQuiet());
      for (const w of [a, b, c]) await ageEvents(admin, w.requestId, '2 hours');
      await svc(as, "select public.request_record_event($1, 'accepted', 'app', $2, '{}'::jsonb)", [a.requestId, a.buyer]);
      await svc(as, "select public.request_record_event($1, 'accepted', 'app', $2, '{}'::jsonb)", [c.requestId, c.buyer]);
      await ageEvents(admin, c.requestId, '45 minutes');
      const row = async (w) => (await admin.query(
        `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body, payload)
         values ($1, $2, 'vendor_offer', 'whatsapp', 'queued', 'Update', 'An update.', '{"vendorProfileId":"00000000-0000-4000-8000-000000000001"}'::jsonb) returning id`, [w.requestId, w.buyer])).rows[0].id;
      const ids = { a: await row(a), b: await row(b), c: await row(c) };
      await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), () => {});
      const state = async (id) => (await admin.query('select status, reason from public.buyer_update_deliveries where id = $1', [id])).rows[0];
      assert.notEqual((await state(ids.a)).reason, 'quiet_hours', 'recent activity lifts the hold on that request');
      assert.equal((await state(ids.b)).reason, 'quiet_hours', 'a request with no activity stays held');
      assert.equal((await state(ids.c)).reason, 'quiet_hours', 'activity older than 30 minutes does not count');
      // The database answer, for every kind the senders ask about.
      for (const kind of ['payment_due', 'booking_confirmed', 'check_in_code', 'visit_reminder']) {
        const r = (await svc(as, 'select public.notification_quiet_exempt($1, $2, $3) as r', [b.requestId, b.buyer, kind])).rows[0].r;
        assert.deepEqual([r.exempt, r.why], [true, 'kind'], kind);
      }
      assert.equal((await svc(as, "select public.notification_quiet_exempt($1, $2, 'vendor_offer') as r", [b.requestId, b.buyer])).rows[0].r.exempt, false);
    },
  },
  {
    name: 'WhatsApp booking messages: payment due and visit reminders pass quiet hours in the sender (source)',
    async run() {
      const booking = source('supabase/functions/process-jobs/booking-deliveries.ts');
      assert.match(booking, /quietKind === 'payment_due' \|\| quietKind === 'visit_reminder'\) quiet = false/);
      assert.match(booking, /notification_quiet_exempt_for_booking/);
      const vendorEmail = source('supabase/functions/send-vendor-status-email/index.ts');
      // Since migration 115 the vendor email asks the shared gate, with these two kinds as its exemptions.
      assert.match(vendorEmail, /exempt: row\.kind === 'booking_confirmed' \|\| row\.kind === 'visit_reminder'/);
    },
  },
  // ---- 5. Throttle ----------------------------------------------------------------------------------------------
  {
    name: 'the offer throttle is per request and vendor: two requests, same vendor, same buyer, inside 10 minutes are both notified; two offers on one request inside 10 minutes notify once',
    async run({ admin, as }) {
      await applyAll(admin);
      const w1 = await setup(admin, as);
      const w2 = await world(admin, as);
      await admin.query('delete from public.buyer_update_deliveries');
      // The second request belongs to the same buyer, and the same vendor quotes on it.
      await admin.query('update public.requests set buyer_user_id = $2, status = \'active\' where id = $1', [w2.requestId, w1.buyer]);
      await admin.query('update public.vendor_leads set vendor_profile_id = $2, mission_id = (select m.id from public.missions m where m.request_id = $3 limit 1) where id = $1', [w2.leadId, w1.vendor.profileId, w2.requestId]);
      await whatsappBuyer(admin, w1);
      await sendQuote(as, w1, 'custom', 4500000);
      await sendQuote(as, w2, 'custom', 4200000);
      const rows = async (requestId) => (await admin.query("select channel, status, reason from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' and channel = 'whatsapp'", [requestId])).rows;
      assert.deepEqual((await rows(w1.requestId)).map((r) => r.status), ['queued']);
      assert.deepEqual((await rows(w2.requestId)).map((r) => r.status), ['queued'], 'a different request is not throttled by the first one');
      // Two offers on the same request inside 10 minutes: one WhatsApp.
      await sendQuote(as, w1, 'inspection_offer', 500000);
      const again = await rows(w1.requestId);
      assert.deepEqual(again.map((r) => `${r.status}:${r.reason ?? ''}`).sort(), ['queued:', 'skipped:throttled']);
      // The key, in the code.
      const sql = read('20261211000106_vendor_offer_email.sql');
      assert.match(sql, /d\.request_id = p_request_id and d\.milestone = 'vendor_offer'/);
      assert.match(sql, /d\.payload->>'vendorProfileId' = v_q\.vendor_profile_id::text/);
    },
  },
  // ---- 3. AC ----------------------------------------------------------------------------------------------------
  {
    name: 'AC, TV, CCTV and DSTV are written in capitals in the notices WhatsApp, push, in-app and email are made from; other words are left alone',
    async run({ admin, as }) {
      await applyAll(admin);
      const w = await world(admin, as);
      const label = async (t) => (await svc(as, 'select public.display_label($1) as r', [t])).rows[0].r;
      assert.equal(await label('Ac Repair and Ac Servicing'), 'AC Repair and AC Servicing');
      assert.equal(await label('Tv Mounting, Cctv, Dstv'), 'TV Mounting, CCTV, DSTV');
      assert.equal(await label('Ace Actor tv at the Bac'), 'Ace Actor tv at the Bac');
      await admin.query("insert into public.notifications (user_id, event_type, title, body, url, data) values ($1::text, 'quotes_ready', 'Ac Repair quote', 'Your Ac Servicing quote is ready', '/app/', '{}'::jsonb)", [w.buyer]);
      const n = (await admin.query("select title, body from public.notifications where user_id = $1::text and title ilike '%repair quote' order by created_at desc limit 1", [w.buyer])).rows[0];
      assert.deepEqual([n.title, n.body], ['AC Repair quote', 'Your AC Servicing quote is ready']);
      await admin.query(`insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body) values ($1, $2, 'quotes_ready', 'push', 'queued', 'Ac Repair', 'Ac Repair quote')`, [w.requestId, w.buyer]);
      const d = (await admin.query("select title, body from public.buyer_update_deliveries where request_id = $1 and milestone = 'quotes_ready'", [w.requestId])).rows[0];
      assert.deepEqual([d.title, d.body], ['AC Repair', 'AC Repair quote']);
    },
  },
]);
