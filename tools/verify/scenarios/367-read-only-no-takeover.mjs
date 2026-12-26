import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';

export const title = 'A read-only admin cannot take over or hand back a chat';

// Ids that do not exist: a role that may act gets past the check and is told the record is missing.
const calls = (id) => [
  ['select public.admin_whatsapp_takeover($1, true, null)', [id], /thread_not_found/],
  ['select public.admin_whatsapp_takeover($1, false, null)', [id], /thread_not_found/],
  ['select public.admin_whatsapp_takeover($1, true, $2)', [id, 'hello'], /thread_not_found/],
  ['select public.conversation_takeover($1)', [id], /conversation_not_found/],
  ['select public.admin_autopilot_takeover($1)', [id], /request_not_found/],
];

export const tests = [
  {
    name: 'read-only is refused with and without a reply; the other staff roles are not',
    async run(ctx) {
      const readOnly = await createAdmin(ctx.admin, 'admin_readonly');
      for (const [sql, params] of calls(randomUUID())) {
        await assert.rejects(() => call(ctx.as, readOnly, sql, params), /read_only/, sql);
      }
      for (const role of ['admin_super', 'admin_operations', 'admin_support']) {
        const staff = await createAdmin(ctx.admin, role);
        for (const [sql, params, missing] of calls(randomUUID())) await assert.rejects(() => call(ctx.as, staff, sql, params), missing, `${role} ${sql}`);
      }
      // The hand-back of an app conversation is not open to signed-in users at all.
      await assert.rejects(() => call(ctx.as, readOnly, 'select public.conversation_handback($1)', [randomUUID()]), /permission denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (db) => db.query('select public.conversation_takeover($1)', [randomUUID()])), /permission denied/);
    },
  },
  {
    name: 'the rollback takes the check out again, and the migration goes on again',
    async run(ctx) {
      const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000305_read_only_no_takeover${end}`, import.meta.url), 'utf8');
      const readOnly = await createAdmin(ctx.admin, 'admin_readonly');
      const takeover = () => call(ctx.as, readOnly, 'select public.conversation_takeover($1)', [randomUUID()]);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await assert.rejects(takeover, /conversation_not_found/);
      await ctx.admin.query(sql('migrations', '.sql'));
      await assert.rejects(takeover, /read_only/);
    },
  },
];
