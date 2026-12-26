import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChat, send } from '../p23x-fixtures.mjs';
import { reapplyLater } from '../p28-fixtures.mjs';

export const title = 'Street addresses are hidden in Relay chats until payment, then a visit address card is posted';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const HIDDEN = '[address shared after payment]';
const mask = async (admin, text) => (await admin.query('select public.mask_street_address($1) as r', [text])).rows[0].r;

const ADDRESSES = [
  '12 Admiralty Way',
  'No. 5 Bola Ajibola Street',
  'no 23b adewale kuku close, Lekki Phase 1',
  'Plot 14 Block 4 off Admiralty Way',
  'house number 7',
  'Flat 3B, Block C',
  'block 4 flat 2',
  'we are at Road 5 in VGC',
  'Close 12, second gate',
  'I live in Chevy View Estate',
  'opposite the Total filling station',
  'behind Shoprite',
  'beside grace baptist church',
  'drop me at jakande bus stop',
  'come to adeola odeku, VI',
  '1b ozumba mbadiwe avenue',
  'Akiogun Road, Oniru',
  'it is on admiralty way',
];
const NOT_ADDRESSES = [
  'The price is N15,000 for 2 units',
  'I need it for a 3 bedroom flat',
  '3 bedroom house 5 million budget',
  'I will come at 10:30 on 18 December 2026',
  'Meet on 24/12/2026 by 4pm',
  'model AC 12000 BTU, serial 4471',
  'Samsung A14 or LG 55 inch',
  'It is 5 minutes drive from Lekki Phase 1',
  'I am in Victoria Island',
  'flat rate 20k',
  'a flat 50,000 covers it',
  '6 inch block, 500 pieces',
  'cement block 500 pieces',
  'the plot 600 sqm',
  'we close 5pm',
  'I am behind schedule',
  'I am on the way',
  'No way, 50k is the last price',
  'the road is bad after 3 days of rain',
  'bring a 2 way switch and 12 inch flash drive',
  'I bought it in 2024 for 80000',
  'the main street shops open late',
  'we are very close to finishing',
  '2 rooms need painting, the other side too',
];

const bodyOf = async (admin, id) => (await admin.query('select body, filtered from public.messages where id = $1', [id])).rows[0];
const cards = async (admin, conv) =>
  (await admin.query("select body from public.messages where conversation_id = $1 and flags->>'system' = 'address_card' order by seq", [conv])).rows;

async function pay(admin, chat) {
  await admin.query(
    `insert into public.payments (inspection_booking_id, buyer_user_id, vendor_profile_id, purpose, amount_minor, status)
     select $1, $2, $3, 'inspection_fee', 500000, 'pending'`,
    [chat.visitId, chat.buyer, chat.vendor.profileId],
  );
  await admin.query("update public.payments set status = 'paid', paid_at = now() where inspection_booking_id = $1", [chat.visitId]);
}

async function booked(ctx) {
  const chat = await makeChat(ctx, { involvement: 'relay' });
  await ctx.admin.query(
    "update public.requests set need_payload = need_payload || $2::jsonb where id = $1",
    [chat.requestId, JSON.stringify({ structured: { venueText: '12 Admiralty Way' } })],
  );
  const visit = await ctx.admin.query(
    `insert into public.inspection_bookings (request_id, buyer_user_id, vendor_profile_id, service_slug, fee_minor, scheduled_at)
     values ($1, $2, $3, 'plumbing', 500000, '2026-12-28T09:00:00Z') returning id`,
    [chat.requestId, chat.buyer, chat.vendor.profileId],
  );
  return { ...chat, visitId: visit.rows[0].id };
}

export const tests = [
  {
    name: 'Lagos addresses are hidden',
    async run({ admin }) {
      const missed = [];
      for (const text of ADDRESSES) {
        const out = await mask(admin, text);
        if (!out.includes(HIDDEN)) missed.push(text);
      }
      assert.deepEqual(missed, []);
      assert.equal(await mask(admin, '12 Admiralty Way'), HIDDEN);
      assert.equal(await mask(admin, 'Flat 3B, Block C, 12 Admiralty Way'), HIDDEN);
    },
  },
  {
    name: 'prices, quantities, times, dates, years, model numbers and area names are left alone',
    async run({ admin }) {
      const changed = [];
      for (const text of NOT_ADDRESSES) {
        const out = await mask(admin, text);
        if (out !== text) changed.push(`${text} => ${out}`);
      }
      assert.deepEqual(changed, []);
    },
  },
  {
    name: 'before payment both sides are masked, including a direct insert',
    async run(ctx) {
      const { admin, as } = ctx;
      const chat = await booked(ctx);
      const a = await send(as, chat.buyer, chat.conversationId, 'Come to 12 Admiralty Way');
      const b = await send(as, chat.vendor, chat.conversationId, 'My shop is opposite the Zenith bank');
      assert.equal(a.filtered, true);
      for (const id of [a.message_id, b.message_id]) {
        const row = await bodyOf(admin, id);
        assert.ok(row.body.includes(HIDDEN) && row.filtered, row.body);
        assert.doesNotMatch(row.body, /Admiralty|Zenith/);
      }
      const direct = await admin.query(
        "insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status) values ($1, 'vendor', 'whatsapp', 'in', 'text', 'see me at 4 Bola Street', 'received') returning body",
        [chat.conversationId],
      );
      assert.doesNotMatch(direct.rows[0].body, /Bola/);
      const leaked = await admin.query("select count(*)::int as n from public.notifications n where n::text ilike '%admiralty%'");
      assert.equal(leaked.rows[0].n, 0, 'no preview holds the address');
    },
  },
  {
    name: 'after payment one card is posted and typed addresses pass; an unpaid chat stays masked',
    async run(ctx) {
      const { admin, as } = ctx;
      const paid = await booked(ctx);
      const other = await booked(ctx);
      await pay(admin, paid);
      await admin.query("update public.payments set status = 'paid' where inspection_booking_id = $1", [paid.visitId]);
      const posted = await cards(admin, paid.conversationId);
      assert.equal(posted.length, 1);
      assert.match(posted[0].body, /^Visit booked\nWhen: Mon 28 Dec 2026, 10:00 AM\nAddress: 12 Admiralty Way$/);
      const msg = await send(as, paid.buyer, paid.conversationId, 'Gate is at 12 Admiralty Way');
      assert.equal((await bodyOf(admin, msg.message_id)).body, 'Gate is at 12 Admiralty Way');
      const still = await send(as, other.buyer, other.conversationId, 'Gate is at 12 Admiralty Way');
      assert.ok((await bodyOf(admin, still.message_id)).body.includes(HIDDEN));
      assert.equal((await cards(admin, other.conversationId)).length, 0);
    },
  },
  {
    name: 'the mask functions are closed to the public and the rollback works',
    async run({ admin, as }) {
      await assert.rejects(as({ role: 'anon' }, (c) => c.query("select public.mask_street_address('x')")), /permission denied/);
      await admin.query(sqlFile('rollbacks', '20261211000216_chat_address_masking.down.sql'));
      assert.equal((await admin.query("select to_regprocedure('public.mask_street_address(text)') as f")).rows[0].f, null);
      await admin.query(sqlFile('migrations', '20261211000216_chat_address_masking.sql'));
      await reapplyLater(admin, 217, 220, 221, 294);
    },
  },
];
