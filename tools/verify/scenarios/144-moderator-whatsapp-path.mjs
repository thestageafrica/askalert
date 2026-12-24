import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Moderator on the vendor WhatsApp path: process-job.ts (the deployed bundle) and the real store relay calls, with a fake WhatsApp';

/**
 * The webhook payload goes into processWhatsAppWebhookJob (supabase/functions/process-jobs/whatsapp-bundle.js, built
 * from process-job.ts) and the relay calls are the ones in supabase-store.ts, run against the migrated database.
 * WhatsApp is fake: inbound is a Meta-shaped payload, outbound is what lands in the outbox.
 * Two ways a vendor's text reaches the buyer: "ask" (the vendor tapped Ask and types) and "routed" (plain free text).
 */
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..');
// These clean cases contain a street address, which is hidden until the booking is paid (migration 216).
const HAS_ADDRESS = ['mod-109', 'mod-172', 'mod-184'];
const cases = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'moderator-cases.json'), 'utf8'));
const load = (rel) => import(pathToFileURL(join(repo, rel)).href);

const COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";
const PHONE_ID = 'PNID_P144';
const config = {
  phoneNumberId: PHONE_ID, phoneHashSecret: 'p144-secret', liveEnabled: true, replyMode: 'shadow', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://askalert.example', mediaDownload: false, pilotCaptureOverride: true,
};

const call = (as, who, sql, params = []) => as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

/** The part of supabase-js the relay calls use: rpc(name, namedArgs). */
const rpcClient = (as) => ({
  from: () => { throw new Error('not used here'); },
  async rpc(fn, args = {}) {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
    const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
    try {
      const res = await as({ role: 'service_role' }, (c) => c.query(sql, values));
      return { data: res.rows[0].r, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message, code: e.code } };
    }
  },
});

export async function world(admin, as) {
  const buyer = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [buyer, `${buyer}@p144.test`]);
  await admin.query(`insert into public.profiles (id, display_name, phone_e164) values ($1, 'P144 Buyer', $2) on conflict (id) do nothing`, [buyer, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`]);
  const vendor = await createVendor(admin, as, { status: 'approved' });
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p144-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify({ category_slug: slug, category_name: `Category ${slug}`, type_label: 'Type', status: 'live', types: [{ slug: 't1', name: 'Type one' }], services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }] })]);
  await call(as, ops, "select public.admin_catalog_publish('p144 moderator') as r");
  const created = (await call(as, buyer, 'select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res', [slug, 'lagos:lekki', JSON.stringify({ title: 'WhatsApp path', involvement: 'assist', structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }] } }), 40_000_00, 90_000_00])).rows[0].res;
  const requestId = created.request_id ?? created.id;
  const conversationId = (await call(as, buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [requestId, vendor.profileId])).rows[0].r.conversation_id;
  const waId = `2348${Math.floor(10000000 + Math.random() * 89999999)}`;
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at) values ($1, $2, $3, $4, now())', [identityId, `+${waId}`, `p144-${identityId}`, vendor.userId]);
  const lead = (await admin.query(
    `insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     select null, r.id, $2, null, $3, 'sent', '{"summary":"p144"}'::jsonb, timezone('utc', now()) + interval '24 hours' from public.requests r where r.id = $1 returning id`,
    [requestId, vendor.profileId, `lead:p144:${randomUUID().slice(0, 8)}`],
  )).rows[0];
  return { buyer, vendor, requestId, conversationId, waId, identityId, leadId: lead.id };
}

/** process-job.ts with an in-memory store, except the relay calls, which are supabase-store.ts's own. */
export async function harness(admin, as, w) {
  const { processWhatsAppWebhookJob } = await load('supabase/functions/process-jobs/whatsapp-bundle.js');
  const { createSupabaseWhatsAppStore } = await load('supabase/functions/process-jobs/supabase-store.ts');
  const real = createSupabaseWhatsAppStore(rpcClient(as), () => {});
  const state = { pending: null, out: [], stored: [] };
  const identity = { id: w.identityId, phoneE164: `+${w.waId}`, userId: w.vendor.userId, optedInAt: new Date().toISOString(), optedOutAt: null, lastInboundAt: new Date().toISOString(), blocked: false, unreachable: false, pilotCaptureOverride: true, linkOutSentAt: null, waProfileName: 'P144' };
  const thread = { id: randomUUID(), identityId: w.identityId, humanControlled: false };
  const store = {
    lockIdentity: async () => {}, unlockIdentity: async () => {},
    upsertIdentity: async () => ({ identity, created: false }),
    ensureBuyer: async () => w.vendor.userId,
    recordConsent: async () => {}, setOptOut: async () => {}, setOptIn: async () => {},
    findOrCreateThread: async () => thread, setHumanControlled: async () => {}, notifyHumanHandoff: async () => {},
    insertInboundMessage: async (m) => { state.stored.push(m.body ?? null); return { id: randomUUID(), inserted: true }; },
    updateMessageBody: async () => {}, markThreadInbound: async () => {}, markInboundVendorMode: async () => {},
    loadConversationState: async () => ({ session: null, draft: null, schemaVersion: 1 }), saveConversationState: async () => {},
    enqueueOutbox: async (o) => { state.out.push(o); return { inserted: true }; },
    createRequestFromCapture: async () => null, persistCatalogGaps: async () => {}, recordStatusEvent: async () => true,
    bumpInboundRate: async () => ({ allowed: true, noticeNeeded: false }),
    markLinkOutSent: async () => {}, loadPlanState: async () => null, markWebhookProcessed: async () => {}, log: () => {},
    getPendingAction: async () => state.pending,
    setPendingAction: async (_id, kind, payload) => { state.pending = { kind, payload }; },
    clearPendingAction: async () => { state.pending = null; },
    listOpenVendorLeads: async () => [],
    resolveLeadContext: async () => ({ leadId: w.leadId, requestId: w.requestId, vendorProfileId: w.vendor.profileId }),
    relayAskMessage: real.relayAskMessage,
    routeVendorInbound: real.routeVendorInbound,
    relayReply: real.relayReply,
    // The confirmation line names the buyer and the request: the same two lookups the live store has.
    chatTitle: real.chatTitle,
    chatParty: real.chatParty,
    ...(real.isRelayRefused ? { isRelayRefused: real.isRelayRefused } : {}),
  };
  const say = async (message) => {
    const wamid = `wamid.p144.${randomUUID()}`;
    await processWhatsAppWebhookJob({
      config, store, eventIds: [`whatsapp:${wamid}`],
      payload: { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID, display_phone_number: '2348000000000' }, contacts: [{ wa_id: w.waId, profile: { name: 'P144' } }], messages: [{ from: w.waId, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] },
    });
  };
  const sent = async () => (await admin.query("select body, filtered from public.messages where conversation_id = $1 and sender_role = 'vendor' order by seq", [w.conversationId])).rows;
  const used = async () => (await admin.query("select count(*)::int as n from public.usage_events where user_id = $1 and action = 'relay_message'", [w.vendor.userId])).rows[0].n;
  /** One typed message; what the buyer got, what the vendor was told. */
  const send = async (route, text) => {
    state.out.length = 0;
    state.pending = route === 'ask' ? { kind: 'vendor_ask_prompt', payload: { requestId: w.requestId, vendorProfileId: w.vendor.profileId } } : null;
    // Keep clear of the 60-an-hour relay limit.
    await admin.query("update public.messages set created_at = created_at - interval '2 hours' where conversation_id = $1", [w.conversationId]);
    const before = (await sent()).length;
    const allowance = await used();
    await say({ type: 'text', text: { body: text } });
    const rows = await sent();
    const reply = state.out.map((o) => o.payload?.body ?? '').join(' | ');
    return { delivered: rows.length > before, row: rows.length > before ? rows.at(-1) : null, reply, allowanceUsed: (await used()) - allowance };
  };
  return { send, say, state, sent };
}

export const tests = [
  {
    name: 'vendor WhatsApp: the 52 must-stop cases are refused or hidden, the 52 clean ones arrive as written (both ways of sending)',
    async run({ admin, as }) {
      const must = cases.filter((c) => c.mustBlock);
      const clean = cases.filter((c) => c.clean);
      const summary = {};
      for (const route of ['ask', 'routed']) {
        // A fresh vendor for each set of 52, so the free plan's chat allowance does not run out half way.
        let { send } = await harness(admin, as, await world(admin, as));
        const s = { refusedWithNeutralCopy: [], refusedButToldSent: [], deliveredHidden: [], deliveredAsWritten: [], notRelayed: [], cleanAsWritten: 0, cleanOther: [] };
        for (const c of must) {
          const r = await send(route, c.input);
          if (r.delivered) (r.row.body === c.input ? s.deliveredAsWritten : s.deliveredHidden).push(c.id);
          else if (r.reply.includes(COPY)) s.refusedWithNeutralCopy.push(c.id);
          else if (/Relayed to the buyer|sent to the buyer|^Sent/.test(r.reply)) s.refusedButToldSent.push(c.id);
          else s.notRelayed.push(c.id);
          if (!r.delivered) assert.equal(r.allowanceUsed, 0, `${c.id} ${route}: nothing delivered, no allowance used`);
        }
        ({ send } = await harness(admin, as, await world(admin, as)));
        for (const c of clean) {
          const r = await send(route, c.input);
          const asExpected = HAS_ADDRESS.includes(c.id)
            ? r.row?.body.includes('[address shared after booking]')
            : r.row?.body === c.input && !r.row.filtered;
          if (r.delivered && asExpected) s.cleanAsWritten += 1;
          else s.cleanOther.push(`${c.id}:${r.delivered ? 'changed' : 'not_delivered'}`);
        }
        summary[route] = s;
      }
      mkdirSync(join(repo, 'packages/agent/evals-out'), { recursive: true });
      writeFileSync(join(repo, 'packages/agent/evals-out/moderator-whatsapp-path.json'), JSON.stringify(summary, null, 2));
      for (const [route, s] of Object.entries(summary)) {
        console.log(`  ${route}: refused+neutral ${s.refusedWithNeutralCopy.length}, refused-but-told-sent ${s.refusedButToldSent.length}, hidden ${s.deliveredHidden.length}, delivered as written ${s.deliveredAsWritten.length} [${s.deliveredAsWritten}], not relayed ${s.notRelayed.length} [${s.notRelayed}], clean ${s.cleanAsWritten}/52 [${s.cleanOther}]`);
      }
      for (const [route, s] of Object.entries(summary)) {
        assert.equal(s.refusedButToldSent.length, 0, `${route}: a refusal is said as a refusal`);
        assert.deepEqual(s.deliveredAsWritten.filter((id) => id !== 'mod-125'), [], `${route}: no must-stop text arrives as written`);
        for (const id of s.deliveredHidden) assert.ok(id === 'mod-125' || ['contact', 'extra_contact'].includes(cases.find((c) => c.id === id).group), `${route} ${id}: only contact cases are delivered hidden`);
        assert.equal(s.cleanAsWritten, 52, `${route}: clean messages`);
      }
    },
  },
  {
    name: 'vendor WhatsApp: the account-number texts are refused with the neutral copy, also when a lead has to be picked first, and are not kept',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const h = await harness(admin, as, w);
      const text = 'Pay the rent to my account 0123456789';
      for (const route of ['ask', 'routed']) {
        const r = await h.send(route, text);
        assert.equal(r.delivered, false, route);
        assert.ok(r.reply.includes(COPY), `${route}: ${r.reply}`);
        assert.ok(!/allowance/i.test(r.reply));
        assert.equal(r.allowanceUsed, 0);
      }
      // Two open leads: the text would be parked while the vendor picks one.
      await admin.query(
        `insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
         select mission_id, request_id, vendor_profile_id, null, lead_ref || ':b', 'sent', payload, expires_at from public.vendor_leads where id = $1`,
        [w.leadId],
      );
      const parked = await h.send('routed', text);
      assert.equal(parked.delivered, false);
      assert.ok(parked.reply.includes(COPY), parked.reply);
      assert.equal(h.state.pending, null, 'a refused text is not kept for the lead pick');
      // A clean text is parked, and delivered once the lead is picked.
      await h.send('routed', 'I can come on Tuesday at 10am');
      assert.equal(h.state.pending?.kind, 'vendor_lead_pick');
      const before = (await h.sent()).length;
      await h.say({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `lead:pick:${w.leadId}`, title: 'p144' } } });
      assert.equal((await h.sent()).length, before + 1);
    },
  },
  {
    name: 'the in-app "ask the buyer" form is told about a refusal too, and the lead is not marked as asked',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const r = (await call(as, w.vendor, 'select public.vendor_ask_question($1, $2, $3) as r', [w.requestId, w.vendor.profileId, 'Pay the rent to my account 0123456789'])).rows[0].r;
      assert.equal(r.ok, false);
      assert.equal(r.error, 'moderator_blocked');
      assert.equal((await admin.query('select status from public.vendor_leads where id = $1', [w.leadId])).rows[0].status, 'sent');
      const ok = (await call(as, w.vendor, 'select public.vendor_ask_question($1, $2, $3) as r', [w.requestId, w.vendor.profileId, 'What time should I come?'])).rows[0].r;
      assert.equal(ok.ok, true);
    },
  },
  {
    name: 'clean up: remove the catalogs this scenario published',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
