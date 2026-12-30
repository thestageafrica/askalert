import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assignHighRequestPlan, createVendor, signedIn } from '../helpers.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'WhatsApp replies without the Reply button: active chat, which-chat question, stale flows, never silent';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** A fresh Free buyer plan with nothing used, so the request gate lets the message through to the draft. */
const openPlan = (userId) => ({
  userId, audience: 'buyer', planId: 'plan_buyer_free', planVersion: 1, status: 'active',
  startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * 86400000).toISOString(),
  usage: { requests: 0, vendorContacts: 0, relayedMessages: 0, aiSuggestions: 0, whatsappMessages: 0, leadAlerts: 0, chatMessages: 0 },
  bonusLeadAlerts: 0,
});
const load = (rel) => import(pathToFileURL(join(repo, rel)).href);
const config = {
  phoneNumberId: 'PNID_P150', phoneHashSecret: 'p150', liveEnabled: true, replyMode: 'shadow', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://www.askalert.com', mediaDownload: false, pilotCaptureOverride: true,
};

/** One phone, run through process-job.ts (the deployed bundle) with every database call taken from supabase-store.ts. */
export async function phone(admin, as, who) {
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
  const rpc = async (fn, args = {}) => {
    const keys = Object.keys(args);
    try {
      const res = await service(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
      return { data: res.rows[0].r, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message, code: e.code } };
    }
  };
  const real = createSupabaseWhatsAppStore({ from: table, rpc }, () => {});
  const identity = {
    id: who.identityId, phoneE164: `+${who.waId}`, userId: who.userId, optedInAt: new Date().toISOString(), optedOutAt: null,
    lastInboundAt: new Date().toISOString(), blocked: Boolean(who.blocked), unreachable: false, pilotCaptureOverride: true, linkOutSentAt: null,
    waProfileName: 'P150', ...(who.identityState ? { identityState: who.identityState } : {}),
  };
  const state = { out: [], humanControlled: Boolean(who.humanControlled), rate: { allowed: true, noticeNeeded: false }, duplicate: false, relayThrows: false, handedBack: 0, swallow: false, draftAgeHours: 0, quoteLeads: [], holdExpired: false, expireCalls: [] };
  let draft = who.draft ? { step: who.draftStep ?? 'details', draft: { categorySlug: 'home-care', items: [] }, schemaVersion: 1, updatedAt: new Date().toISOString(), history: [], gaps: [], replyVersion: 1 } : null;
  const store = {
    lockIdentity: async () => {}, unlockIdentity: async () => {},
    upsertIdentity: async () => ({ identity, created: false }), ensureBuyer: async () => who.userId,
    recordConsent: async () => {}, setOptOut: async () => {}, setOptIn: async () => {},
    findOrCreateThread: async () => ({ id: who.threadId ?? (who.threadId = randomUUID()), identityId: who.identityId, humanControlled: state.humanControlled }),
    setHumanControlled: async (_id, on) => { if (!on) { state.handedBack += 1; state.humanControlled = false; } }, notifyHumanHandoff: async () => {},
    insertInboundMessage: async () => ({ id: randomUUID(), inserted: !state.duplicate }), updateMessageBody: async () => {},
    markThreadInbound: async () => {}, markInboundVendorMode: async () => {},
    loadConversationState: async () => (draft ? { session: draft, draft: draft.draft, schemaVersion: 1, updatedAt: new Date(Date.now() - state.draftAgeHours * 3600_000).toISOString() } : { session: null, draft: null, schemaVersion: 1 }),
    saveConversationState: async (input) => { draft = input.session; state.draftAgeHours = 0; },
    enqueueOutbox: async (o) => { state.out.push(o); return { inserted: !(state.swallow && !o.idempotencyKey.startsWith('fallback:')) }; },
    createRequestFromCapture: async () => null, persistCatalogGaps: async () => {}, recordStatusEvent: async () => true,
    bumpInboundRate: async () => state.rate, markLinkOutSent: async () => {},
    loadPlanState: async () => (who.planOpen ? openPlan(who.userId) : null), markWebhookProcessed: async () => {}, log: () => {},
    isVendorMessage: real.isVendorMessage, cancelRelay: real.cancelRelay,
    getPendingAction: real.getPendingAction, setPendingAction: real.setPendingAction, clearPendingAction: real.clearPendingAction,
    chatTitle: real.chatTitle, chatParty: real.chatParty, flowYields: real.flowYields, setActiveChat: real.setActiveChat, recordOutcome: real.recordOutcome,
    resolveLeadContext: real.resolveLeadContext, listOpenVendorLeads: real.listOpenVendorLeads,
    relayAskMessage: real.relayAskMessage, routeVendorInbound: real.routeVendorInbound,
    relayReply: (input) => (state.relayThrows ? Promise.reject(new Error('relay_rpc_failed')) : real.relayReply(input)),
    isRelayRefused: real.isRelayRefused, declineLead: real.declineLead,
    leadForWamid: real.leadForWamid, leadLabel: real.leadLabel, isVendorIdentity: real.isVendorIdentity,
    expireHumanHold: async (_thread, hours) => {
      state.expireCalls.push({ hours });
      if (!state.holdExpired || !state.humanControlled) return false;
      state.humanControlled = false;
      return true;
    },
    ...(who.quoteSpy
      ? {
          booking: {
            secret: 'p150', siteUrl: 'https://askalert.example', apply: async () => ({ status: 'error' }),
            quote: {
              options: async (_user, leadId) => { state.quoteLeads.push(leadId); return { status: 'ok', allow_fixed: true, allow_inspection: false, fee_min_minor: 0, fee_max_minor: 0, fee_default_minor: 0 }; },
              send: async () => ({ status: 'sent' }),
            },
          },
        }
      : {}),
  };
  const say = async (message) => {
    state.out.length = 0;
    const wamid = `wamid.p150.${randomUUID()}`;
    await processWhatsAppWebhookJob({
      config, store, eventIds: [`whatsapp:${wamid}`],
      payload: { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'PNID_P150', display_phone_number: '2348000000000' }, contacts: [{ wa_id: who.waId, profile: { name: 'P150' } }], messages: [{ from: who.waId, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] },
    });
    return state.out.map((o) => o.payload?.body ?? '').join(' | ');
  };
  return {
    state,
    session: () => draft,
    out: () => state.out,
    tap: (id) => say({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } }),
    pick: (id) => say({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: 'x' } } }),
    button: (text, context) => say({ type: 'button', button: { text, payload: text }, ...(context ? { context: { id: context } } : {}) }),
    text: (body, context) => say({ type: 'text', text: { body }, ...(context ? { context: { id: context } } : {}) }),
  };
}

/** A buyer and a vendor with a chat, both with an open WhatsApp window. Plan switch restored by the cleanup test. */
export async function pair(admin, as, existingVendor) {
  await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'true'::jsonb) where plan_id = 'plan_buyer_free'");
  const w = await world(admin, as);
  let vendorSide = { identityId: w.identityId, waId: w.waId, userId: w.vendor.userId, profileId: w.vendor.profileId };
  let conversationId = w.conversationId;
  if (existingVendor) {
    conversationId = (await as(signedIn(w.buyer), (c) => c.query('select public.conversation_ensure_buyer_vendor($1, $2) as r', [w.requestId, existingVendor.profileId]))).rows[0].r.conversation_id;
    vendorSide = existingVendor;
  } else {
    await admin.query('update public.whatsapp_identities set last_inbound_at = now() where id = $1', [w.identityId]);
    await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [w.vendor.profileId, w.identityId]);
  }
  const buyerWa = `2348${Math.floor(10000000 + Math.random() * 89999999)}`;
  const buyerIdentity = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())', [buyerIdentity, `+${buyerWa}`, `p150-${buyerIdentity}`, w.buyer]);
  await admin.query('update public.requests set whatsapp_identity_id = $2 where id = $1', [w.requestId, buyerIdentity]);
  return { ...w, conversationId, vendorSide, buyerSide: { identityId: buyerIdentity, waId: buyerWa, userId: w.buyer } };
}

export const say = (admin, as, conversationId, role, body) =>
  as({ role: 'service_role' }, (c) => c.query("select public.conversation_send($1, $2, 'in_app', $3) as r", [conversationId, body, role]));
export const msgs = async (admin, conversationId) =>
  (await admin.query("select sender_role as r, body from public.messages where conversation_id = $1 and sender_role in ('buyer','vendor') order by seq", [conversationId])).rows;
const outcomes = async (admin, identityId) =>
  (await admin.query('select outcome, route from public.whatsapp_inbound_outcomes where identity_id = $1 order by created_at, id', [identityId])).rows;
const SENT_BUYER = /^Sen(?:t|ding) to (the buyer|[^\n]+?) for .+/;
const SENT_VENDOR = /^Sen(?:t|ding) to (the vendor|[^\n]+?) for .+/;

export const tests = [
  {
    name: '1. a vendor types plain text after the buyer replied, with no button tap: it reaches the buyer and says Sent',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'buyer', 'Can you come on Friday?');
      const answer = await vendor.text('Yes, Friday works');
      assert.match(answer, SENT_BUYER);
      assert.deepEqual((await msgs(admin, p.conversationId)).at(-1), { r: 'vendor', body: 'Yes, Friday works' });
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'routed');
    },
  },
  {
    name: '2. after the one-shot Ask state was used, the next plain text still reaches the buyer',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await vendor.tap(`lead:ask:${p.leadId}`);
      assert.match(await vendor.text('What time should I come?'), SENT_BUYER);
      await say(admin, as, p.conversationId, 'buyer', 'Any time after 2');
      const answer = await vendor.text('I will be there at 3');
      assert.match(answer, SENT_BUYER);
      assert.deepEqual((await msgs(admin, p.conversationId)).map((m) => m.body), ['What time should I come?', 'Any time after 2', 'I will be there at 3']);
    },
  },
  {
    name: '3. tapping Reply and then typing reaches the buyer (the database accepts the pending step)',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'buyer', 'Hello?');
      assert.match(await vendor.tap(`relay:reply:${p.conversationId}`), /Type your reply/);
      const kept = (await admin.query('select kind from public.whatsapp_pending_actions where identity_id = $1', [p.vendorSide.identityId])).rows;
      assert.deepEqual(kept.map((r) => r.kind), ['relay_reply']);
      assert.match(await vendor.text('Hi, yes'), SENT_BUYER);
      assert.equal((await msgs(admin, p.conversationId)).at(-1).body, 'Hi, yes');
      // "menu" leaves the reply step instead of being sent as a message.
      await vendor.tap(`relay:reply:${p.conversationId}`);
      const before = (await msgs(admin, p.conversationId)).length;
      await vendor.text('menu');
      assert.equal((await msgs(admin, p.conversationId)).length, before);
      assert.equal((await admin.query('select 1 from public.whatsapp_pending_actions where identity_id = $1', [p.vendorSide.identityId])).rowCount, 0);
    },
  },
  {
    name: '4. the buyer types with a request question open: it answers the draft, never the vendor; a reply to the vendor message reaches them',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true, planOpen: true });
      await say(admin, as, p.conversationId, 'vendor', 'I can do 45,000 on Friday');
      const before = (await msgs(admin, p.conversationId)).length;
      assert.match(await buyer.text('Friday is fine'), /Please send a number, for example 3\./);
      assert.equal((await msgs(admin, p.conversationId)).length, before);
      await admin.query("update public.whatsapp_outbox set provider_wamid = $2 where identity_id = $1 and idempotency_key like 'relay:%'", [p.buyerSide.identityId, `wamid.v.${p.conversationId}`]);
      assert.match(await buyer.text('Friday is fine', `wamid.v.${p.conversationId}`), SENT_VENDOR);
      assert.deepEqual((await msgs(admin, p.conversationId)).at(-1), { r: 'buyer', body: 'Friday is fine' });
    },
  },
  {
    name: '5. two chats heard from within 30 minutes: asks which chat, holds the text 10 minutes, routes on the answer',
    async run({ admin, as }) {
      const first = await pair(admin, as);
      const second = await pair(admin, as, first.vendorSide);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair\"') where id = $1", [second.requestId]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Wedding photos\"') where id = $1", [first.requestId]);
      // Two buyers with the same first name: the request titles tell the chats apart.
      await admin.query("update public.profiles set display_name = 'Sam Obi' where id = any($1::uuid[])", [[first.buyer, second.buyer]]);
      const vendor = await phone(admin, as, first.vendorSide);
      await say(admin, as, first.conversationId, 'buyer', 'First chat question');
      await say(admin, as, second.conversationId, 'buyer', 'Second chat question');

      const asked = await vendor.text('Yes, I can');
      assert.match(asked, /^Which chat is this for\?/);
      const payload = vendor.out().at(-1).payload;
      assert.equal(payload.kind, 'interactive_buttons');
      assert.deepEqual(payload.buttons.map((b) => b.title).sort(), ['Generator repair', 'Wedding photos']);
      assert.ok(payload.buttons.every((b) => /^relay:pick:[0-9a-f-]{36}$/.test(b.id)));
      assert.ok(!JSON.stringify(payload).includes(first.vendorSide.waId));
      const ttl = Number((await admin.query("select extract(epoch from (expires_at - now())) / 60 as m from public.whatsapp_pending_actions where identity_id = $1", [first.vendorSide.identityId])).rows[0].m);
      assert.ok(ttl > 9 && ttl <= 10, `hold is ${ttl} minutes`);
      assert.equal((await msgs(admin, second.conversationId)).filter((m) => m.r === 'vendor').length, 0);

      const answer = await vendor.tap(`relay:pick:${second.conversationId}`);
      assert.match(answer, /^Sending to .+ for Generator repair/);
      assert.deepEqual((await msgs(admin, second.conversationId)).at(-1), { r: 'vendor', body: 'Yes, I can' });
      assert.equal((await msgs(admin, first.conversationId)).filter((m) => m.r === 'vendor').length, 0);

      // The pick is the active chat until another counterpart message arrives: the next plain text goes there, no question.
      assert.match(await vendor.text('See you'), /^Sending to .+ for Generator repair/);

      // The hold runs out after 10 minutes: the held text is not sent, and the vendor is told.
      await say(admin, as, first.conversationId, 'buyer', 'And us?');
      await say(admin, as, second.conversationId, 'buyer', 'And us too?');
      assert.match(await vendor.text('Another answer'), /^Which chat is this for\?/);
      await admin.query("update public.whatsapp_pending_actions set expires_at = now() - interval '1 minute' where identity_id = $1", [first.vendorSide.identityId]);
      const count = (await msgs(admin, first.conversationId)).length + (await msgs(admin, second.conversationId)).length;
      assert.match(await vendor.tap(`relay:pick:${first.conversationId}`), /expired/);
      assert.equal((await msgs(admin, first.conversationId)).length + (await msgs(admin, second.conversationId)).length, count);
    },
  },
  {
    name: '6. only the last message counts: a single chat goes straight even after hours; past 72 hours the vendor is told',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'buyer', 'Are you free?');
      await admin.query("update public.whatsapp_outbox set created_at = now() - interval '40 hours' where identity_id = $1 and idempotency_key like 'relay:%'", [p.vendorSide.identityId]);
      await admin.query("update public.whatsapp_active_chat set counterpart_at = now() - interval '40 hours' where identity_id = $1", [p.vendorSide.identityId]);
      assert.match(await vendor.text('Yes'), SENT_BUYER);
      await admin.query("update public.whatsapp_active_chat set counterpart_at = now() - interval '80 hours' where identity_id = $1", [p.vendorSide.identityId]);
      await admin.query("update public.whatsapp_outbox set created_at = now() - interval '80 hours' where identity_id = $1 and idempotency_key like 'relay:%'", [p.vendorSide.identityId]);
      await admin.query("update public.vendor_leads set status = 'declined' where id = $1", [p.leadId]);
      const before = (await msgs(admin, p.conversationId)).length;
      assert.match(await vendor.text('Hello again'), /I did not send that to anyone/);
      assert.equal((await msgs(admin, p.conversationId)).length, before);
    },
  },
  {
    name: '7. an unfinished vendor intake does not swallow a counterpart reply once its question is stale',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, { ...p.vendorSide, identityState: 'vendor_intake' });
      // The intake asked its question 20 minutes ago; the buyer wrote after that.
      await admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status, created_at) values ($1, $2, '{\"body\":\"What do you sell?\"}', 'sent', now() - interval '20 minutes')", [p.vendorSide.identityId, `intake:${randomUUID()}`]);
      await say(admin, as, p.conversationId, 'buyer', 'Is Friday ok?');
      assert.equal((await as({ role: 'service_role' }, (c) => c.query('select public.whatsapp_flow_yields($1) as y', [p.vendorSide.identityId]))).rows[0].y, true);
      assert.match(await vendor.text('Friday is ok'), SENT_BUYER);
      // A question asked a minute ago still holds the next text.
      await admin.query("update public.whatsapp_outbox set created_at = now() - interval '1 minute' where identity_id = $1 and idempotency_key like 'intake:%'", [p.vendorSide.identityId]);
      assert.equal((await as({ role: 'service_role' }, (c) => c.query('select public.whatsapp_flow_yields($1) as y', [p.vendorSide.identityId]))).rows[0].y, false);
    },
  },
  {
    name: '8. every inbound path answers or records an outcome: human-controlled, blocked, rate limit, duplicate, error, fallback',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, { ...p.vendorSide, humanControlled: true });
      await say(admin, as, p.conversationId, 'buyer', 'Hello');
      // A team member holds the support thread, but a chat with a buyer is human to human: it goes through.
      assert.match(await vendor.text('Hi there'), SENT_BUYER);
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'routed');
      // Nothing to route to: every message gets an answer with the next step, and an outcome.
      await admin.query("update public.whatsapp_active_chat set counterpart_at = now() - interval '80 hours' where identity_id = $1", [p.vendorSide.identityId]);
      await admin.query("update public.vendor_leads set status = 'declined' where id = $1", [p.leadId]);
      for (const word of ['Anyone?', 'Hello']) {
        assert.match(await vendor.text(word), /team is handling your support chat.*Send menu/);
        assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'human_handoff');
      }
      // "menu" always gets out: the thread is handed back and the assistant answers.
      assert.notEqual(await vendor.text('menu'), '');
      assert.equal(vendor.state.handedBack, 1);

      // Rate limit: one notice, then a recorded outcome each time.
      vendor.state.rate = { allowed: false, noticeNeeded: true };
      assert.match(await vendor.text('spam'), /./);
      vendor.state.rate = { allowed: false, noticeNeeded: false };
      assert.equal(await vendor.text('spam 2'), '');
      assert.deepEqual((await outcomes(admin, p.vendorSide.identityId)).slice(-2).map((o) => o.outcome), ['rate_limited', 'rate_limited']);
      vendor.state.rate = { allowed: true, noticeNeeded: false };

      // A repeated message: nothing sent, outcome recorded.
      vendor.state.duplicate = true;
      assert.equal(await vendor.text('again'), '');
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'duplicate');
      vendor.state.duplicate = false;

      // A system failure: the sender is told, the outcome is an error, and the job fails so it retries and dead-letters.
      vendor.state.relayThrows = true;
      await assert.rejects(() => vendor.text('Will this go?'), /relay_rpc_failed/);
      assert.match(vendor.out().map((o) => o.payload.body).join(' '), /Something went wrong on our side/);
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'error');
      vendor.state.relayThrows = false;

      // The fallback: a text that got no answer from any path gets "Sorry, I could not handle that message".
      vendor.state.swallow = true;
      assert.match(await vendor.text('Something nobody handles'), /Sorry, I could not handle that message\. Send menu to start again\./);
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'fallback');
      vendor.state.swallow = false;

      // A blocked number: one answer a day is queued, and the outcome is recorded.
      await admin.query('update public.whatsapp_identities set blocked = true where id = $1', [p.vendorSide.identityId]);
      const blocked = await phone(admin, as, { ...p.vendorSide, blocked: true });
      assert.match(await blocked.text('Hello?'), /cannot use AskAlert chat/);
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'blocked');
    },
  },
  {
    name: '9. a recipient with no open window: the message is saved in the app and the sender is told',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'buyer', 'Quote please');
      await admin.query("update public.whatsapp_identities set last_inbound_at = now() - interval '3 days' where id = $1", [p.buyerSide.identityId]);
      const answer = await vendor.text('Here is my quote');
      assert.match(answer, SENT_BUYER);
      assert.match(answer, /see it in the app chat/);
      assert.equal((await msgs(admin, p.conversationId)).at(-1).body, 'Here is my quote');
    },
  },
  {
    name: '10. a relayed message the outbox does not send tells the sender; sender notices are never metered; a dead letter alerts admins',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, p.vendorSide);
      await say(admin, as, p.conversationId, 'buyer', 'Hi');
      await vendor.text('Hello back');
      const sentMessage = (await admin.query("select id from public.messages where conversation_id = $1 and sender_role = 'vendor' and channel = 'whatsapp' order by seq desc limit 1", [p.conversationId])).rows[0];
      assert.ok(sentMessage, 'the vendor message is stored with channel whatsapp');
      const done = (await as({ role: 'service_role' }, (c) => c.query("select public.whatsapp_relay_skipped_notice($1, 'entitlement_blocked') as r", [`relay:${sentMessage.id}`]))).rows[0].r;
      assert.equal(done, true);
      const notice = (await admin.query("select payload->>'body' as body from public.whatsapp_outbox where idempotency_key = $1 and identity_id = $2", [`relay-skip:${sentMessage.id}`, p.vendorSide.identityId])).rows;
      assert.equal(notice.length, 1);
      assert.match(notice[0].body, /saved in the app chat/);

      // The worker's metering lets sender notices through even with no allowance left.
      const { createSupabaseOutboxStore } = await load('supabase/functions/process-jobs/outbox-store.ts');
      const store = createSupabaseOutboxStore({ from: () => { throw new Error('metering must not look anyone up'); }, rpc: async () => ({ data: null, error: null }) }, () => {});
      for (const key of ['relay-text:x', 'relay-reply-send:x', 'relay-pick-send:x', 'relay-ask:x', 'relay-skip:x', 'lead-swipe:x', 'fallback:x', 'error:x', 'human-wait:x']) {
        const metered = await store.consumeEntitlement({ identityId: randomUUID(), action: 'send_whatsapp_service', idempotencyKey: `outbox:${key}` });
        assert.equal(metered.blocked, false, key);
      }

      const alertsBefore = (await admin.query("select count(*)::int as n from public.admin_notifications where type = 'dead_letter_alert'")).rows[0].n;
      await as({ role: 'service_role' }, (c) => c.query("select public.dead_letter_askalert_job(1, '{\"message\":{\"type\":\"webhook_event\"}}'::jsonb, 'relay_rpc_failed', 5)"));
      const alerts = (await admin.query("select count(*)::int as n, bool_or(body like '%relay_rpc_failed%') as has_code from public.admin_notifications where type = 'dead_letter_alert'")).rows[0];
      assert.equal(alerts.n, alertsBefore + 1);
      assert.equal(alerts.has_code, true);
    },
  },
  {
    name: '11. the pending kinds the code sets are all accepted by the database',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      for (const kind of ['relay_reply', 'vendor_quote_input', 'relay_chat_pick', 'bank_input', 'booking_input']) {
        const r = await as({ role: 'service_role' }, (c) => c.query("select public.whatsapp_pending_set($1, $2, '{}'::jsonb, 5) as r", [p.vendorSide.identityId, kind]));
        assert.equal(r.rows[0].r.ok, true, kind);
      }
    },
  },
  {
    name: '12. Vendor Free: a typed message and a Reply tap reach the buyer inside the open window with the monthly chat allowance at zero',
    async run({ admin, as }) {
      // Without the welcome credit (migration 356), which would pay for a message past the allowance.
      const welcome = (await admin.query("select value_minor from public.price_settings where key = 'welcome_credit'")).rows[0].value_minor;
      const setWelcome = (value) => admin.query("update public.price_settings set value_minor = $1 where key = 'welcome_credit'", [value]);
      await setWelcome(0);
      const p = await pair(admin, as).finally(() => setWelcome(welcome));
      try {
      assert.equal(Number((await admin.query('select coalesce(sum(balance_minor), 0) as n from public.credit_wallets where user_id = $1', [p.vendorSide.userId])).rows[0].n), 0, 'the vendor has no credit');
      await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{chatMessages}', '0'::jsonb) where plan_id = 'plan_vendor_free'");
      const vendor = await phone(admin, as, p.vendorSide);
      const counted = async () => Number((await admin.query("select count(*)::int as n from public.usage_events where user_id = $1", [p.vendorSide.userId])).rows[0].n);
      const before = await counted();
      await say(admin, as, p.conversationId, 'buyer', 'Can you quote?');
      assert.match(await vendor.text('Yes, 40,000 for the job'), SENT_BUYER);
      assert.match(await vendor.tap(`relay:reply:${p.conversationId}`), /Type your reply/);
      assert.match(await vendor.text('Starting Monday'), SENT_BUYER);
      assert.deepEqual((await msgs(admin, p.conversationId)).filter((m) => m.r === 'vendor').map((m) => m.body), ['Yes, 40,000 for the job', 'Starting Monday']);
      assert.equal(await counted(), before, 'nothing was counted against the vendor');
      // The buyer's WhatsApp reply to that vendor is delivered to the vendor's WhatsApp too, not held back by the allowance.
      const buyer = await phone(admin, as, p.buyerSide);
      assert.match(await buyer.text('Great, thanks'), SENT_VENDOR);
      const toVendor = (await admin.query("select status from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'relay:%' order by created_at desc limit 1", [p.vendorSide.identityId])).rows[0];
      assert.equal(toVendor.status, 'queued');
      // The same vendor typing in the app, with no allowance, is still stopped: the in-app limit stands.
      await assert.rejects(() => say(admin, as, p.conversationId, 'vendor', 'in the app'), /plan_limit_reached/);
      } finally {
        await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{chatMessages}', '60'::jsonb) where plan_id = 'plan_vendor_free'");
      }
    },
  },
  {
    name: '13. a buyer draft: keeps typed text from a vendor, offers to continue once old, other text gets "unfinished request", not the date error',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      await assignHighRequestPlan(admin, p.buyer);
      // Draft open at its last step, nothing waiting from a vendor.
      const buyer = await phone(admin, as, { ...p.buyerSide, planOpen: true, draft: true, draftStep: 'confirm' });
      assert.equal(await buyer.text('Hi'), 'You have an unfinished request. Reply Continue, Cancel or Menu.');
      assert.ok(!/date is in the past/.test(buyer.out().map((o) => o.payload.body).join(' ')));
      assert.equal(await buyer.text('Okay'), 'You have an unfinished request. Reply Continue, Cancel or Menu.');
      assert.notEqual(await buyer.text('Continue'), 'You have an unfinished request. Reply Continue, Cancel or Menu.');
      // A vendor message is waiting: the draft still keeps the typed text.
      await say(admin, as, p.conversationId, 'vendor', 'I can come Friday');
      assert.doesNotMatch(await buyer.text('Friday is fine'), SENT_VENDOR);
      // 24 hours without touching it: the draft is gone and does not take the message (no "unfinished request" either).
      const old = await phone(admin, as, { ...p.buyerSide, planOpen: true, draft: true, draftStep: 'confirm' });
      await admin.query("update public.whatsapp_active_chat set counterpart_at = now() - interval '100 hours' where identity_id = $1", [p.buyerSide.identityId]);
      old.state.draftAgeHours = 30;
      const answer = await old.text('Hi');
      assert.equal(answer, 'Continue your request? What you told us is saved.');
    },
  },
  {
    name: '14. no inbound path ends with neither a visible answer nor an outcome row',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      await assignHighRequestPlan(admin, p.buyer);
      const vendor = await phone(admin, as, p.vendorSide);
      const buyer = await phone(admin, as, { ...p.buyerSide, planOpen: true, draft: true, draftStep: 'confirm' });
      await say(admin, as, p.conversationId, 'buyer', 'Hello');
      await say(admin, as, p.conversationId, 'vendor', 'Hi');
      const stranger = randomUUID();
      const probes = [
        ['vendor', (ph) => ph.text('Hi')],
        ['vendor', (ph) => ph.text('menu')],
        ['vendor', (ph) => ph.text('help')],
        ['vendor', (ph) => ph.tap(`relay:reply:${stranger}`)],
        ['vendor', (ph) => ph.text('Hello after a closed chat')],
        ['vendor', (ph) => ph.pick(`relay:pick:${stranger}`)],
        ['vendor', (ph) => ph.tap('some:unknown:button')],
        ['vendor', (ph) => ph.tap(`lead:decline:${p.leadId}`)],
        ['vendor', (ph) => ph.text('Pay me on 0123456789')],
        ['buyer', (ph) => ph.text('Hi')],
        ['buyer', (ph) => ph.text('menu')],
        ['buyer', (ph) => ph.tap('some:unknown:button')],
        ['buyer', (ph) => ph.text('cancel')],
      ];
      for (const [who, send] of probes) {
        const ph = who === 'vendor' ? vendor : buyer;
        const identityId = who === 'vendor' ? p.vendorSide.identityId : p.buyerSide.identityId;
        const before = (await outcomes(admin, identityId)).length;
        const answer = await send(ph);
        const after = await outcomes(admin, identityId);
        assert.equal(after.length, before + 1, `${who}: one outcome row for every inbound message`);
        const quietOnPurpose = ['duplicate', 'rate_limited', 'blocked'].includes(after.at(-1).outcome);
        assert.ok(answer.length > 0 || quietOnPurpose, `${who}: no answer and no reason (${after.at(-1).outcome})`);
      }
    },
  },
  {
    name: '15. a buyer with two vendors on one request, both heard from within 30 minutes: the question names the vendors, the answer routes, the confirmation names the vendor',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const second = await createVendor(admin, as, { status: 'approved' });
      const secondConversation = (await as(signedIn(p.buyer), (c) => c.query('select public.conversation_ensure_buyer_vendor($1, $2) as r', [p.requestId, second.profileId]))).rows[0].r.conversation_id;
      await admin.query("update public.vendor_profiles set business_name = 'Acme Repairs' where id = $1", [p.vendor.profileId]);
      await admin.query("update public.vendor_profiles set business_name = 'Bolt Electric' where id = $1", [second.profileId]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair\"') where id = $1", [p.requestId]);
      const buyer = await phone(admin, as, p.buyerSide);
      await say(admin, as, p.conversationId, 'vendor', 'Acme here, I can come Friday');
      await say(admin, as, secondConversation, 'vendor', 'Bolt here, I can come Thursday');

      const asked = await buyer.text('Thursday works');
      assert.match(asked, /^Which chat is this for\?/);
      assert.match(asked, /Acme Repairs, Generator repair/);
      assert.match(asked, /Bolt Electric, Generator repair/);
      const payload = buyer.out().at(-1).payload;
      assert.deepEqual(payload.buttons.map((b) => b.title).sort(), ['Acme Repairs', 'Bolt Electric']);
      assert.ok(!/\+?234\d{8,}/.test(JSON.stringify(payload)), 'no phone number in the question');

      const answer = await buyer.tap(`relay:pick:${secondConversation}`);
      assert.match(answer, /^Sen(t|ding) to Bolt Electric for Generator repair/);
      assert.deepEqual((await msgs(admin, secondConversation)).filter((m) => m.r === 'buyer').map((m) => m.body), ['Thursday works']);
      assert.equal((await msgs(admin, p.conversationId)).filter((m) => m.r === 'buyer').length, 0);
    },
  },
  {
    name: '16. a vendor with two buyers on similar titles: the question names the buyers by first name, the confirmation names the buyer',
    async run({ admin, as }) {
      const first = await pair(admin, as);
      const second = await pair(admin, as, first.vendorSide);
      await admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [first.buyer]);
      await admin.query("update public.profiles set display_name = 'Tunde Bello' where id = $1", [second.buyer]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair\"') where id = $1", [first.requestId]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair in Lekki\"') where id = $1", [second.requestId]);
      const vendor = await phone(admin, as, first.vendorSide);
      await say(admin, as, first.conversationId, 'buyer', 'Ada here');
      await say(admin, as, second.conversationId, 'buyer', 'Tunde here');

      const asked = await vendor.text('Yes, I can come');
      assert.match(asked, /^Which chat is this for\?/);
      assert.match(asked, /Ada, Generator repair/);
      assert.match(asked, /Tunde, Generator repair in Lekki/);
      assert.deepEqual(vendor.out().at(-1).payload.buttons.map((b) => b.title).sort(), ['Ada', 'Tunde']);
      assert.ok(!/Obi|Bello|\+?234\d{8,}/.test(JSON.stringify(vendor.out().at(-1).payload)), 'first names only, no phone numbers');

      const answer = await vendor.tap(`relay:pick:${second.conversationId}`);
      assert.match(answer, /^Sending to Tunde for Generator repair in Lekki/);
      assert.deepEqual((await msgs(admin, second.conversationId)).filter((m) => m.r === 'vendor').map((m) => m.body), ['Yes, I can come']);
      assert.equal((await msgs(admin, first.conversationId)).filter((m) => m.r === 'vendor').length, 0);
    },
  },
  {
    name: '17. swipe-reply to one of two active chats goes to that chat with no question',
    async run({ admin, as }) {
      const first = await pair(admin, as);
      const second = await pair(admin, as, first.vendorSide);
      await admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [first.buyer]);
      await admin.query("update public.profiles set display_name = 'Tunde Bello' where id = $1", [second.buyer]);
      const vendor = await phone(admin, as, first.vendorSide);
      await say(admin, as, first.conversationId, 'buyer', 'Ada here');
      await say(admin, as, second.conversationId, 'buyer', 'Tunde here');
      await admin.query("update public.whatsapp_outbox set provider_wamid = 'wamid.p150.swipe' where identity_id = $1 and payload->>'conversationId' = $2", [first.vendorSide.identityId, first.conversationId]);

      const answer = await vendor.text('Friday is fine', 'wamid.p150.swipe');
      assert.match(answer, /^Sending to Ada for /);
      assert.deepEqual((await msgs(admin, first.conversationId)).filter((m) => m.r === 'vendor').map((m) => m.body), ['Friday is fine']);
      assert.equal((await msgs(admin, second.conversationId)).filter((m) => m.r === 'vendor').length, 0);
      assert.ok(!vendor.out().some((o) => /Which chat/.test(JSON.stringify(o.payload))), 'no question was asked');
    },
  },
  {
    name: '18. a relayed message says what it is: Message from, Question from only for Ask, Reply from only when it answers a question',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      await admin.query("update public.vendor_profiles set business_name = 'Acme Repairs' where id = $1", [p.vendor.profileId]);
      await admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [p.buyer]);
      const lastBody = async (identityId) =>
        (await admin.query("select payload->>'body' as b from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'relay:%' order by created_at desc limit 1", [identityId])).rows[0].b;
      const heading = (body) => body.split('\n')[0];

      // An ordinary vendor message to the buyer is a message, not a question.
      await say(admin, as, p.conversationId, 'vendor', 'I can come on Friday');
      assert.equal(heading(await lastBody(p.buyerSide.identityId)), 'Message from Acme Repairs:');
      // A buyer's plain reply to that is a message too, with the first name only.
      await say(admin, as, p.conversationId, 'buyer', 'Friday is good');
      assert.equal(heading(await lastBody(p.vendorSide.identityId)), 'Message from Ada:');

      // The Ask flow is a question, and the answer to it is a reply.
      await as({ role: 'service_role' }, (c) => c.query("select public.service_relay_ask_message($1, $2, 'What time on Friday?', 'vendor', 'whatsapp') as r", [p.requestId, p.vendor.profileId]));
      assert.equal(heading(await lastBody(p.buyerSide.identityId)), 'Question from Acme Repairs:');
      await say(admin, as, p.conversationId, 'buyer', 'Ten in the morning');
      assert.equal(heading(await lastBody(p.vendorSide.identityId)), 'Reply from Ada:');
      // Once the vendor writes something ordinary, the next buyer message is a message again.
      await say(admin, as, p.conversationId, 'vendor', 'Noted');
      await say(admin, as, p.conversationId, 'buyer', 'Thanks');
      assert.equal(heading(await lastBody(p.vendorSide.identityId)), 'Message from Ada:');
      // A buyer who asks through the Ask flow sends a question.
      await as({ role: 'service_role' }, (c) => c.query("select public.service_relay_ask_message($1, $2, 'Do you bring tools?', 'buyer', 'whatsapp') as r", [p.requestId, p.vendor.profileId]));
      assert.equal(heading(await lastBody(p.vendorSide.identityId)), 'Question from Ada:');
      // The rest of the message is untouched: the text, then the Reply button and the link.
      const full = await lastBody(p.vendorSide.identityId);
      assert.match(full, /Do you bring tools\?/);
      assert.match(full, /https:\/\/www\.askalert\.com\/vendor\/chat\/open\/\?id=/);
    },
  },
  {
    name: '19. typed "quote" alone is a command, never relayed; a sentence with the word is relayed; Quote, rate card, Decline and Ask route to the right lead',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, { ...p.vendorSide, quoteSpy: true });
      const quoted = () => vendor.state.quoteLeads;
      const buyerMessages = async () => (await msgs(admin, p.conversationId)).filter((m) => m.r === 'vendor').length;
      await say(admin, as, p.conversationId, 'buyer', 'Can you quote?');

      // One open lead: "quote" opens the quote steps for it. Nothing reaches the buyer.
      assert.match(await vendor.text('quote'), /Reply with your price/);
      assert.deepEqual(quoted(), [p.leadId]);
      assert.match(await vendor.text('  QUOTE '), /Reply with your price/);
      assert.equal(await buyerMessages(), 0, 'the command was not relayed');
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'answered');
      // The quote steps are open, so the next typed message would be read as the price: close them to test plain relaying.
      await admin.query('delete from public.whatsapp_pending_actions where identity_id = $1', [p.vendorSide.identityId]);
      // A sentence that holds the word is a message to the buyer.
      assert.match(await vendor.text('I will send the quote tomorrow'), SENT_BUYER);
      assert.deepEqual((await msgs(admin, p.conversationId)).filter((m) => m.r === 'vendor').map((m) => m.body), ['I will send the quote tomorrow']);
      // The same for the other command words: alone they are commands, inside a sentence they are messages.
      assert.match(await vendor.text('Please send me the menu'), SENT_BUYER);
      assert.match(await vendor.text('I need help with the address'), SENT_BUYER);
      assert.equal(await buyerMessages(), 3);
      assert.doesNotMatch(await vendor.text('menu'), /Sen(t|ding) to/);
      assert.match(await vendor.text('help'), /AskAlert on WhatsApp/);
      assert.equal(await buyerMessages(), 3, 'menu and help were not relayed');

      // Two open leads: it asks which, with the buyer first name and the request title.
      const second = await pair(admin, as, p.vendorSide);
      await admin.query("update public.profiles set display_name = 'Ada Obi' where id = $1", [p.buyer]);
      await admin.query("update public.profiles set display_name = 'Tunde Bello' where id = $1", [second.buyer]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Generator repair\"') where id = $1", [p.requestId]);
      await admin.query("update public.requests set need_payload = jsonb_set(need_payload, '{title}', '\"Wedding photos\"') where id = $1", [second.requestId]);
      const second_lead = (await admin.query(
        `insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
         values (null, $1, $2, null, $3, 'sent', '{"summary":"p150"}'::jsonb, timezone('utc', now()) + interval '24 hours') returning id`,
        [second.requestId, p.vendor.profileId, `lead:p150:${randomUUID().slice(0, 8)}`])).rows[0].id;
      vendor.state.quoteLeads.length = 0;
      const asked = await vendor.text('quote');
      assert.match(asked, /^Which lead is this for\?/);
      assert.match(asked, /Ada, Generator repair/);
      assert.match(asked, /Tunde, Wedding photos/);
      assert.ok(!/Obi|Bello/.test(JSON.stringify(vendor.out().at(-1).payload)));
      assert.deepEqual(vendor.out().at(-1).payload.buttons.map((b) => b.title).sort(), ['Ada', 'Tunde']);
      assert.match(await vendor.tap(`lead:pick:${second_lead}`), /Reply with your price/);
      assert.deepEqual(quoted(), [second_lead]);

      // The buttons. A Quote button scoped to a lead goes to that lead.
      vendor.state.quoteLeads.length = 0;
      await vendor.tap(`lead:quote:${p.leadId}`);
      assert.deepEqual(quoted(), [p.leadId]);
      // The closed-window alert's quick replies name no lead: the alert they answer says which.
      const alert = async (leadId, wamid) => admin.query(
        "insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status, provider_wamid) values ($1, $2, $3::jsonb, 'sent', $4)",
        [p.vendorSide.identityId, `vendor-lead:${randomUUID()}`, JSON.stringify({ channel: 'whatsapp', kind: 'template', leadId }), wamid]);
      await alert(second_lead, 'wamid.p150.alert2');
      await alert(p.leadId, 'wamid.p150.alert1');
      vendor.state.quoteLeads.length = 0;
      await vendor.button('Quote', 'wamid.p150.alert2');
      assert.deepEqual(quoted(), [second_lead]);
      // "Use my rate card": rate-card quotes are not available on WhatsApp, so it says so and opens the normal quote.
      vendor.state.quoteLeads.length = 0;
      const rate = await vendor.button('Use my rate card', 'wamid.p150.alert1');
      assert.match(rate, /rate card are not available on WhatsApp yet/);
      assert.match(rate, /Reply with your price/);
      assert.deepEqual(quoted(), [p.leadId]);
      // Ask goes to the lead it names.
      await vendor.tap(`lead:ask:${second_lead}`);
      const pending = (await admin.query("select payload->>'leadId' as lead from public.whatsapp_pending_actions where identity_id = $1 and kind = 'vendor_ask_prompt'", [p.vendorSide.identityId])).rows[0];
      assert.equal(pending.lead, second_lead);
      // Decline from the alert declines the lead the alert was about, and only that one.
      await vendor.button('Decline', 'wamid.p150.alert2');
      const status = async (id) => (await admin.query('select status from public.vendor_leads where id = $1', [id])).rows[0].status;
      assert.equal(await status(second_lead), 'declined');
      assert.notEqual(await status(p.leadId), 'declined');

      // One lead left, then none.
      vendor.state.quoteLeads.length = 0;
      assert.match(await vendor.text('quote'), /Reply with your price/);
      assert.deepEqual(quoted(), [p.leadId]);
      await admin.query("update public.vendor_leads set status = 'declined' where vendor_profile_id = $1", [p.vendor.profileId]);
      assert.match(await vendor.text('quote'), /There is no open lead to quote\. When a new lead arrives, tap Quote on it\./);
      assert.equal(await buyerMessages(), 3);
      // A buyer who types the word is just talking.
      const buyer = await phone(admin, as, p.buyerSide);
      assert.match(await buyer.text('quote'), SENT_VENDOR);
    },
  },
  {
    name: '20. a hold for the team ends on its own with one notice; help is built from the real keywords for each role',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      await assignHighRequestPlan(admin, p.buyer);
      // Held, and the 12 hours have passed: one notice, then the message is answered as normal.
      const held = await phone(admin, as, { ...p.buyerSide, planOpen: true, humanControlled: true });
      held.state.holdExpired = true;
      const first = await held.text('Hello there');
      assert.match(first, /Support chat closed\. Send menu to continue\./);
      assert.doesNotMatch(first, /member of the AskAlert team/);
      assert.equal(held.state.expireCalls.at(-1).hours, 12);
      assert.doesNotMatch(await held.text('Hello again'), /Support chat closed/);
      // Held and still inside the 12 hours: the team message stands, and nothing is closed.
      const still = await phone(admin, as, { ...p.buyerSide, planOpen: true, humanControlled: true });
      assert.match(await still.text('Hello there'), /member of the AskAlert team is handling your support chat/);
      assert.doesNotMatch(still.out().map((o) => o.payload.body).join(' '), /Support chat closed/);

      // help, for a buyer and for a vendor.
      const buyerHelp = await (await phone(admin, as, p.buyerSide)).text('help');
      for (const word of ['Answer a vendor', 'swipe-reply', 'MENU', 'CONTINUE or CANCEL', 'RESTART', 'SUPPORT (or HUMAN, AGENT)', 'STOP / START']) assert.ok(buyerHelp.includes(word), word);
      assert.ok(!buyerHelp.includes('Quote, Ask or Decline'));
      const vendorHelp = await (await phone(admin, as, p.vendorSide)).text('help');
      for (const word of ['Answer a buyer', 'swipe-reply', 'Quote, Ask or Decline', 'MENU', 'SUPPORT (or HUMAN, AGENT)']) assert.ok(vendorHelp.includes(word), word);
      assert.ok(!vendorHelp.includes('Answer a vendor'));
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'false'::jsonb) where plan_id = 'plan_buyer_free'");
      await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{chatMessages}', '60'::jsonb) where plan_id = 'plan_vendor_free'");
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
