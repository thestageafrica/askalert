import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { world, harness } from './144-moderator-whatsapp-path.mjs';

export const title = 'WhatsApp two-way relay: vendor and buyer, each on their own phone, with a fake WhatsApp';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";
const config = {
  phoneNumberId: 'PNID_P146', phoneHashSecret: 'p146', liveEnabled: true, replyMode: 'shadow', allowlist: [],
  inboundRatePerMinute: 1000, siteUrl: 'https://www.askalert.com', mediaDownload: false, pilotCaptureOverride: true,
};

/** The buyer's phone: same processor, their own identity, with an unfinished request draft. */
async function buyerPhone(admin, as, w) {
  const { processWhatsAppWebhookJob } = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/whatsapp-bundle.js')).href);
  const { createSupabaseWhatsAppStore } = await import(pathToFileURL(join(repo, 'supabase/functions/process-jobs/supabase-store.ts')).href);
  const rpc = async (fn, args) => {
    const keys = Object.keys(args);
    const res = await as({ role: 'service_role' }, (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k])));
    return { data: res.rows[0].r, error: null };
  };
  const real = createSupabaseWhatsAppStore({ rpc, from: () => { throw new Error('unused'); } }, () => {});
  const waId = `2348${Math.floor(10000000 + Math.random() * 89999999)}`;
  const identityId = randomUUID();
  await admin.query('insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())', [identityId, `+${waId}`, `p146-${identityId}`, w.buyer]);
  await admin.query('update public.requests set whatsapp_identity_id = $2 where id = $1', [w.requestId, identityId]);
  const identity = { id: identityId, phoneE164: `+${waId}`, userId: w.buyer, optedInAt: new Date().toISOString(), optedOutAt: null, lastInboundAt: new Date().toISOString(), blocked: false, unreachable: false, pilotCaptureOverride: true, linkOutSentAt: null, waProfileName: 'Buyer' };
  const state = { pending: null, out: [] };
  const draft = { step: 'details', draft: { categorySlug: 'home-care', items: [] }, schemaVersion: 1 };
  const store = {
    lockIdentity: async () => {}, unlockIdentity: async () => {},
    upsertIdentity: async () => ({ identity, created: false }), ensureBuyer: async () => w.buyer,
    recordConsent: async () => {}, setOptOut: async () => {}, setOptIn: async () => {},
    findOrCreateThread: async () => ({ id: randomUUID(), identityId, humanControlled: false }),
    setHumanControlled: async () => {}, notifyHumanHandoff: async () => {},
    insertInboundMessage: async () => ({ id: randomUUID(), inserted: true }), updateMessageBody: async () => {},
    markThreadInbound: async () => {}, markInboundVendorMode: async () => {},
    loadConversationState: async () => ({ session: draft, draft: draft.draft, schemaVersion: 1 }), saveConversationState: async () => {},
    enqueueOutbox: async (o) => { state.out.push(o); return { inserted: true }; },
    createRequestFromCapture: async () => null, persistCatalogGaps: async () => {}, recordStatusEvent: async () => true,
    bumpInboundRate: async () => ({ allowed: true, noticeNeeded: false }), markLinkOutSent: async () => {},
    loadPlanState: async () => null, markWebhookProcessed: async () => {}, log: () => {},
    getPendingAction: async () => state.pending,
    setPendingAction: async (_id, kind, payload) => { state.pending = { kind, payload }; },
    clearPendingAction: async () => { state.pending = null; },
    relayReply: real.relayReply, chatTitle: real.chatTitle, chatParty: real.chatParty,
  };
  const say = async (message) => {
    state.out.length = 0;
    const wamid = `wamid.p146.${randomUUID()}`;
    await processWhatsAppWebhookJob({
      config, store, eventIds: [`whatsapp:${wamid}`],
      payload: { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'PNID_P146', display_phone_number: '2348000000000' }, contacts: [{ wa_id: waId, profile: { name: 'Buyer' } }], messages: [{ from: waId, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] },
    });
    return state.out.map((o) => o.payload?.body ?? '').join(' | ');
  };
  const text = (body, context) => say({ type: 'text', text: { body }, ...(context ? { context: { id: context } } : {}) });
  const tap = (id) => say({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'Reply' } } });
  return { identityId, text, tap, state, draft };
}

const relayed = async (admin, identityId) =>
  (await admin.query("select id, payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'relay:%' order by created_at", [identityId])).rows;
const messages = async (admin, w) =>
  (await admin.query("select sender_role as r, body from public.messages where conversation_id = $1 and sender_role in ('buyer','vendor') order by seq", [w.conversationId])).rows;
const used = async (admin, userId) =>
  (await admin.query("select count(*)::int as n from public.usage_events where user_id = $1 and action = 'relay_message'", [userId])).rows[0].n;

/** Buyer Free has WhatsApp chat off (Prompt 97), so no relay reaches them. The journey needs a plan that has it; restored in cleanup. */
const buyerWhatsapp = (admin, on) => admin.query("update public.plan_versions set limits = jsonb_set(limits, '{whatsappEnabled}', $1::jsonb) where plan_id = 'plan_buyer_free'", [String(on)]);

export const tests = [
  {
    name: 'the manual journey: ask, buyer replies by typing, button and swipe, vendor follows up; drafts, refusals and stale buttons',
    async run({ admin, as }) {
      await buyerWhatsapp(admin, true);
      const w = await world(admin, as);
      await admin.query('update public.whatsapp_identities set last_inbound_at = now() where id = $1', [w.identityId]);
      await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [w.vendor.profileId, w.identityId]);
      const vendor = await harness(admin, as, w);
      const buyer = await buyerPhone(admin, as, w);
      const vendorText = async (body) => { vendor.state.out.length = 0; vendor.state.pending = null; await vendor.say({ type: 'text', text: { body } }); return vendor.state.out.map((o) => o.payload?.body ?? '').join(' | '); };

      // 1. Vendor taps Ask and types; the buyer gets it with a Reply button and a full link.
      const asked = await vendor.send('ask', 'What time should I come?');
      assert.equal(asked.delivered, true);
      let box = await relayed(admin, buyer.identityId);
      assert.equal(box.length, 1);
      assert.equal(box[0].payload.kind, 'interactive_buttons');
      assert.match(box[0].payload.body, /https:\/\/www\.askalert\.com\/app\/chat\/open\/\?id=/);
      assert.ok(!/lead:/.test(box[0].payload.body));
      const replyButton = box[0].payload.buttons[0].id;

      // 2. The vendor types again without tapping anything: it goes through, and they are told.
      // Before the buyer has answered, this goes by the lead; afterwards by the chat.
      assert.match(await vendorText("45,000 naira is my best price"), /^Sen(t|ding) to .+ for .+/);
      assert.deepEqual((await messages(admin, w)).at(-1), { r: 'vendor', body: '45,000 naira is my best price' });

      // 3. The buyer, with a request question open, just types: the draft keeps it. With no question open it reaches the vendor.
      assert.doesNotMatch(await buyer.text('Okay. That time works'), /^Sen(t|ding) to /);
      buyer.draft.step = 'done';
      assert.match(await buyer.text('Okay. That time works'), /^Sen(t|ding) to .+ for .+/);
      assert.deepEqual((await messages(admin, w)).at(-1), { r: 'buyer', body: 'Okay. That time works' });
      const toVendor = await relayed(admin, w.identityId);
      assert.ok(toVendor.length >= 1);
      assert.match(toVendor.at(-1).payload.body, /https:\/\/www\.askalert\.com\/vendor\/chat/);
      // The vendor can quote straight from the relayed message, after the back-and-forth, with no extra step.
      const vendorButtons = toVendor.at(-1).payload.buttons;
      assert.deepEqual(vendorButtons.map((b) => b.title), ['Reply', 'Send quote']);
      assert.equal(vendorButtons[0].id, 'relay:reply:' + w.conversationId);
      assert.equal(vendorButtons[1].id, 'lead:quote:' + w.leadId);
      assert.match(toVendor.at(-1).payload.body, /Tap Reply to answer, Send quote to quote, or open the chat:/);
      // The buyer's copy (step 1) has Reply only: no quote button for a buyer.
      assert.deepEqual(box[0].payload.buttons.map((b) => b.title), ['Reply']);
      // Same button id the lead alert uses, which the quote flow already handles (booking-inbound tests, scenario 149).
      const alert = (await admin.query("select payload from public.whatsapp_outbox where idempotency_key like 'vendor-lead:%' and payload->>'leadId' = $1 limit 1", [w.leadId])).rows[0];
      if (alert?.payload?.buttons) assert.ok(alert.payload.buttons.some((b) => b.id === vendorButtons[1].id));

      // 4. The vendor swipes to reply.
      await admin.query("update public.whatsapp_outbox set provider_wamid = 'wamid.swipe.1' where id = $1", [toVendor.at(-1).id]);
      vendor.state.out.length = 0;
      await vendor.say({ type: 'text', text: { body: 'See you then' }, context: { id: 'wamid.swipe.1' } });
      assert.deepEqual((await messages(admin, w)).at(-1), { r: 'vendor', body: 'See you then' });

      // 5. The Reply button, tapped twice (a duplicate), then one message.
      assert.match(await buyer.tap(replyButton), /Type your reply/);
      assert.match(await buyer.tap(replyButton), /Type your reply/);
      assert.match(await buyer.text('Thank you'), /^Sen(t|ding) to .+ for .+/);
      assert.equal((await messages(admin, w)).filter((m) => m.body === 'Thank you').length, 1);

      // 6. Refusals, both directions: neutral words, nothing stored, no allowance.
      for (const [who, send, userId] of [['buyer', (t) => buyer.text(t), w.buyer], ['vendor', vendorText, w.vendor.userId]]) {
        const count = (await messages(admin, w)).length;
        const allowance = await used(admin, userId);
        assert.equal(await send('Pay the rent to my account 0123456789'), COPY, who);
        assert.equal((await messages(admin, w)).length, count, who);
        assert.equal(await used(admin, userId), allowance, who);
      }

      // 7. A button for a chat that is not theirs, or gone.
      assert.match(await buyer.tap(`relay:reply:${randomUUID()}`), /Type your reply/);
      assert.equal(await buyer.text('Hello'), 'That chat is no longer open.');
    },
  },
  {
    name: 'migration 99 rolls back to a single Reply button and applies again',
    async run({ admin }) {
      const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');
      const has = async () => (await admin.query("select pg_get_functiondef('public.whatsapp_outbox_shape()'::regprocedure) like '%Send quote%' as h")).rows[0].h;
      assert.equal(await has(), true);
      await admin.query(read('rollbacks', '20261211000099_relay_send_quote_button.down.sql'));
      assert.equal(await has(), false);
      await admin.query(read('migrations', '20261211000099_relay_send_quote_button.sql'));
      assert.equal(await has(), true);
    },
  },
  {
    name: 'a vendor phone with nothing to reply to gets a short answer, never silence',
    async run({ admin, as }) {
      const w = await world(admin, as);
      // Linked as a vendor's alert phone only, the way alerts are sent, with no account on the number.
      await admin.query('update public.whatsapp_identities set user_id = null where id = $1', [w.identityId]);
      await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [w.vendor.profileId, w.identityId]);
      const vendor = await harness(admin, as, w);
      vendor.state.pending = null;
      await vendor.say({ type: 'text', text: { body: '45,000 naira is my best price' } });
      assert.match(vendor.state.out.map((o) => o.payload?.body ?? '').join(' '), /I did not send that to anyone/);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await buyerWhatsapp(admin, false);
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
