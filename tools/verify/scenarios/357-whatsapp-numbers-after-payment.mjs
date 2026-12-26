import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { asUser } from '../p24x-fixtures.mjs';
import { makeChat } from '../p23x-fixtures.mjs';

export const title = 'WhatsApp: phone numbers pass in a paid, active booking chat only, by the same database rule as the app';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const load = (file) => import(pathToFileURL(join(repo, 'supabase/functions/process-jobs', file)).href);
const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const NAME = '20261211000294_after_payment_wording_and_whatsapp_phones';
const NUMBERS = ['0803 123 4567', '0803-123-4567', '(0803) 123 4567', '+234 803 123 4567'];
const OTHERS = 'ada@example.com IG: chidi_fix https://example.org/me';

const service = (as) => ({
  rpc: async (fn, args = {}) => {
    const keys = Object.keys(args);
    const res = await as({ role: 'service_role' }, (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k])));
    return { data: res.rows[0].r, error: null };
  },
  from: () => {
    throw new Error('unused');
  },
});

/** A chat with a visit to pay for, and both people on their own phone. */
async function chat(admin, as) {
  const c = await makeChat({ admin, as }, { involvement: 'relay' });
  const buyerUser = c.buyer.userId ?? c.buyer;
  c.visitId = (
    await admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [c.requestId, buyerUser, c.vendor.profileId],
    )
  ).rows[0].id;
  for (const [side, userId] of [['buyerPhone', buyerUser], ['vendorPhone', null]]) {
    const id = randomUUID();
    await admin.query(
      'insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at) values ($1, $2, $3, $4, now(), now())',
      [id, `+2347${Math.floor(100000000 + Math.random() * 899999999)}`, `p357-${id}`, userId],
    );
    c[side] = id;
  }
  await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now())', [c.vendor.profileId, c.vendorPhone]);
  return c;
}
async function pay(admin, c) {
  const id = randomUUID();
  await admin.query(
    `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
     values ($1, $2, $3, $4, 'inspection_fee', 500000, 'pending')`,
    [id, c.visitId, c.buyer.userId ?? c.buyer, c.vendor.profileId],
  );
  await admin.query("update public.payments set status = 'paid' where id = $1", [id]);
  return id;
}
/** The buyer types on WhatsApp; returns what was stored for the chat. */
async function typed(admin, as, c, body) {
  await admin.query('delete from public.usage_events');
  const { data } = await service(as).rpc('whatsapp_relay_inbound', { p_identity_id: c.buyerPhone, p_body: body, p_context_wamid: null, p_conversation_id: c.conversationId });
  assert.equal(data.status, 'sent', JSON.stringify(data));
  return (await admin.query('select id, body from public.messages where id = $1', [data.message_id])).rows[0];
}
/** Sends one relay outbox row through the real worker to a fake WhatsApp, as a plain text message. */
async function delivered(admin, as, c, messageId) {
  const row = (await admin.query("select id, identity_id, payload from public.whatsapp_outbox where idempotency_key = 'relay:' || $1::text", [messageId])).rows[0];
  assert.ok(row, 'the message was queued for the vendor');
  const { processWhatsAppOutboxBatch } = await load('whatsapp-outbound-bundle.js');
  const { createSupabaseOutboxStore } = await load('outbox-store.ts');
  const real = createSupabaseOutboxStore(service(as), () => {});
  const sent = [];
  const logged = [];
  const store = {
    claimBatch: async () => [{
      id: row.id, identityId: row.identity_id, threadId: randomUUID(), messageId: null, idempotencyKey: `relay:${messageId}`,
      payload: { channel: 'whatsapp', kind: 'text', body: row.payload.body, conversationId: c.conversationId },
      status: 'queued', phoneE164: '+2347000000001', optedOutAt: null, blocked: false, unreachable: false, lastInboundAt: new Date().toISOString(),
    }],
    markStatus: async () => {}, markIdentityUnreachable: async () => {}, log: () => {},
    insertOutboundMessage: async (m) => { logged.push(m.body); },
    relayPhonePass: real.relayPhonePass,
  };
  await processWhatsAppOutboxBatch(store, {
    liveEnabled: true, replyMode: 'live', allowlist: [],
    graph: {
      accessToken: 'test', graphVersion: 'v21.0', phoneNumberId: 'PNID',
      fetchImpl: async (_url, init) => {
        sent.push(JSON.parse(init.body).text.body);
        return new Response(JSON.stringify({ messages: [{ id: `wamid.p357.${randomUUID()}` }] }), { status: 200 });
      },
    },
  });
  assert.equal(sent.length, 1);
  assert.doesNotMatch(logged.join(' '), /803 ?-?123/);
  return sent[0];
}
const held = (as, c, body) => service(as).rpc('whatsapp_relay_phone_pass', { p_body: body, p_identity_id: c.buyerPhone }).then((r) => r.data);

export const tests = [
  {
    name: 'before payment a number typed on WhatsApp is masked, in the chat and on delivery',
    async run({ admin, as }) {
      const c = await chat(admin, as);
      const stored = await typed(admin, as, c, 'My number is 0803 123 4567');
      assert.doesNotMatch(stored.body, /0803/);
      assert.doesNotMatch(await delivered(admin, as, c, stored.id), /0803/);
      assert.deepEqual((await held(as, c, '0803 123 4567')).kept, []);
    },
  },
  {
    name: 'after payment numbers pass to the other phone; emails, handles and links stay masked',
    async run({ admin, as }) {
      const c = await chat(admin, as);
      await pay(admin, c);
      for (const number of NUMBERS) {
        const stored = await typed(admin, as, c, `Call ${number} or ${OTHERS}`);
        const out = await delivered(admin, as, c, stored.id);
        assert.ok(out.includes(number), `${number} => ${out}`);
        assert.doesNotMatch(out, /example\.com|chidi|example\.org/);
      }
      assert.deepEqual((await held(as, c, 'Mine: 0803 123 4567')).kept, ['0803 123 4567']);
    },
  },
  {
    name: 'after a full refund or a cancel, numbers are masked again, including one still waiting to be sent',
    async run({ admin, as }) {
      for (const end of [
        (c, payId) => admin.query("update public.payments set status = 'refunded' where id = $1", [payId]),
        (c) => admin.query("update public.inspection_bookings set state = 'CANCELLED' where id = $1", [c.visitId]),
      ]) {
        const c = await chat(admin, as);
        const payId = await pay(admin, c);
        const waiting = await typed(admin, as, c, 'Call 0803 123 4567');
        await end(c, payId);
        assert.doesNotMatch(await delivered(admin, as, c, waiting.id), /0803/);
        const after = await typed(admin, as, c, 'Mine is 0805 765 4321');
        assert.doesNotMatch(after.body, /0805/);
        assert.doesNotMatch(await delivered(admin, as, c, after.id), /0805/);
        assert.deepEqual((await held(as, c, '0803 123 4567')).kept, []);
      }
    },
  },
  {
    name: 'the pass is server only, and the rollback removes it and re-applies',
    async run({ admin, as }) {
      const c = await chat(admin, as);
      await assert.rejects(asUser(as, c.buyer.userId ?? c.buyer, "select public.whatsapp_relay_phone_pass('x')"), /permission denied/);
      await assert.rejects(as({ role: 'anon' }, (x) => x.query("select public.whatsapp_relay_phone_pass('x')")), /permission denied/);
      await admin.query(sqlFile('rollbacks', `${NAME}.down.sql`));
      assert.equal((await admin.query("select to_regprocedure('public.whatsapp_relay_phone_pass(text,uuid,uuid)') as f")).rows[0].f, null);
      assert.match((await admin.query("select public.buyer_milestone_copy('vendors_contacted')->>'body' as b")).rows[0].b, /until you book/);
      await admin.query(sqlFile('migrations', `${NAME}.sql`));
      assert.match((await admin.query("select public.buyer_milestone_copy('vendors_contacted')->>'body' as b")).rows[0].b, /until payment/);
      assert.equal((await admin.query("select public.mask_street_address('12 Admiralty Way') as b")).rows[0].b, '[address shared after payment]');
    },
  },
];
