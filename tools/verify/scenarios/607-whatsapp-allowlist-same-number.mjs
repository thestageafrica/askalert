/** Scenario 607: the WhatsApp card and the bot recognise an allowlist number the same way, by its digits. Nobody else is let in. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from '../p13x-fixtures.mjs';
import { loadJob } from '../p40-fixtures.mjs';
import { rpc } from '../p44-fixtures.mjs';

export const title = 'WhatsApp allowlist: with or without the plus, the card and the bot agree on who is on it';

const DIGITS = '2348031234567';
const PHONE = `+${DIGITS}`;
const LOCAL = '08031234567';

/** What process-jobs does with the secret: the bot's own functions, then the report to the database. */
async function report(ctx, secret, mode = 'allowlist') {
  const bot = await loadJob('whatsapp-outbound-bundle.js');
  const list = bot.parseAllowlist(secret);
  await ctx.as({ role: 'service_role' }, (c) => c.query('select public.record_whatsapp_reach($1, $2)', [mode, bot.allowlistPhones(list)]));
  return mode === 'live' || mode === 'allowlist' && bot.isAllowlisted(list, PHONE);
}
const listed = async (ctx) => (await ctx.admin.query('select user_ids from public.whatsapp_reply_reach')).rows[0].user_ids;

export async function setup(ctx) {
  const { buyer } = await makeWorld(ctx);
  await ctx.admin.query("update public.feature_switches set enabled = true where key = 'window_prompt_enabled'");
  await ctx.admin.query('insert into public.verified_phones (user_id, phone_e164) values ($1, $2)', [buyer, PHONE]);
  await ctx.admin.query(`insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at, identity_state)
    values ($1, 'h607', $2, now(), now() - interval '1 hour', 'linked')`, [PHONE, buyer]);
  return { admin: ctx.admin, buyer: { userId: buyer } };
}
export const teardown = async ({ admin }) => {
  await admin.query("update public.feature_switches set enabled = false where key = 'window_prompt_enabled'");
  await admin.query('delete from public.whatsapp_reply_reach');
};

const CASES = [
  ['with +234...', PHONE, true],
  ['with 234... and no plus', DIGITS, true],
  ['with dashes', '234-803-123-4567', true],
  ['written both ways', `${PHONE},${DIGITS}`, true],
  ['another number only', '+2348099999999', false],
  ['a number one digit longer', `${PHONE}8`, false],
  ['a number one digit shorter', DIGITS.slice(0, -1), false],
  ['the local form 0803..., which is not turned into 234803...', LOCAL, false],
  ['the number without its country code', LOCAL.slice(1), false],
  ['an empty list', '', false],
];

export const tests = [
  ...CASES.map(([name, secret, wanted]) => ({
    name: `${name}: ${wanted ? 'the card shows and the bot answers' : 'no card and no answer'}`,
    async run(ctx) {
      assert.equal(await report(ctx, secret), wanted, 'the bot');
      const card = (await rpc(ctx, ctx.buyer, "select public.my_whatsapp_window('buyer') as r")).card;
      assert.equal(card !== 'none', wanted, 'the card');
      assert.deepEqual(await listed(ctx), wanted ? [ctx.buyer.userId] : [], 'nobody else is on the list');
    },
  })),
  {
    name: 'off and shadow still show nothing, also to a number on the list',
    async run(ctx) {
      for (const mode of ['off', 'shadow']) {
        assert.equal(await report(ctx, DIGITS, mode), false);
        assert.equal((await rpc(ctx, ctx.buyer, "select public.my_whatsapp_window('buyer') as r")).card, 'none');
      }
    },
  },
  {
    name: 'an entry that is a WhatsApp user ID is still recognised, and only that one',
    async run(ctx) {
      const bot = await loadJob('whatsapp-outbound-bundle.js');
      const hash = 'a1b2c3d4e5f60718'.repeat(4);
      const other = 'b1b2c3d4e5f60718'.repeat(4);
      await ctx.admin.query('update public.whatsapp_identities set bsuid_hash = $1 where user_id = $2', [hash, ctx.buyer.userId]);
      await report(ctx, bot.usernameAccountKey(hash));
      assert.deepEqual(await listed(ctx), [ctx.buyer.userId]);
      await report(ctx, bot.usernameAccountKey(other));
      assert.deepEqual(await listed(ctx), []);
    },
  },
  {
    name: 'process-jobs sends the database the list made by the bot’s own function',
    run() {
      const source = readFileSync(new URL('../../../supabase/functions/process-jobs/index.ts', import.meta.url), 'utf8');
      assert.match(source, /rpc\('record_whatsapp_reach', \{[^}]*p_keys: allowlistPhones\(config\.allowlist\) \}/);
    },
  },
];
