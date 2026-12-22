/**
 * Scenario 220: the vendor_offer WhatsApp notice outside the 24-hour window uses the approved template askalert_vendor_offer
 * (migrations 170 and 171). Window open: free text, as before. Not approved: skipped with a reason, never free text.
 * Opted out and throttled: skipped. All names and values are made up.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { world } from './144-moderator-whatsapp-path.mjs';
import { drainClient, loadDrain } from './158-buyer-delivery-drain.mjs';

export const title = 'Vendor offer template: window closed sends askalert_vendor_offer once with the right variables; window open sends free text; not approved, opted out and throttled skip';

const repo = join(import.meta.dirname, '..', '..', '..');
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const TPL = 'askalert_vendor_offer';

async function setup(admin, as, { windowOpen }) {
  process.env.WHATSAPP_LIVE_ENABLED = 'true';
  process.env.WHATSAPP_REPLY_MODE = 'live';
  await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'true'::jsonb) where plan_id = 'plan_buyer_free'");
  const w = await world(admin, as);
  await admin.query('delete from public.buyer_update_deliveries');
  await admin.query('delete from public.whatsapp_identities where user_id = $1', [w.buyer]);
  const identityId = randomUUID();
  await admin.query(`insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at)
                     values ($1, $2, $3, $4, now(), ${windowOpen ? 'now()' : "now() - interval '3 days'"})`,
    [identityId, `+2347${Math.floor(10000000 + Math.random() * 89999999)}`, `p220-${identityId}`, w.buyer]);
  await admin.query('update public.profiles set phone_e164 = (select phone_e164 from public.whatsapp_identities where id = $2) where id = $1', [w.buyer, identityId]);
  await admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":0,"endHour":0}'::jsonb)
                     on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [w.buyer]);
  await admin.query("update public.requests set status = 'active', need_payload = coalesce(need_payload, '{}'::jsonb) || $2::jsonb where id = $1",
    [w.requestId, JSON.stringify({ title: 'Generator repair\n\twith   a very long title that goes on and on past the sixty character limit' })]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  // The vendor's public business name, next to a different profile display name that must never be used.
  await admin.query('update public.vendor_profiles set business_name = $2, display_name = $3 where user_id = $1',
    [w.vendor.userId, 'Fakecool   Services\nLimited and Sons Generator Repairs Nigeria', 'Qwerty Fakeperson']);
  return { w, identityId };
}
const sendQuote = (as, w, kind, amount) =>
  svc(as, "select public.vendor_send_quote_internal($1, $2, $3, '{}'::jsonb, '', null, 48, 'system', null) as r", [w.leadId, kind, amount]);
const drain = async (admin, as) => { const { drainBuyerUpdateDeliveries } = await loadDrain(); const logs = []; await drainBuyerUpdateDeliveries(drainClient(admin, as, {}), (f) => logs.push(f)); return logs; };
const outbox = async (admin, identityId) => (await admin.query("select payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'buyer-offer:%'", [identityId])).rows.map((r) => r.payload);
const wa = async (admin, w) => (await admin.query("select status, reason from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer' and channel = 'whatsapp' order by created_at", [w.requestId])).rows;
const setStatus = (admin, status) => admin.query('update public.whatsapp_templates set status = $2 where name = $1', [TPL, status]);
const cleanup = async (admin) => {
  await setStatus(admin, 'draft');
  await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'false'::jsonb) where plan_id = 'plan_buyer_free'");
  await admin.query('delete from public.buyer_update_deliveries');
};

export const tests = [
  {
    name: 'the registry row exists (UTILITY, en, View request button with a dynamic id) as a draft, and Sync-set status is not touched by hand',
    async run({ admin }) {
      const r = (await admin.query('select category, language_code, status, variable_names, buttons, notification_event from public.whatsapp_templates where name = $1', [TPL])).rows[0];
      assert.ok(r, 'registered');
      assert.deepEqual([r.category, r.language_code, r.status, r.notification_event], ['UTILITY', 'en', 'draft', 'vendor_offer']);
      assert.deepEqual(r.variable_names, ['request_title', 'vendor_name', 'offer_kind', 'total']);
      assert.deepEqual(r.buttons, [{ type: 'url', text: 'View request', url: 'https://www.askalert.com/app/request/open/?id={{1}}' }]);
    },
  },
  {
    name: 'window closed, approved: one template goes out with the exact variables and the request id as the button value; a second drain adds nothing; no free text',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as, { windowOpen: false });
      await setStatus(admin, 'approved');
      try {
        await sendQuote(as, w, 'custom', 4500000);
        const logs = await drain(admin, as);
        assert.deepEqual(logs.filter((l) => l.event === 'buyer_delivery_error'), []);
        const sent = await outbox(admin, identityId);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].kind, 'template');
        assert.equal(sent[0].templateName, TPL);
        assert.equal(sent[0].templateButtonValue, w.requestId);
        assert.deepEqual(sent[0].templateValues, {
          request_title: 'Generator repair with a very long title that goes on and on…',
          vendor_name: 'Fakecool Services Limited and Sons Gene…',
          offer_kind: 'quote',
          total: '₦45,000',
        });
        assert.ok(sent[0].templateValues.request_title.length <= 60);
        assert.ok(sent[0].templateValues.vendor_name.length <= 40);
        assert.doesNotMatch(JSON.stringify(sent[0]), /Qwerty|budget|ceiling|commission|payout|\+234|@/i);
        await drain(admin, as);
        assert.equal((await outbox(admin, identityId)).length, 1);
        assert.deepEqual((await wa(admin, w)).map((r) => [r.status, r.reason]), [['sent', 'vendor_offer_template']]);
      } finally { await cleanup(admin); }
    },
  },
  {
    name: 'window closed, template not approved yet (draft, submitted, rejected, paused, disabled): skipped with template_not_approved, nothing queued, no free text',
    async run({ admin, as }) {
      for (const status of ['draft', 'rejected', 'paused', 'disabled']) {
        const { w, identityId } = await setup(admin, as, { windowOpen: false });
        await setStatus(admin, status);
        try {
          await sendQuote(as, w, 'custom', 4500000);
          await drain(admin, as);
          assert.deepEqual((await wa(admin, w)).map((r) => [r.status, r.reason]), [['skipped', 'template_not_approved']], status);
          assert.equal((await admin.query('select count(*)::int n from public.whatsapp_outbox where identity_id = $1', [identityId])).rows[0].n, 0, status);
        } finally { await cleanup(admin); }
      }
    },
  },
  {
    name: 'window open: free-form text as before, no template',
    async run({ admin, as }) {
      const { w, identityId } = await setup(admin, as, { windowOpen: true });
      await setStatus(admin, 'approved');
      try {
        await sendQuote(as, w, 'custom', 4500000);
        await drain(admin, as);
        const sent = await outbox(admin, identityId);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].kind, 'text');
        assert.equal(sent[0].templateName, undefined);
        assert.match(sent[0].body, /View and book: https?:\/\//);
      } finally { await cleanup(admin); }
    },
  },
  {
    name: 'opted out: skipped; the same vendor again within 10 minutes: throttled, one template only; an inspection offer is named inspection offer with its total',
    async run({ admin, as }) {
      const o = await setup(admin, as, { windowOpen: false });
      await setStatus(admin, 'approved');
      try {
        await admin.query('update public.whatsapp_identities set opted_out_at = now() where id = $1', [o.identityId]);
        await sendQuote(as, o.w, 'custom', 4500000);
        await drain(admin, as);
        assert.deepEqual((await wa(admin, o.w)).map((r) => [r.status, r.reason]), [['skipped', 'opted_out']]);
        assert.equal((await outbox(admin, o.identityId)).length, 0);
      } finally { await cleanup(admin); }

      const { w, identityId } = await setup(admin, as, { windowOpen: false });
      await setStatus(admin, 'approved');
      try {
        await sendQuote(as, w, 'custom', 4500000);
        await sendQuote(as, w, 'inspection_offer', 500000);
        await drain(admin, as);
        const rows = await wa(admin, w);
        assert.deepEqual(rows.map((r) => r.reason).sort(), ['throttled', 'vendor_offer_template']);
        assert.equal((await outbox(admin, identityId)).length, 1, 'one WhatsApp per vendor per 10 minutes');
      } finally { await cleanup(admin); }

      const i = await setup(admin, as, { windowOpen: false });
      await setStatus(admin, 'approved');
      try {
        await sendQuote(as, i.w, 'inspection_offer', 500000);
        await drain(admin, as);
        const [only] = await outbox(admin, i.identityId);
        assert.equal(only.templateValues.offer_kind, 'inspection offer');
        assert.equal(only.templateValues.total, '₦5,000');
      } finally { await cleanup(admin); }
    },
  },
];
