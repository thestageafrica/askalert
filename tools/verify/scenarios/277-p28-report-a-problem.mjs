import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asUser, staffUser } from '../p24x-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Report a problem: abuse lands in Chat reports, the rest in the mistake queue, and earlier rows stay';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const rpc = (as, who, sql, params = []) => asUser(as, who.userId ?? who, `select ${sql} as r`, params).then((r) => r.rows[0].r);
const count = async (admin, table, conversationId) =>
  (await admin.query(`select count(*)::int as n from public.${table} where conversation_id = $1`, [conversationId])).rows[0].n;
const mistake = (as, who, conversationId, category, messageId = null) =>
  rpc(as, who, 'public.report_chat_mistake($1, $2, $3, null)', [conversationId, category, messageId]);

export const tests = [
  {
    name: 'each choice reaches its own queue, from the buyer and from the vendor',
    async run({ admin, as }) {
      const c = await makeChat({ admin, as }, { involvement: 'relay' });
      const message = await send(as, c.buyer, c.conversationId, 'The paint colour is wrong');
      const ops = await staffUser(admin, 'admin_operations');
      for (const who of [c.buyer, c.vendor]) {
        await rpc(as, who, "public.conversation_report_abuse($1, 'Scam or fake offer', $2, 'scam')", [c.conversationId, message.message_id]);
        for (const category of ['wrong_information', 'wrongly_blocked', 'other']) await mistake(as, who, c.conversationId, category);
      }
      assert.equal(await count(admin, 'conversation_abuse_reports', c.conversationId), 2);
      assert.equal(await count(admin, 'chat_mistake_reports', c.conversationId), 6);
      const chat = (await rpc(as, ops, "public.admin_list_chat_reports('open')")).filter((r) => r.conversation_id === c.conversationId);
      assert.deepEqual([...new Set(chat.map((r) => r.category))], ['scam']);
      const queue = (await rpc(as, ops, "public.admin_list_mistake_reports('open')")).filter((r) => r.conversation_id === c.conversationId);
      assert.deepEqual([...new Set(queue.map((r) => r.category))].sort(), ['other', 'wrong_information', 'wrongly_blocked']);
    },
  },
  {
    name: '"inappropriate message" is no longer taken, rows already filed stay, and the rollback restores it',
    async run({ admin, as }) {
      const c = await makeChat({ admin, as }, { involvement: 'relay' });
      await assert.rejects(mistake(as, c.buyer, c.conversationId, 'inappropriate_message'), /invalid_category/);
      await admin.query(sqlFile('rollbacks', '20261211000219_report_problem_categories.down.sql'));
      await mistake(as, c.buyer, c.conversationId, 'inappropriate_message');
      await admin.query(sqlFile('migrations', '20261211000219_report_problem_categories.sql'));
      await assert.rejects(mistake(as, c.buyer, c.conversationId, 'inappropriate_message'), /invalid_category/);
      assert.equal(await count(admin, 'chat_mistake_reports', c.conversationId), 1);
    },
  },
];
