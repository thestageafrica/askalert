import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

export const title = 'Vendor offer notice: every new quote, updated quote and inspection offer reaches the buyer once, throttled per vendor, free-form in the window only';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

async function setup(admin, as, { windowOpen = true } = {}) {
  // Scenario 152 rolls migration 97 back and applies it again, which puts 97's fan-out back. In a real apply order 100 comes after 97.
  await admin.query(read('migrations', '20261211000100_vendor_offer_notice.sql'));
  // Buyer Free has WhatsApp chat off; a free-form notice needs a plan that has it. Put back in cleanup.
  await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'true'::jsonb) where plan_id = 'plan_buyer_free'");
  process.env.WHATSAPP_LIVE_ENABLED = 'true';
  process.env.WHATSAPP_REPLY_MODE = 'live';
  const w = await world(admin, as);
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query(`insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at)
                     values ($1, $2, $3, $4, now(), ${windowOpen ? 'now()' : "now() - interval '3 days'"})`,
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p159-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  await admin.query("update public.requests set status = 'active', need_payload = coalesce(need_payload, '{}'::jsonb) || '{\"title\":\"Generator repair\"}'::jsonb where id = $1", [w.requestId]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  return { w, identityId };
}
const sendQuote = (as, w, kind, amount, breakdown = {}) =>
  svc(as, "select public.vendor_send_quote_internal($1, $2, $3, $4::jsonb, '', null, 48, 'system', null) as r", [w.leadId, kind, amount, JSON.stringify(breakdown)]);
const offers = async (admin, w) => (await admin.query(
  "select channel, status, reason, title, body, payload from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' order by created_at, channel", [w.requestId])).rows;
const byChannel = (rows, ch) => rows.filter((r) => r.channel === ch);
const outbox = async (admin, identityId) => (await admin.query("select payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'buyer-offer:%'", [identityId])).rows;
const drain = async (admin, as) => { const { drainBuyerUpdateDeliveries } = await loadDrain(); const logs = []; const r = await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), (f) => logs.push(f)); return { r, logs }; };
const cleanup = async (admin) => {
  await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'false'::jsonb) where plan_id = 'plan_buyer_free'");
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
};

export const tests = [
  {
    name: 'a first quote: in-app recorded, push and WhatsApp queued, the older first_quote push and WhatsApp stood down; the text has name, title, label, total, item count and no budget',
    async run({ admin, as }) {
      const { w } = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000, { lines: [{ name: 'Parts', amount_minor: 3000000 }, { name: 'Labour', amount_minor: 1500000 }] });
      const rows = await offers(admin, w);
      assert.deepEqual(rows.map((r) => `${r.channel}:${r.status}`).sort(), ['in_app:sent', 'push:queued', 'whatsapp:queued']);
      const wa = byChannel(rows, 'whatsapp')[0];
      assert.match(wa.body, /^Quote from .+ for Generator repair\. Total ₦45,000\. Itemised, 2 items\.$/);
      assert.ok(!/budget|\+234|@/i.test(wa.body), 'no budget and no contact detail');
      const old = (await admin.query("select channel, status, reason from public.buyer_update_deliveries where request_id = $1 and milestone = 'first_quote' and channel in ('push','whatsapp')", [w.requestId])).rows;
      assert.ok(old.every((r) => r.status === 'skipped' && r.reason === 'superseded_vendor_offer'), JSON.stringify(old));
      assert.equal((await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and data->>'milestone' = 'vendor_offer'", [w.buyer])).rows[0].n, 1);
      await cleanup(admin);
    },
  },
  {
    name: 'the drain sends it as one free-form text with the app link inside the window, and a second drain adds nothing',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      const first = await drain(admin, as);
      assert.deepEqual(first.logs.filter((l) => l.event === 'buyer_delivery_error'), []);
      const sent = await outbox(admin, identityId);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].payload.kind, 'text');
      assert.match(sent[0].payload.body, /Quote from .+ for Generator repair\. Total ₦45,000\.\n\nView and book: https?:\/\/.+\/app\/request\//);
      await drain(admin, as);
      assert.equal((await outbox(admin, identityId)).length, 1);
      await cleanup(admin);
    },
  },
  {
    name: 'an inspection offer after a quote is announced as Inspection offer with the fee-credit wording and no other price claim',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      await sendQuote(as, w, 'inspection_offer', 500000);
      const wa = byChannel(await offers(admin, w), 'whatsapp');
      const insp = wa.find((r) => /^Inspection offer from/.test(r.body));
      assert.ok(insp, 'an inspection notice exists');
      assert.match(insp.body, /You pay the inspection fee \(₦5,000\)\. It is credited to the job if you hire this vendor\.$/);
      assert.equal(insp.status, 'skipped', 'same vendor within 10 minutes: WhatsApp is throttled');
      assert.equal(insp.reason, 'throttled');
      assert.equal((await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and data->>'milestone' = 'vendor_offer'", [w.buyer])).rows[0].n, 2, 'both are recorded in the app');
      await drain(admin, as);
      assert.equal((await outbox(admin, identityId)).length, 1, 'one WhatsApp for this vendor in ten minutes');
      await cleanup(admin);
    },
  },
  {
    name: 'a replacement is announced as Updated quote; after ten minutes the same vendor may send another WhatsApp',
    async run({ admin, as }) {
      const { w } = await setup(admin, as);
      const sent = (await sendQuote(as, w, 'custom', 4500000)).rows[0].r;
      const quoteId = sent.quote_id ?? sent.quoteId ?? sent.id ?? (await admin.query('select id from public.quotes where request_id = $1 limit 1', [w.requestId])).rows[0].id;
      const vendorUser = w.vendor.userId;
      await drain(admin, as);
      await admin.query("update public.buyer_update_deliveries set created_at = created_at - interval '11 minutes' where request_id = $1 and milestone = 'vendor_offer'", [w.requestId]);
      await svc(as, "select public.request_record_event($1, 'quote_received', 'app', $2, $3::jsonb)",
        [w.requestId, vendorUser, JSON.stringify({ quoteId, leadId: w.leadId, kind: 'custom', amountMinor: 4200000, updated: true, revision: 2 })]);
      const wa = byChannel(await offers(admin, w), 'whatsapp');
      assert.equal(wa.length, 2);
      const updated = wa.find((r) => /^Updated quote from/.test(r.body));
      assert.ok(updated, 'the replacement is named Updated quote');
      assert.equal(updated.status, 'queued');
      await cleanup(admin);
    },
  },
  {
    name: 'window closed, template not approved yet: nothing is sent (no template, no free text), the outcome is recorded (skipped, template_not_approved), the app and push notices stay',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as, { windowOpen: false });
      await sendQuote(as, w, 'custom', 4500000);
      await drain(admin, as);
      const rows = await offers(admin, w);
      const wa = byChannel(rows, 'whatsapp')[0];
      assert.deepEqual([wa.status, wa.reason], ['skipped', 'template_not_approved']);
      assert.equal((await admin.query('select count(*)::int as n from public.whatsapp_outbox where identity_id = $1', [identityId])).rows[0].n, 0, 'no template, no text');
      assert.equal(byChannel(rows, 'in_app')[0].status, 'sent');
      assert.equal(byChannel(rows, 'push').length, 1);
      await cleanup(admin);
    },
  },
  {
    name: 'a buyer who opted out of WhatsApp gets no WhatsApp, and a muted request gets only the in-app notice',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as);
      await admin.query('update public.whatsapp_identities set opted_out_at = now() where id = $1', [identityId]);
      await sendQuote(as, w, 'custom', 4500000);
      await drain(admin, as);
      assert.equal(byChannel(await offers(admin, w), 'whatsapp')[0].reason, 'opted_out');
      assert.equal((await outbox(admin, identityId)).length, 0);
      await cleanup(admin);

      const m = await setup(admin, as);
      await admin.query("update public.requests set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb) || '{\"muted\":true}'::jsonb where id = $1", [m.w.requestId]);
      await sendQuote(as, m.w, 'custom', 4500000);
      const rows = await offers(admin, m.w);
      assert.deepEqual(rows.map((r) => `${r.channel}:${r.status}`).sort(), ['in_app:sent', 'push:muted', 'whatsapp:muted']);
      await cleanup(admin);
    },
  },
  {
    name: 'parity: every milestone the fan-out can queue for push, WhatsApp or email is claimed by the drain',
    async run({ admin, as }) {
      const { w } = await setup(admin, as);
      const defs = (await admin.query("select pg_get_functiondef('public.buyer_event_kind_to_milestone(text)'::regprocedure) as a")).rows[0];
      assert.ok(defs.a.length > 0, 'the fan-out source was read');
      const known = ['first_quote', 'quotes_ready', 'shortlist_ready', 'negotiation_update', 'vendors_contacted', 'request_received', 'payment_due',
        'deal_agreed', 'booking_confirmed', 'job_completed', 'review_request', 'inspection_scheduled', 'check_in_code', 'quote_ready_approve', 'job_started', 'claim_update'];
      const milestones = known;
      for (const m of milestones) await svc(as, 'select public.buyer_fanout_milestone($1, $2, $3::jsonb, true)', [w.requestId, m, '{}']);
      await sendQuote(as, w, 'custom', 4500000);
      const queued = (await admin.query("select id, milestone from public.buyer_update_deliveries where status = 'queued' and channel in ('push','whatsapp','email')")).rows;
      assert.ok(queued.some((r) => r.milestone === 'vendor_offer'));
      const claimed = (await svc(as, 'select public.claim_buyer_update_deliveries(50) as r')).rows[0].r.map((r) => r.id);
      // The claim has no milestone list: anything queued and due is taken, so a new milestone cannot be left behind.
      const missed = queued.filter((r) => !claimed.includes(r.id)).map((r) => r.milestone);
      assert.deepEqual([...new Set(missed)], [], 'queued but never claimed');
      const claimSrc = (await admin.query("select pg_get_functiondef('public.claim_buyer_update_deliveries(integer)'::regprocedure) as d")).rows[0].d;
      assert.ok(!/milestone in \(/i.test(claimSrc), 'no milestone list inside the claim');
      await cleanup(admin);
    },
  },
  {
    name: 'two vendors quoting in the same minute both reach the buyer; one vendor quoting twice waits once; other milestones keep one waiting notice',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as);
      const [v1, v2] = [randomUUID(), randomUUID()];
      const add = (milestone, channel, vendor, body) => admin.query(
        `insert into public.buyer_update_deliveries (request_id, buyer_user_id, milestone, channel, status, title, body, payload)
         values ($1, $2, $3, $4, 'queued', 't', $5, $6::jsonb)`,
        [w.requestId, w.buyer, milestone, channel, body, JSON.stringify(vendor ? { vendorProfileId: vendor } : {})]);
      await add('vendor_offer', 'whatsapp', v1, 'Quote from One for Generator repair. Total ₦10,000.');
      await add('vendor_offer', 'whatsapp', v2, 'Quote from Two for Generator repair. Total ₦20,000.');
      await add('vendor_offer', 'push', v1, 'p1');
      await add('vendor_offer', 'push', v2, 'p2');
      await assert.rejects(() => add('vendor_offer', 'whatsapp', v1, 'again'), /unique|duplicate/i, 'one vendor, one waiting WhatsApp');
      await add('booking_confirmed', 'whatsapp', null, 'x');
      await assert.rejects(() => add('booking_confirmed', 'whatsapp', null, 'y'), /unique|duplicate/i, 'other milestones: one waiting notice');
      await admin.query("delete from public.buyer_update_deliveries where milestone = 'booking_confirmed'");
      await drain(admin, as);
      const sent = (await outbox(admin, identityId)).map((r) => r.payload.body.split('\n')[0]).sort();
      assert.deepEqual(sent, ['Quote from One for Generator repair. Total ₦10,000.', 'Quote from Two for Generator repair. Total ₦20,000.']);
      await cleanup(admin);
    },
  },
  {
    name: 'one vendor quoting twice in a minute: both are in the app, one push and one WhatsApp wait',
    async run({ admin, as }) {
      const { w } = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      await sendQuote(as, w, 'inspection_offer', 500000);
      const rows = await offers(admin, w);
      assert.equal(byChannel(rows, 'push').filter((r) => r.status === 'queued').length, 1);
      assert.equal(byChannel(rows, 'whatsapp').filter((r) => r.status === 'queued').length, 1);
      assert.equal((await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and data->>'milestone' = 'vendor_offer'", [w.buyer])).rows[0].n, 2);
      await cleanup(admin);
    },
  },
  {
    name: 'migration 101 rolls back (extra waiting offers are closed) and applies again',
    async run({ admin, as }) {
      const idx = async () => (await admin.query("select count(*)::int as n from pg_indexes where indexname = 'buyer_update_deliveries_offer_queued_uniq'")).rows[0].n;
      assert.equal(await idx(), 1);
      await admin.query(read('rollbacks', '20261211000101_vendor_offer_queue_per_vendor.down.sql'));
      assert.equal(await idx(), 0);
      await admin.query(read('migrations', '20261211000101_vendor_offer_queue_per_vendor.sql'));
      assert.equal(await idx(), 1);
      await cleanup(admin);
    },
  },
  {
    name: 'migration 100 rolls back to migration 97 fan-out and applies again',
    async run({ admin, as }) {
      const has = async () => (await admin.query("select pg_get_functiondef('public.request_events_buyer_fanout()'::regprocedure) like '%vendor_offer%' as h")).rows[0].h;
      assert.equal(await has(), true);
      await admin.query(read('rollbacks', '20261211000100_vendor_offer_notice.down.sql'));
      assert.equal(await has(), false);
      assert.equal((await admin.query("select to_regprocedure('public.buyer_fanout_vendor_offer(uuid,jsonb)') is not null as e")).rows[0].e, false);
      await admin.query(read('migrations', '20261211000100_vendor_offer_notice.sql'));
      assert.equal(await has(), true);
      const { w } = await setup(admin, as);
      await sendQuote(as, w, 'custom', 4500000);
      assert.equal(byChannel(await offers(admin, w), 'whatsapp').length, 1);
      await cleanup(admin);
    },
  },
];
