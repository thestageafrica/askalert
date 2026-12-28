import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { attempt, lists, newUser } from '../p24x-fixtures.mjs';

export const title = 'The two functions migrations 353 and 370 opened again are closed, and a later migration that opens a closed one is named';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const CLOSED = ['ensure_plan_assignment(uuid, text)', 'chat_attachment_visible(public.chat_attachments)'];
const closed = new Set([...lists.money, ...lists.notify, ...lists.content, ...lists.rest].filter((n) => !lists.signedIn.includes(n)));
const can = async (ctx, role, fn) => (await ctx.admin.query('select has_function_privilege($1, $2, $3) as y', [role, `public.${fn}`, 'execute'])).rows[0].y;

/** For each closed function, the migration whose grant or revoke for signed-in people came last. */
function lastWord(files) {
  const last = new Map();
  for (const [file, sql] of files) {
    for (const [, verb, name, roles] of sql.replace(/--.*$/gm, '').matchAll(/\b(grant execute|revoke (?:all|execute)) on function (?:public\.)?([a-z0-9_]+)\s*\([^;]*?\) (?:to|from) ([^;]+);/gi)) {
      if (closed.has(name) && /\bauthenticated\b/.test(roles)) last.set(name, { file, open: /^grant/i.test(verb) });
    }
  }
  return [...last].filter(([, v]) => v.open).map(([name, v]) => `${name} opened by ${v.file}`);
}

export const tests = [
  {
    name: 'a signed-in person and a visitor are refused; the server still runs both',
    async run(ctx) {
      for (const fn of CLOSED) assert.deepEqual([await can(ctx, 'anon', fn), await can(ctx, 'authenticated', fn), await can(ctx, 'service_role', fn)], [false, false, true], fn);
      const [me, other] = [await newUser(ctx.admin), await newUser(ctx.admin)];
      const plans = async () => Number((await ctx.admin.query('select count(*) as n from public.subscriptions where user_id = $1', [other])).rows[0].n);
      const error = await attempt(ctx.as, { role: 'authenticated', sub: me }, "select public.ensure_plan_assignment($1, 'buyer')", [other]);
      assert.match(error.message, /permission denied for function ensure_plan_assignment/);
      assert.equal(await plans(), 0, 'nothing written for somebody else');
      await ctx.as({ role: 'service_role' }, (c) => c.query("select public.ensure_plan_assignment($1, 'buyer')", [other]));
      assert.equal(await plans(), 1);
    },
  },
  {
    name: 'no migration since the lockdown has the last word in opening a closed function',
    async run() {
      const files = readdirSync(new URL('../../../supabase/migrations/', import.meta.url)).filter((f) => f >= '20261211000193').sort()
        .map((f) => [f, source(`supabase/migrations/${f}`)]);
      assert.deepEqual(lastWord(files), []);
      const without = lastWord(files.filter(([f]) => !f.startsWith('20261211000402')));
      assert.deepEqual(without.sort(), [
        'chat_attachment_visible opened by 20261211000353_chat_photo_controls.sql',
        'ensure_plan_assignment opened by 20261211000370_subscription_engine.sql',
      ], 'and it notices when one does');
    },
  },
  {
    name: 'the rollback of 402 runs and the migration applies again',
    async run(ctx) {
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000402_close_reopened_functions.down.sql'));
        assert.equal(await can(ctx, 'authenticated', CLOSED[0]), true);
        await ctx.admin.query(source('supabase/migrations/20261211000402_close_reopened_functions.sql'));
        for (const fn of CLOSED) assert.equal(await can(ctx, 'authenticated', fn), false);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
