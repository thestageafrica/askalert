import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, staffUser, svc } from '../p24x-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Phone numbers pass in the chat of a paid, active booking only; emails, handles and disguised numbers never';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const NOTE = 'Phone number shared for this booking.';
const PLAIN = [
  '08031234567',
  '0803 123 4567',
  '0803-123-4567',
  '(0803) 123 4567',
  '+2348031234567',
  '+234 803 123 4567',
  '234 803 123 4567',
  '07011234567',
  '09012345678',
  'My number is 0812 345 6789.',
  'call me on 0803 123 4567 tomorrow',
  '0803 123 4567 or 0805 765 4321',
];
const STILL_HIDDEN = [
  'ada at gmail dot com',
  'ada@example.com',
  '08031234567@gmail.com',
  'o8o3 123 4567',
  '0803,123,4567',
  '0803.123.4567',
  '0 8 0 3 1 2 3 4 5 6 7',
  'zero eight zero three one two three four five six seven',
  'IG: chidi_fix',
  'telegram username chidiworks',
  'wa.me/2348031234567',
  '080312345678901',
];
const HARMLESS = [
  'The price is N15,000 for 2 units',
  'N8,031,234 for the whole job',
  'I will come at 10:30 on 18 December 2026',
  'We need 500 pieces and 12 bags',
  'Order AA-2026-000123, 3 bedroom flat',
  'model AC 12000 BTU, serial 4471',
];
const leaks = (body) => /0803|803 123|gmail|example\.com|chidi|eight zero|8 0 3/i.test(body);

async function chatWithVisit(ctx) {
  const chat = await makeChat(ctx, { involvement: 'relay' });
  const visitId = (
    await ctx.admin.query(
      `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
       values ($1, $2, $3, 'plumbing', 500000, '2027-01-05T09:00:00Z') returning id`,
      [chat.requestId, chat.buyer.userId ?? chat.buyer, chat.vendor.profileId],
    )
  ).rows[0].id;
  return { ...chat, visitId };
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
// The send limits are not what is tested here.
const unlimited = (admin) => admin.query('delete from public.usage_events').catch(() => undefined);
async function say(ctx, who, c, text) {
  await unlimited(ctx.admin);
  const sent = await send(ctx.as, who, c.conversationId, text);
  return (await ctx.admin.query('select body, flags from public.messages where id = $1', [sent.message_id])).rows[0];
}
const notes = async (admin, c) =>
  (await admin.query('select count(*)::int as n from public.messages where conversation_id = $1 and body = $2', [c.conversationId, NOTE])).rows[0].n;

export const tests = [
  {
    name: 'before payment a number is hidden as today',
    async run(ctx) {
      const c = await chatWithVisit(ctx);
      for (const who of [c.buyer, c.vendor]) assert.doesNotMatch((await say(ctx, who, c, 'My number is 0803 123 4567')).body, /0803/);
      assert.equal(await notes(ctx.admin, c), 0);
    },
  },
  {
    name: 'after payment both sides can type a number, and the chat says so once',
    async run(ctx) {
      const c = await chatWithVisit(ctx);
      await pay(ctx.admin, c);
      const changed = [];
      for (const [i, text] of PLAIN.entries()) {
        const row = await say(ctx, i % 2 ? c.vendor : c.buyer, c, text);
        if (row.body !== text) changed.push(`${text} => ${row.body}`);
      }
      assert.deepEqual(changed, []);
      assert.equal(await notes(ctx.admin, c), 1);
    },
  },
  {
    name: 'after payment emails, handles and disguised numbers stay hidden, and ordinary text is left alone',
    async run(ctx) {
      const c = await chatWithVisit(ctx);
      await pay(ctx.admin, c);
      const through = [];
      for (const text of STILL_HIDDEN) {
        const row = await say(ctx, c.buyer, c, `reach: ${text}`);
        if (row.body === `reach: ${text}` || leaks(row.body)) through.push(`${text} => ${row.body}`);
      }
      assert.deepEqual(through, []);
      const mixed = await say(ctx, c.vendor, c, '0803 123 4567 or ada@example.com');
      assert.ok(mixed.body.startsWith('0803 123 4567 or '));
      assert.doesNotMatch(mixed.body, /example\.com/);
      for (const text of HARMLESS) assert.equal((await say(ctx, c.vendor, c, text)).body, text);
    },
  },
  {
    name: 'cancelled and refunded bookings mask new numbers; messages already sent are not changed',
    async run(ctx) {
      const { admin } = ctx;
      for (const end of [
        (c) => admin.query("update public.inspection_bookings set state = 'CANCELLED' where id = $1", [c.visitId]),
        (c, payId) => admin.query("update public.payments set status = 'refunded' where id = $1", [payId]),
      ]) {
        const c = await chatWithVisit(ctx);
        const payId = await pay(admin, c);
        await say(ctx, c.buyer, c, 'Call 0803 123 4567');
        await end(c, payId);
        assert.doesNotMatch((await say(ctx, c.vendor, c, 'Mine is 0805 765 4321')).body, /0805/);
        const first = await admin.query("select body from public.messages where conversation_id = $1 and sender_role = 'buyer'", [c.conversationId]);
        assert.equal(first.rows[0].body, 'Call 0803 123 4567');
      }
    },
  },
  {
    name: 'another chat of the same buyer stays masked',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await chatWithVisit(ctx);
      await pay(admin, c);
      const other = await chatWithVisit(ctx);
      await admin.query("update public.conversation_participants set user_id = $2 where conversation_id = $1 and role = 'buyer'", [
        other.conversationId,
        c.buyer.userId ?? c.buyer,
      ]);
      assert.doesNotMatch((await say({ admin, as }, c.buyer, other, '0803 123 4567')).body, /0803/);
      assert.equal((await say({ admin, as }, c.buyer, c, '0803 123 4567')).body, '0803 123 4567');
    },
  },
  {
    name: 'the checker does not get the allowed number, and the staff viewer shows what was sent',
    async run(ctx) {
      const { admin, as } = ctx;
      await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'enforce') where key = 'moderator.mode'");
      const c = await chatWithVisit(ctx);
      await pay(admin, c);
      await unlimited(admin);
      const sent = await send(as, c.buyer, c.conversationId, 'My number is 0803 123 4567');
      assert.equal(await notes(admin, c), 0, 'no note while the message is being checked');
      const claimed = (await svc(as, 'select public.moderation_claim_pending($1) as r', [sent.message_id])).rows[0].r;
      assert.equal(claimed[0].body, 'My number is [booking phone number]');
      await svc(as, "select public.moderation_model_result($1, 'allow', '{}', null)", [claimed[0].review_id]);
      await admin.query("update public.app_settings set value = jsonb_build_object('mode', 'off') where key = 'moderator.mode'");
      assert.equal(await notes(admin, c), 1);
      const ops = await staffUser(admin, 'admin_support');
      const view = (await asUser(as, ops, "select public.admin_open_conversation($1, 'safety_check', 'checking a number') as r", [c.conversationId])).rows[0].r;
      assert.ok(view.messages.some((m) => m.body === 'My number is 0803 123 4567'));
    },
  },
  {
    name: 'the new functions are server only, and the rollback restores masking and re-applies',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await chatWithVisit(ctx);
      await pay(admin, c);
      await assert.rejects(asUser(as, c.buyer.userId ?? c.buyer, "select public.relay_hide_allowed_phones('x')"), /permission denied/);
      // Migration 247 builds on 221, so it is undone first and put back last.
      await admin.query(sqlFile('rollbacks', '20261211000247_paid_chat_number_not_flagged.down.sql'));
      await admin.query(sqlFile('rollbacks', '20261211000221_phone_after_payment.down.sql'));
      assert.doesNotMatch((await say(ctx, c.buyer, c, '0803 123 4567')).body, /0803/);
      await admin.query(sqlFile('migrations', '20261211000221_phone_after_payment.sql'));
      await admin.query(sqlFile('migrations', '20261211000247_paid_chat_number_not_flagged.sql'));
      assert.equal((await say(ctx, c.buyer, c, '0803 123 4567')).body, '0803 123 4567');
    },
  },
];
