import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { svc } from '../p24x-fixtures.mjs';
import { call } from '../p13x-fixtures.mjs';
import { makeChat } from '../p23x-fixtures.mjs';

export const title = 'WhatsApp chat messages: phone, email and address masking before payment and in a paid, active booking';

const PHONE = 'My number is 0803 123 4567';
const EMAIL = 'write to ada@example.com';
const ADDRESS = 'come to 12 Admiralty Way';

async function chatWithVisit(ctx) {
  const chat = await makeChat(ctx, { involvement: 'relay' });
  const buyerId = chat.buyer.userId ?? chat.buyer;
  const visitId = (
    await ctx.admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [chat.requestId, buyerId, chat.vendor.profileId],
    )
  ).rows[0].id;
  return { ...chat, buyerId, visitId };
}
async function pay(admin, c) {
  const id = randomUUID();
  await admin.query(
    `insert into public.payments (id, inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
     values ($1, $2, $3, $4, 'inspection_fee', 500000, 'pending')`,
    [id, c.visitId, c.buyerId, c.vendor.profileId],
  );
  await admin.query("update public.payments set status = 'paid' where id = $1", [id]);
}
const stored = async (admin, id) => (await admin.query('select body from public.messages where id = $1', [id])).rows[0].body;
// The send limits are not what is tested here.
const unlimited = (admin) => admin.query('delete from public.usage_events').catch(() => undefined);

/** The two ways a WhatsApp message reaches a buyer and vendor chat. */
const PATHS = {
  'vendor reply from WhatsApp': async (ctx, c, text) =>
    (await svc(ctx.as, 'select public.service_relay_ask_message($1, $2, $3, $4, $5) as r', [c.requestId, c.vendor.profileId, text, 'vendor', 'whatsapp'])).rows[0].r.send,
  'buyer send on the WhatsApp channel': async (ctx, c, text) =>
    (await call(ctx.as, c.buyer, 'select public.conversation_send($1, $2, $3, $4) as r', [c.conversationId, text, 'whatsapp', null])).rows[0].r,
};

async function sendBoth(ctx, c) {
  const out = {};
  for (const [path, run] of Object.entries(PATHS)) {
    out[path] = {};
    for (const [kind, text] of [['phone', PHONE], ['email', EMAIL], ['address', ADDRESS]]) {
      await unlimited(ctx.admin);
      const sent = await run(ctx, c, text);
      assert.ok(sent.message_id, `${path} ${kind}: ${JSON.stringify(sent)}`);
      out[path][kind] = await stored(ctx.admin, sent.message_id);
    }
  }
  return out;
}

export const tests = [
  {
    name: 'before payment the phone number, email and address are hidden on both WhatsApp paths',
    async run(ctx) {
      const out = await sendBoth(ctx, await chatWithVisit(ctx));
      for (const [path, got] of Object.entries(out)) {
        assert.doesNotMatch(got.phone, /0803/, `${path}: ${got.phone}`);
        assert.doesNotMatch(got.email, /example\.com/, `${path}: ${got.email}`);
        assert.doesNotMatch(got.address, /Admiralty/, `${path}: ${got.address}`);
      }
    },
  },
  {
    name: 'in a paid, active booking the phone number and address pass and the email stays hidden',
    async run(ctx) {
      const c = await chatWithVisit(ctx);
      await pay(ctx.admin, c);
      const out = await sendBoth(ctx, c);
      for (const [path, got] of Object.entries(out)) {
        assert.equal(got.phone, PHONE, `${path} phone: ${got.phone}`);
        assert.doesNotMatch(got.email, /example\.com/, `${path} email: ${got.email}`);
        assert.equal(got.address, ADDRESS, `${path} address: ${got.address}`);
      }
    },
  },
];
