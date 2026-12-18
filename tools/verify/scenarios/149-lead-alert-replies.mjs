import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'A new-lead alert on WhatsApp: Quote, Ask, Decline, typed and swipe replies reach that lead';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const config = {
  phoneNumberId: 'PNID_P149', phoneHashSecret: 'p149', liveEnabled: true, replyMode: 'shadow', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://www.askalert.com', mediaDownload: false, pilotCaptureOverride: true,
};

/** process-job.ts (the deployed bundle) with every lead call taken from supabase-store.ts. */
async function phone(admin, as, w, quote = null) {
  const load = (rel) => import(pathToFileURL(join(repo, rel)).href);
  const { processWhatsAppWebhookJob } = await load('supabase/functions/process-jobs/whatsapp-bundle.js');
  const { createSupabaseWhatsAppStore } = await load('supabase/functions/process-jobs/supabase-store.ts');
  const service = (sql, values) => as({ role: 'service_role' }, (c) => c.query(sql, values));
  const table = (name) => {
    const where = [];
    let tail = '';
    const run = async () => (await service(`select * from public.${name}${where.length ? ` where ${where.map(([c, op], i) => `${c} ${op}($${i + 1})`).join(' and ')}` : ''}${tail}`, where.map(([, , v]) => v))).rows;
    const q = {
      select: () => q,
      eq: (c, v) => { where.push([c, '= ', v]); return q; },
      in: (c, v) => { where.push([c, '= any', v]); return q; },
      order: (c) => { tail = ` order by ${c} desc`; return q; },
      limit: (n) => { tail += ` limit ${n}`; return q; },
      maybeSingle: async () => ({ data: (await run())[0] ?? null, error: null }),
      then: (resolve, reject) => run().then((data) => resolve({ data, error: null }), reject),
    };
    return q;
  };
  const real = createSupabaseWhatsAppStore({
    from: table,
    async rpc(fn, args = {}) {
      const keys = Object.keys(args);
      try {
        const res = await service(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
        return { data: res.rows[0].r, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message, code: e.code } };
      }
    },
  }, () => {});
  const identity = { id: w.identityId, phoneE164: `+${w.waId}`, userId: w.vendor.userId, optedInAt: new Date().toISOString(), optedOutAt: null, lastInboundAt: new Date().toISOString(), blocked: false, unreachable: false, pilotCaptureOverride: true, linkOutSentAt: null, waProfileName: 'P149' };
  const state = { pending: null, out: [] };
  const store = {
    lockIdentity: async () => {}, unlockIdentity: async () => {},
    upsertIdentity: async () => ({ identity, created: false }), ensureBuyer: async () => w.vendor.userId,
    recordConsent: async () => {}, setOptOut: async () => {}, setOptIn: async () => {},
    findOrCreateThread: async () => ({ id: randomUUID(), identityId: w.identityId, humanControlled: false }),
    setHumanControlled: async () => {}, notifyHumanHandoff: async () => {},
    insertInboundMessage: async () => ({ id: randomUUID(), inserted: true }), updateMessageBody: async () => {},
    markThreadInbound: async () => {}, markInboundVendorMode: async () => {},
    loadConversationState: async () => ({ session: null, draft: null, schemaVersion: 1 }), saveConversationState: async () => {},
    enqueueOutbox: async (o) => { state.out.push(o); return { inserted: true }; },
    createRequestFromCapture: async () => null, persistCatalogGaps: async () => {}, recordStatusEvent: async () => true,
    bumpInboundRate: async () => ({ allowed: true, noticeNeeded: false }), markLinkOutSent: async () => {},
    loadPlanState: async () => null, markWebhookProcessed: async () => {}, log: () => {},
    getPendingAction: async () => state.pending,
    setPendingAction: async (_id, kind, payload) => { state.pending = { kind, payload }; },
    clearPendingAction: async () => { state.pending = null; },
    resolveLeadContext: real.resolveLeadContext, listOpenVendorLeads: real.listOpenVendorLeads, leadForWamid: real.leadForWamid, isVendorIdentity: real.isVendorIdentity, leadLabel: real.leadLabel,
    relayAskMessage: real.relayAskMessage, routeVendorInbound: real.routeVendorInbound,
    relayReply: real.relayReply, isRelayRefused: real.isRelayRefused, declineLead: real.declineLead,
    // Wired as index.ts does it (only when BOOKING_BUTTON_SECRET is set).
    booking: {
      secret: 'p149', siteUrl: config.siteUrl, apply: async () => ({ status: 'error' }),
      quote: quote ?? {
        options: async (userId, leadId) => (await service('select public.booking_wa_quote_options($1, $2) as r', [userId, leadId])).rows[0].r,
        send: async () => ({ status: 'error' }),
      },
    },
  };
  const say = async (message) => {
    state.out.length = 0;
    const wamid = `wamid.p149.${randomUUID()}`;
    await processWhatsAppWebhookJob({
      config, store, eventIds: [`whatsapp:${wamid}`],
      payload: { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'PNID_P149', display_phone_number: '2348000000000' }, contacts: [{ wa_id: w.waId, profile: { name: 'P149' } }], messages: [{ from: w.waId, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] },
    });
    return state.out.map((o) => o.payload?.body ?? '').join(' | ');
  };
  return {
    state,
    /** A tap on a template quick reply: Meta sends type 'button' with the label, and the alert it answers as the context. */
    template: (label, context) => say({ type: 'button', button: { text: label, payload: label }, ...(context ? { context: { id: context } } : {}) }),
    tap: (id) => say({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } }),
    text: (body, context) => say({ type: 'text', text: { body }, ...(context ? { context: { id: context } } : {}) }),
  };
}

/** A vendor with two open leads. The first one's alert has been sent to their phone. */
async function twoLeads(admin, as) {
  const first = await world(admin, as);
  const second = await world(admin, as);
  await admin.query('update public.vendor_leads set vendor_profile_id = $2 where id = $1', [second.leadId, first.vendor.profileId]);
  await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [first.vendor.profileId, first.identityId]);
  await admin.query("update public.vendor_leads set created_at = now() - interval '1 hour' where id = $1", [first.leadId]);
  const wamid = `wamid.alert.${randomUUID()}`;
  await admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status, provider_wamid) values ($1, $2, $4::jsonb, 'sent', $3)", [first.identityId, `vendor-lead:${first.leadId}`, wamid, JSON.stringify({ body: 'New lead', leadId: first.leadId })]);
  return { first, second, wamid };
}

const chat = async (admin, requestId) =>
  (await admin.query(
    "select m.body from public.messages m join public.conversations c on c.id = m.conversation_id where c.request_id = $1 and m.sender_role = 'vendor' order by m.seq",
    [requestId],
  )).rows.map((r) => r.body);
const leadStatus = async (admin, id) => (await admin.query('select status from public.vendor_leads where id = $1', [id])).rows[0].status;

export const tests = [
  {
    name: 'Ask, then the typed question, goes to the tapped lead and not the newest one',
    async run({ admin, as }) {
      const { first, second } = await twoLeads(admin, as);
      const p = await phone(admin, as, first);
      await p.tap(`lead:ask:${first.leadId}`);
      await p.text('What time should I come?');
      assert.deepEqual(await chat(admin, first.requestId), ['What time should I come?']);
      assert.deepEqual(await chat(admin, second.requestId), []);
    },
  },
  {
    name: 'a swipe-reply on the alert reaches that lead, before and after its chat has messages',
    async run({ admin, as }) {
      const { first, second, wamid } = await twoLeads(admin, as);
      const p = await phone(admin, as, first);
      await p.text('Is the gate open?', wamid);
      await p.text('I can come on Friday', wamid);
      assert.deepEqual(await chat(admin, first.requestId), ['Is the gate open?', 'I can come on Friday']);
      assert.deepEqual(await chat(admin, second.requestId), []);
    },
  },
  {
    name: 'typed text with two open leads and nothing to reply to asks which one; the pick sends it there',
    async run({ admin, as }) {
      const { first, second } = await twoLeads(admin, as);
      const p = await phone(admin, as, first);
      assert.match(await p.text('Which floor is it?'), /Which lead/);
      await p.tap(`lead:pick:${second.leadId}`);
      assert.deepEqual(await chat(admin, second.requestId), ['Which floor is it?']);
      assert.deepEqual(await chat(admin, first.requestId), []);
    },
  },
  {
    name: 'Quote opens the question for that lead',
    async run({ admin, as }) {
      const { first } = await twoLeads(admin, as);
      const p = await phone(admin, as, first);
      await p.tap(`lead:quote:${first.leadId}`);
      // Either the price question is open for this lead, or both quote types are offered with this lead's id.
      const sent = p.state.out.map((o) => `${o.payload?.body} ${JSON.stringify(o.payload?.buttons ?? '')}`).join(' ');
      assert.ok(p.state.pending?.payload.leadId === first.leadId || sent.includes(`lead:qtype:fixed:${first.leadId}`), sent);
    },
  },
  {
    name: 'the lead template Quote button (not a typed quote) asks Send quote or Inspection offer, and the old titles are gone from the deployed bundle',
    async run({ admin, as }) {
      const { first, wamid } = await twoLeads(admin, as);
      const quote = {
        options: async () => ({ status: 'ok', allow_fixed: true, allow_inspection: true, fee_min_minor: 500000, fee_max_minor: 1500000, fee_default_minor: 1000000 }),
        send: async () => ({ status: 'ok' }),
      };
      const p = await phone(admin, as, first, quote);
      await p.template('Quote', wamid);
      const [prompt] = p.state.out;
      assert.equal(prompt.payload.body, 'How do you want to quote this job?');
      assert.deepEqual(prompt.payload.buttons.map((b) => b.title), ['Send quote', 'Inspection offer']);
      assert.deepEqual(prompt.payload.buttons.map((b) => b.id), [`lead:qtype:fixed:${first.leadId}`, `lead:qtype:inspection:${first.leadId}`]);
      const { readFileSync } = await import('node:fs');
      const bundle = readFileSync(join(repo, 'supabase/functions/process-jobs/whatsapp-bundle.js'), 'utf8');
      assert.ok(!bundle.includes('title: "Fixed price"') && !bundle.includes('title: "Inspection first"'), 'the bundle that is deployed has the new titles');
      assert.ok(bundle.includes('Add items and a note'), 'the bundle that is deployed has the link');
    },
  },
  {
    name: 'a quote sent by WhatsApp (from the template Quote button, then Send quote, then the typed price) says "Quote sent" and adds the link to the lead page',
    async run({ admin, as }) {
      const { first, wamid } = await twoLeads(admin, as);
      const sent = [];
      const quote = {
        options: async () => ({ status: 'ok', allow_fixed: true, allow_inspection: true, fee_min_minor: 500000, fee_max_minor: 1500000, fee_default_minor: 1000000 }),
        send: async (input) => { sent.push(input); return { status: 'ok' }; },
      };
      const p = await phone(admin, as, first, quote);
      await p.template('Quote', wamid);
      await p.tap(`lead:qtype:fixed:${first.leadId}`);
      await p.text('145000, materials included, transport not, workmanship not, can start tomorrow');
      const body = p.state.out.map((o) => o.payload?.body).join(' | ');
      // Materials and transport are asked about only when the vendor did not say; here they did.
      const reply = p.state.out.find((o) => /Quote sent/.test(o.payload?.body ?? ''));
      assert.ok(reply, body);
      assert.match(reply.payload.body, /^Quote sent: ₦145,000\./);
      const link = p.state.out.find((o) => o.payload?.kind === 'cta_url');
      assert.ok(link, 'the link message follows');
      assert.equal(link.payload.displayText, 'Add items and a note');
      assert.equal(link.payload.url, `https://www.askalert.com/vendor/leads/?lead=${first.leadId}`);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].amountMinor, 14500000);
      assert.match(sent[0].breakdown.conditions, /workmanship/i, 'the terms the vendor typed travel with the quote');
    },
  },
  {
    name: "Decline declines that lead only; someone else's lead is not touched",
    async run({ admin, as }) {
      const { first, second } = await twoLeads(admin, as);
      const other = await world(admin, as);
      const p = await phone(admin, as, first);
      assert.match(await p.tap(`lead:decline:${first.leadId}`), /^Declined/);
      assert.equal(await leadStatus(admin, first.leadId), 'declined');
      assert.equal(await leadStatus(admin, second.leadId), 'sent');
      assert.match(await p.tap(`lead:decline:${other.leadId}`), /no longer open/);
      assert.equal(await leadStatus(admin, other.leadId), 'sent');
    },
  },
  {
    name: 'the closed-window alert carries a short code, not the internal reference',
    async run({ admin, as }) {
      const w = await world(admin, as);
      const [row] = (await admin.query(
        "insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued') returning payload",
        [w.identityId, `vendor-lead:${w.leadId}`, JSON.stringify({ kind: 'template', templateName: 'askalert_vendor_lead', leadId: w.leadId, templateValues: { lead_ref: `lead:${w.requestId}`, service: 'catering' } })],
      )).rows;
      assert.equal(row.payload.templateValues.lead_ref, 'L-' + w.leadId.replaceAll('-', '').slice(0, 6).toUpperCase());
      assert.equal(row.payload.templateValues.service, 'catering');
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
