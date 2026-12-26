/**
 * Scenario 365: short handle forms are hidden, and so is a phone number sent across two messages.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Handles written as "IG: name", "insta name", "snap - name", and a number split over two messages';

const sql = (kind, end) =>
  readFileSync(new URL(`../../../supabase/${kind}/20261211000302_handles_and_split_numbers${end}`, import.meta.url), 'utf8');
// 306 changes the mask this migration writes, so it goes back on after it.
const later = () => readFileSync(new URL('../../../supabase/migrations/20261211000306_handle_rules_need_a_handle.sql', import.meta.url), 'utf8');
const mask = async (admin, text) => (await admin.query('select public.conversation_hub_mask_body($1) as r', [text])).rows[0].r.body;
const stored = async (admin, conversationId) =>
  (await admin.query(
    `select coalesce(r.held_body, m.body) as body from public.messages m left join public.moderation_reviews r on r.message_id = m.id
      where m.conversation_id = $1 and m.sender_role in ('buyer', 'vendor') order by m.seq desc limit 1`, [conversationId])).rows[0].body;

const HANDLES = ['IG: chidifix', 'ig : chidifix', 'insta chidifix', 'Insta chidi_fix.', 'snap - chidifix', 'snap: chidifix',
  'my insta chidifix', 'add ig chidifix later', 'Call is fine. ig chidifix'];
const CLEAN = ['The price is N45,000', '₦85,000 and I can start on Monday', 'Meet on 12/03/2026', 'I am at house 12 Admiralty Way',
  'Oh snap, sorry', 'the insta pot is broken', 'The insta story was nice', 'Snap a photo of the meter', 'my snap is not working',
  'snap - pictures of the leak'];

export const setup = async ({ admin }) => {
  await admin.query(sql('migrations', '.sql'));
  await admin.query(later());
};

export const tests = [
  {
    name: `${HANDLES.length} short handle forms are hidden and ${CLEAN.length} everyday messages are not touched`,
    async run({ admin }) {
      for (const text of HANDLES) assert.ok(!(await mask(admin, text)).includes('chidi'), text);
      for (const text of CLEAN) assert.equal(await mask(admin, text), text);
    },
  },
  {
    name: 'the second half of a phone number is hidden, whoever it is sent after',
    async run(ctx) {
      const x = await makeChat(ctx);
      const say = (who, body) => send(ctx.as, who, x.conversationId, body);
      await say(x.buyer, 'you can reach me 0803 123');
      await say(x.buyer, '4567 thanks');
      assert.equal(await stored(ctx.admin, x.conversationId), '[number hidden] thanks');
      await say(x.vendor, 'start with 08031');
      await say(x.vendor, '234567');
      assert.equal(await stored(ctx.admin, x.conversationId), '[number hidden]');
    },
  },
  {
    name: 'prices, dates and house numbers after digits pass, and so does a half from the other person',
    async run(ctx) {
      const x = await makeChat(ctx);
      const say = (who, body) => send(ctx.as, who, x.conversationId, body);
      for (const [first, second] of [
        ['the code on the gate is 0803', '45,000 is my price'],
        ['I paid 2500', '12/03/2026 works for me'],
        ['my house number is 12', '4567 is the price'],
        ['it cost 080312', '12 bags of cement'],
      ]) {
        await say(x.buyer, first);
        await say(x.buyer, second);
        assert.equal(await stored(ctx.admin, x.conversationId), second, second);
      }
      await say(x.buyer, 'digits 0803 123');
      await say(x.vendor, '4567 naira');
      assert.equal(await stored(ctx.admin, x.conversationId), '4567 naira');
    },
  },
  {
    name: 'the rollback restores the earlier bodies and the migration goes on again',
    async run({ admin }) {
      await admin.query(sql('rollbacks', '.down.sql'));
      assert.equal((await admin.query("select to_regprocedure('public.mask_split_number(uuid, text, text)') is null as gone")).rows[0].gone, true);
      assert.equal(await mask(admin, 'insta chidifix'), 'insta chidifix');
      await admin.query(sql('migrations', '.sql'));
      await admin.query(later());
      assert.ok(!(await mask(admin, 'insta chidifix')).includes('chidi'));
    },
  },
  {
    name: 'the rule list rollback removes the three handle rules and the reload puts them back',
    async run({ admin }) {
      const file = (kind, end) =>
        readFileSync(new URL('../../../supabase/' + kind + '/20261211000303_moderation_rules_update3' + end, import.meta.url), 'utf8');
      const count = async () =>
        (await admin.query("select count(*)::int as n from public.moderation_rules where active and id like 'con-handle-%'")).rows[0].n;
      assert.equal(await count(), 3);
      await admin.query(file('rollbacks', '.down.sql'));
      assert.equal(await count(), 0);
      await admin.query(file('migrations', '.sql'));
      assert.equal(await count(), 3);
    },
  },
];
