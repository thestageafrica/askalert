import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChat, send } from '../p23x-fixtures.mjs';
import { reapplyLater } from '../p28-fixtures.mjs';

export const title = 'Relay contact masking: written-out, split and disguised numbers, emails and handles; everyday numbers pass';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const mask = async (admin, text) => (await admin.query('select public.conversation_hub_mask_body($1) as r', [text])).rows[0].r.body;
const HIDDEN = /\[(number|email|contact|link)? ?hidden\]/;

const POSITIVE = [
  // the three known misses
  'o8o3 123 4567', '0803,123,4567', 'ada at gmail dot com',
  // letters for digits
  'O8O3 123 4567', '080312345 6l', 'o8oI 234 5678', 'O9Ol2345678', '070l 234 56l8', 'my number o8031234567 pls',
  // splits
  '0803/123/4567', '0803.123.4567', '0803-123-4567', '0803 123 4567', '0803, 123, 45, 67', '0 8 0 3 1 2 3 4 5 6 7',
  '0803*123*4567', '0803_123_4567', '0803|123|4567', '0803  --  123  --  4567', '(0803) 123-4567', '08/03/12/34/56/7',
  '0803 dash 123 dash 4567', '0803 then 123 then 4567', '0 . 8 . 0 . 3 . 1 . 2 . 3 . 4 . 5 . 6 . 7',
  // words
  'zero eight zero three one two three four five six seven', 'oh eight oh three one two three four five six seven',
  'zero 8 zero 3 one 2 three 4 five 6 seven', 'zero eight zero double three one two three four five six',
  'Zero-Nine-Zero-One-Two-Three-Four-Five-Six-Seven-Eight',
  // Nigerian formats
  '08031234567', '07012345678', '09012345678', '09112345678', '08112345678', '+2348031234567', '+234 803 123 4567',
  '2348031234567', '+234-803-123-4567', '+234 (0) 803 123 4567', '234,803,123,4567', 'call 234.803.123.4567 now',
  '+234/803/123/4567',
  // emails
  'ada@gmail.com', 'ada @ gmail . com', 'ada(at)gmail.com', 'ada [at] gmail [dot] com', 'ada at gmail.com',
  'ada@gmail,com', 'ada gmail.com', 'chidi.obi at yahoo dot com', 'chidi_obi (at) hotmail (dot) com',
  'femi99 at outlook dot com', 'sales at bolaworks dot ng', 'ADA AT GMAIL DOT COM', 'ada at gmail com',
  'email me: tunde@ymail . com', 'tunde {at} icloud {dot} com',
  // handles
  'IG: chidi_fix', 'ig @chidifix', 'my instagram is chidiworks', 'telegram username femiplumbs', 'telegram: @femi_p',
  'whatsapp: tundeac', 'insta handle bolaclean', 'find me on telegram as femiworks', 'ig chidi.fix',
  'snapchat id kemi22', 'me on ig na chidiworks',
];

const NEGATIVE = [
  'The price is N15,000', 'N1,500,000 for the whole job', '₦250000 only', 'Budget is 80k to 120k', '5 million naira',
  'I need 2 units', '500 pieces of block', '12 bags of cement', 'about 3000 litres', '20 chairs and 4 tables',
  '3 bedroom flat', '4 bedroom duplex with 5 toilets', 'a 2 bed apartment', '6 inch block', 'size 42 by 80',
  'Meet on 24/12/2026', 'from 07/08/2026 to 09/08/2026', '08/09/2026, 10/09/2026', 'on 2026-12-24', '18 December 2026',
  'I will come at 10:30', 'between 8am and 6pm', 'open 0800-1700', '09:00 or 14:00 works', 'in 2 weeks',
  'I bought it in 2019', 'since 2024 and 2025', 'the year 2026', 'model AC-12000 BTU', 'Samsung A14',
  'LG 55UQ7500', 'iPhone 15 Pro Max 256GB', 'HP LaserJet 1020', 'serial SN4471802', 'part number 80-1234',
  'order id AA-2026-000123', 'booking 1c2e4f90-8a11-4b2c-9d3e-0f1a2b3c4d5e', 'ref REQ-4821', 'invoice INV-000912',
  'ticket 58213', 'receipt 2026-0042', '1.5 HP pumping machine', '2.5kva generator', '220 volts 50 hertz',
  '100% sure', 'half now, half later', 'one or two days', 'I have three or four questions', 'nine out of ten',
  'we are five people', 'oh ok that is fine', 'I will look at it tomorrow', 'see you at the shop', 'at Lekki Phase 1',
  'my whatsapp is down', 'the telegram was slow', 'I saw it on jumia', 'send the quote here on AskAlert',
  'the insta pot is broken', 'dot the i and cross the t', 'call it done', 'I will text the price here',
  'between 10,000 and 15,000', '2 x 4 wood, 30 lengths', 'N80,000 for 70 square metres',
];

export const tests = [
  {
    name: `${POSITIVE.length} contact details are hidden`,
    async run({ admin }) {
      assert.ok(POSITIVE.length >= 60);
      const passed = [];
      for (const text of POSITIVE) {
        const out = await mask(admin, text);
        // Hidden means a placeholder, and no more than a few digits or the mail domain left behind.
        if (!HIDDEN.test(out) || /\d{4}|gmail|yahoo|hotmail|chidi|femi|tundeac|bolaclean|kemi22/i.test(out)) passed.push(`${text} => ${out}`);
      }
      console.log(`  positives hidden: ${POSITIVE.length - passed.length}/${POSITIVE.length}`);
      for (const line of passed) console.log(`    leaks: ${line}`);
      assert.equal(passed.length, 0);
    },
  },
  {
    name: `${NEGATIVE.length} everyday messages arrive unchanged`,
    async run({ admin }) {
      assert.ok(NEGATIVE.length >= 60);
      const changed = [];
      for (const text of NEGATIVE) {
        const out = await mask(admin, text);
        if (out !== text) changed.push(`${text} => ${out}`);
      }
      console.log(`  negatives unchanged: ${NEGATIVE.length - changed.length}/${NEGATIVE.length}`);
      for (const line of changed) console.log(`    changed: ${line}`);
      assert.equal(changed.length, 0);
    },
  },
  {
    name: 'both directions are masked on send and on a direct insert, and account digits are still refused',
    async run(ctx) {
      const { admin, as } = ctx;
      const c = await makeChat(ctx, { involvement: 'relay' });
      const stored = async (id) => (await admin.query('select body, filtered from public.messages where id = $1', [id])).rows[0];
      for (const who of [c.buyer, c.vendor]) {
        const r = await send(as, who, c.conversationId, 'reach on o8o3 123 4567 or ada at gmail dot com');
        const row = await stored(r.message_id);
        assert.doesNotMatch(row.body, /4567|gmail/);
        assert.equal(row.filtered, true);
      }
      const direct = await admin.query(
        "insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status) values ($1, 'vendor', 'whatsapp', 'in', 'text', 'IG: chidi_fix', 'received') returning body",
        [c.conversationId],
      );
      assert.equal(direct.rows[0].body, '[contact hidden]');
      const refused = await send(as, c.vendor, c.conversationId, 'Pay the rent to my account 0123456789');
      assert.equal(refused.error, 'moderator_blocked');
      const notes = await admin.query("select count(*)::int as n from public.notifications n where n::text ilike '%123 4567%'");
      assert.equal(notes.rows[0].n, 0, 'no preview holds the number');
    },
  },
  {
    name: 'closed to the public, and the rollback restores the earlier mask',
    async run({ admin, as }) {
      await assert.rejects(as({ role: 'anon' }, (c) => c.query("select public.mask_relay_contacts('x')")), /permission denied/);
      await admin.query(sqlFile('rollbacks', '20261211000217_relay_contact_masking.down.sql'));
      assert.equal((await admin.query("select to_regprocedure('public.mask_relay_contacts(text)') as f")).rows[0].f, null);
      assert.equal(await mask(admin, 'o8o3 123 4567'), 'o8o3 123 4567');
      await admin.query(sqlFile('migrations', '20261211000217_relay_contact_masking.sql'));
      await reapplyLater(admin, 221);
    },
  },
];
