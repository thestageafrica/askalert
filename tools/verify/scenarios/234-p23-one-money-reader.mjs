import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assistTurn, makeChat, setFlag, svc } from '../p23x-fixtures.mjs';

export const title = 'Findings H and I: one price reader in SQL, the same table as the TypeScript one';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

async function autopilot(ctx, message) {
  const x = await makeChat(ctx, { involvement: 'autopilot', budgetMax: 90000000 });
  await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', true);
  await ctx.admin.query(
    `insert into public.autopilot_runs (request_id, buyer_user_id, control_state, ceiling_minor, target_minor, max_rounds)
     values ($1, $2, 'AUTOPILOT_ACTIVE', 90000000, 3000000, 3)`,
    [x.requestId, x.buyer],
  );
  const res = (await svc(ctx.as, 'select public.agent_hub_autopilot_turn($1, $2) as r', [x.conversationId, message])).rows[0].r;
  const session = await ctx.admin.query('select last_vendor_amount_minor as v from public.negotiation_sessions where request_id = $1', [x.requestId]);
  await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
  return { res, read: session.rows[0]?.v ?? null };
}

export const tests = [
  {
    name: 'money_read agrees with every row of the shared table',
    async run({ admin }) {
      const { cases } = JSON.parse(readFileSync(join(repo, 'packages/core/src/money-read.cases.json'), 'utf8'));
      const wrong = [];
      for (const [text, expected] of cases) {
        const r = (await admin.query('select public.money_read($1) as r', [text])).rows[0].r;
        const got = r.status === 'one' ? Number(r.amount_minor) : r.status;
        if (got !== expected) wrong.push(`${JSON.stringify(text)} => ${got}, expected ${expected}`);
      }
      assert.deepEqual(wrong, []);
    },
  },
  {
    name: 'Assist reads 45k as ₦45,000 and asks when there are two prices',
    async run(ctx) {
      const x = await makeChat(ctx, { budgetMax: 90000000 });
      const one = await assistTurn(ctx.as, x.conversationId, 'I can do it for 45k on 12/12/2026');
      assert.equal(one.amount_minor, 4050000, String(one.draft_body));
      const two = await assistTurn(ctx.as, x.conversationId, 'Materials 20,000 and labour 15,000');
      assert.equal(two.amount_minor ?? null, null);
      assert.match(String(two.draft_body), /one total price/);
    },
  },
  {
    name: 'Autopilot never joins two numbers, and a refusal with a price stops it',
    async run(ctx) {
      const two = await autopilot(ctx, 'From 40000 to 50000');
      assert.equal(two.res.confirm_price, true, JSON.stringify(Object.keys(two.res)));
      assert.equal(two.read, null);
      const k = await autopilot(ctx, 'My price is 45k for 3 rooms');
      assert.equal(k.read, 4500000);
      const x = await autopilot(ctx, 'No, 45000 is my final price');
      assert.equal(x.read, 4500000);
    },
  },
  {
    name: 'the vendor-refuses stop fires (word boundary)',
    async run(ctx) {
      const x = await makeChat(ctx, { involvement: 'autopilot', budgetMax: 90000000 });
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', true);
      await ctx.admin.query(
        `insert into public.autopilot_runs (request_id, buyer_user_id, control_state, ceiling_minor, target_minor, max_rounds)
         values ($1, $2, 'AUTOPILOT_ACTIVE', 90000000, 3000000, 3)`,
        [x.requestId, x.buyer],
      );
      const turn = async (m) => (await svc(ctx.as, 'select public.agent_hub_autopilot_turn($1, $2) as r', [x.conversationId, m])).rows[0].r;
      assert.equal((await turn('My price is 60,000')).sent, true);
      const stop = await turn('I cannot, final price');
      assert.equal(stop.stop_reason, 'vendor_refused', JSON.stringify(Object.keys(stop)));
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
    },
  },
  {
    name: 'the read-only report runs, flags a quote that differs from the vendor\'s words, and returns counts only',
    async run(ctx) {
      const x = await makeChat(ctx, { amount: 4000000 });
      await ctx.admin.query("update public.quotes set message = 'My price is 45k' where request_id = $1", [x.requestId]);
      const sql = readFileSync(join(repo, 'docs/sql/wrongly-read-amounts.sql'), 'utf8');
      const results = await ctx.admin.query(sql);
      const rows = results.find((r) => r.command === 'SELECT').rows;
      assert.deepEqual(Object.keys(rows[0]).sort(), ['channel', 'n', 'record', 'status', 'verdict']);
      assert.ok(rows.some((r) => r.record === 'quote' && r.verdict === 'differs_from_vendor_words'), JSON.stringify(rows));
    },
  },
];
