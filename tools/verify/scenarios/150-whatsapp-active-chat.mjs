import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { signedIn } from '../helpers.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'WhatsApp replies without the Reply button: active chat, which-chat question, stale flows, never silent';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const load = (rel) => import(pathToFileURL(join(repo, rel)).href);
const config = {
  phoneNumberId: 'PNID_P150', phoneHashSecret: 'p150', liveEnabled: true, replyMode: 'shadow', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://www.askalert.com', mediaDownload: false, pilotCaptureOverride: true,
};

/** One phone, run through process-job.ts (the deployed bundle) with every database call taken from supabase-store.ts. */
async function phone(admin, as, who) {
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
    lastInboundAt: new Date().toISOString(), blocked: false, unreachable: false, pilotCaptureOverride: true, linkOutSentAt: null,
    waProfileName: 'P150', ...(who.identityState ? { identityState: who.identityState } : {}),
  };
  const state = { out: [], humanControlled: Boolean(who.humanControlled), rate: { allowed: true, noticeNeeded: false }, duplicate: false, relayThrows: false };
  const draft = who.draft ? { step: 'details', draft: { categorySlug: 'home-care', items: [] }, schemaVersion: 1 } : null;
  const store = {
    lockIdentity: async () => {}, unlockIdentity: async () => {},
    upsertIdentity: async () => ({ identity, created: false }), ensureBuyer: async () => who.userId,
    recordConsent: async () => {}, setOptOut: async () => {}, setOptIn: async () => {},
    findOrCreateThread: async () => ({ id: who.threadId ?? (who.threadId = randomUUID()), identityId: who.identityId, humanControlled: state.humanControlled }),
    setHumanControlled: async () => {}, notifyHumanHandoff: async () => {},
    insertInboundMessage: async () => ({ id: randomUUID(), inserted: !state.duplicate }), updateMessageBody: async () => {},
    markThreadInbound: async () => {}, markInboundVendorMode: async () => {},
    loadConversationState: async () => (draft ? { session: draft, draft: draft.draft, schemaVersion: 1 } : { session: null, draft: null, schemaVersion: 1 }),
    saveConversationState: async () => {},
    enqueueOutbox: async (o) => { state.out.push(o); return { inserted: true }; },
    createRequestFromCapture: async () => null, persistCatalogGaps: async () => {}, recordStatusEvent: async () => true,
    bumpInboundRate: async () => state.rate, markLinkOutSent: async () => {},
    loadPlanState: async () => null, markWebhookProcessed: async () => {}, log: () => {},
    getPendingAction: real.getPendingAction, setPendingAction: real.setPendingAction, clearPendingAction: real.clearPendingAction,
    flowYields: real.flowYields, setActiveChat: real.setActiveChat, recordOutcome: real.recordOutcome,
    resolveLeadContext: real.resolveLeadContext, listOpenVendorLeads: real.listOpenVendorLeads,
    relayAskMessage: real.relayAskMessage, routeVendorInbound: real.routeVendorInbound,
    relayReply: (input) => (state.relayThrows ? Promise.reject(new Error('relay_rpc_failed')) : real.relayReply(input)),
    isRelayRefused: real.isRelayRefused, declineLead: real.declineLead,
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
    out: () => state.out,
    tap: (id) => say({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } }),
    pick: (id) => say({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: 'x' } } }),
    text: (body, context) => say({ type: 'text', text: { body }, ...(context ? { context: { id: context } } : {}) }),
  };
}

/** A buyer and a vendor with a chat, both with an open WhatsApp window. Plan switch restored by the cleanup test. */
async function pair(admin, as, existingVendor) {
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

const say = (admin, as, conversationId, role, body) =>
  as({ role: 'service_role' }, (c) => c.query("select public.conversation_send($1, $2, 'in_app', $3) as r", [conversationId, body, role]));
const msgs = async (admin, conversationId) =>
  (await admin.query("select sender_role as r, body from public.messages where conversation_id = $1 and sender_role in ('buyer','vendor') order by seq", [conversationId])).rows;
const outcomes = async (admin, identityId) =>
  (await admin.query('select outcome, route from public.whatsapp_inbound_outcomes where identity_id = $1 order by created_at, id', [identityId])).rows;
const SENT_BUYER = /^Sent to the buyer for .+ ✓/;
const SENT_VENDOR = /^Sent to the vendor for .+ ✓/;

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
      assert.match(await vendor.text('What time should I come?'), /Question sent to the buyer/);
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
    name: '4. the buyer types without a button, with a request draft open: it reaches the vendor, not the draft',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const buyer = await phone(admin, as, { ...p.buyerSide, draft: true });
      await say(admin, as, p.conversationId, 'vendor', 'I can do 45,000 on Friday');
      const answer = await buyer.text('Friday is fine');
      assert.match(answer, SENT_VENDOR);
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
      const vendor = await phone(admin, as, first.vendorSide);
      await say(admin, as, first.conversationId, 'buyer', 'First chat question');
      await say(admin, as, second.conversationId, 'buyer', 'Second chat question');

      const asked = await vendor.text('Yes, I can');
      assert.equal(asked, 'Which chat is this for?');
      const payload = vendor.out().at(-1).payload;
      assert.equal(payload.kind, 'interactive_buttons');
      assert.deepEqual(payload.buttons.map((b) => b.title).sort(), ['Generator repair', 'Wedding photos']);
      assert.ok(payload.buttons.every((b) => /^relay:pick:[0-9a-f-]{36}$/.test(b.id)));
      assert.ok(!JSON.stringify(payload).includes(first.vendorSide.waId));
      const ttl = Number((await admin.query("select extract(epoch from (expires_at - now())) / 60 as m from public.whatsapp_pending_actions where identity_id = $1", [first.vendorSide.identityId])).rows[0].m);
      assert.ok(ttl > 9 && ttl <= 10, `hold is ${ttl} minutes`);
      assert.equal((await msgs(admin, second.conversationId)).filter((m) => m.r === 'vendor').length, 0);

      const answer = await vendor.tap(`relay:pick:${second.conversationId}`);
      assert.match(answer, /^Sent to the buyer for Generator repair ✓/);
      assert.deepEqual((await msgs(admin, second.conversationId)).at(-1), { r: 'vendor', body: 'Yes, I can' });
      assert.equal((await msgs(admin, first.conversationId)).filter((m) => m.r === 'vendor').length, 0);

      // The pick is the active chat until another counterpart message arrives: the next plain text goes there, no question.
      assert.match(await vendor.text('See you'), /^Sent to the buyer for Generator repair ✓/);

      // The hold runs out after 10 minutes: the held text is not sent, and the vendor is told.
      await say(admin, as, first.conversationId, 'buyer', 'And us?');
      await say(admin, as, second.conversationId, 'buyer', 'And us too?');
      assert.equal(await vendor.text('Another answer'), 'Which chat is this for?');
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
    name: '8. every inbound path answers or records an outcome: human-controlled, rate limit, duplicate, error',
    async run({ admin, as }) {
      const p = await pair(admin, as);
      const vendor = await phone(admin, as, { ...p.vendorSide, humanControlled: true });
      await say(admin, as, p.conversationId, 'buyer', 'Hello');
      // Human-controlled: a short answer (once an hour), and the outcome is recorded. Not the old silent skip.
      assert.match(await vendor.text('Hi there'), /member of the AskAlert team/);
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'human_handoff');
      const waitKey = vendor.out().at(-1).idempotencyKey;
      await vendor.text('Anyone?');
      assert.equal(vendor.out().at(-1).idempotencyKey, waitKey, 'one notice an hour: the same key, so the outbox keeps one');
      assert.equal((await outcomes(admin, p.vendorSide.identityId)).at(-1).outcome, 'human_handoff');
      // A swipe on a relayed message still goes through.
      await admin.query("update public.whatsapp_outbox set provider_wamid = 'wamid.p150.swipe' where identity_id = $1 and idempotency_key like 'relay:%'", [p.vendorSide.identityId]);
      assert.match(await vendor.text('Swiped answer', 'wamid.p150.swipe'), SENT_BUYER);

      // Rate limit: one notice, then a recorded outcome each time.
      vendor.state.humanControlled = false;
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
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', 'false'::jsonb) where plan_id = 'plan_buyer_free'");
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
