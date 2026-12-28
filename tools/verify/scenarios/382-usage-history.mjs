import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, newBuyer as newBuyerId } from '../p13x-fixtures.mjs';
import { cleanup, one } from '../p35-fixtures.mjs';

export const title = 'Usage history: ranges, own rows in one mode, paging, figures and reconciliation';

const newBuyer = async (admin) => ({ userId: await newBuyerId(admin) });
const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const sql = (down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000352_usage_history${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
const flip = async (ctx, on) => one(ctx, await staff(ctx, 'admin_super'), "select public.admin_set_feature_switch('usage_history', $1, 'scenario') as r", [on]);
const move = (ctx, who, type, amount, key) => ctx.admin.query(
  "select public.credit_ledger_apply($1, 'buyer', $2, $3, 'scenario', $4, null, $5::jsonb)", [who.userId, type, amount, key, JSON.stringify({ action: 'relay_message' })]);
const history = (ctx, who, args = '') => one(ctx, who, `select public.get_usage_history('buyer'${args}) as r`, []);

export const tests = [
  {
    name: 'ranges roll back on the Lagos clock, and a custom range is at most 12 months',
    async run(ctx) {
      const range = async (preset, now) => (await ctx.admin.query('select * from public.usage_range($1, null, null, $2)', [preset, now])).rows[0].range_from.toISOString();
      assert.equal(await range('1m', '2027-01-31T14:20:00Z'), '2026-12-31T14:20:00.000Z');
      assert.equal(await range('1m', '2027-03-31T14:20:00Z'), '2027-02-28T14:20:00.000Z');
      assert.equal(await range('2w', '2027-01-31T23:30:00Z'), '2027-01-17T23:30:00.000Z');
      const custom = (from, to) => ctx.admin.query("select * from public.usage_range('custom', $1, $2)", [from, to]);
      await custom('2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z');
      await assert.rejects(() => custom('2025-01-01T00:00:00Z', '2026-12-31T00:00:00Z'), /range_invalid/);
      await assert.rejects(() => custom('2026-12-31T00:00:00Z', '2026-01-01T00:00:00Z'), /range_invalid/);
      await assert.rejects(() => range('9y', '2027-01-01T00:00:00Z'), /range_invalid/);
    },
  },
  {
    name: 'off until switched on; then a user sees their own rows in that mode only, page by page',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const other = await newBuyer(ctx.admin);
      await assert.rejects(() => history(ctx, buyer), /feature_off/);
      await flip(ctx, true);
      await move(ctx, buyer, 'grant', 100000, `scn:${buyer.userId}:a`);
      await move(ctx, buyer, 'spend', 500, `scn:${buyer.userId}:b`);
      await move(ctx, buyer, 'spend', 700, `scn:${buyer.userId}:c`);
      await move(ctx, other, 'grant', 999, `scn:${other.userId}:a`);
      await call(ctx.as, buyer, "select public.consume_entitlement($1, 'buyer', 'create_request')", [buyer.userId]);
      await ctx.admin.query("insert into public.usage_events (user_id, type, units, est_cost_minor, mode) values ($1, 'ai_call', 1, 4321, 'buyer')", [buyer.userId]);

      const all = await history(ctx, buyer);
      const spent = all.rows.filter((r) => r.kind === 'credits_spent');
      assert.deepEqual(spent.map((r) => r.credits).sort(), [-500, -700]);
      assert.ok(all.rows.some((r) => r.kind === 'allowance_used' && r.feature_key === 'request'));
      assert.doesNotMatch(JSON.stringify(all), /4321|999|ai_call/);
      assert.equal((await one(ctx, buyer, "select public.get_usage_history('vendor') as r", [])).rows.filter((r) => r.kind.startsWith('credits')).length, 0);

      const seen = [];
      let page = await history(ctx, buyer, ", '1m', null, null, null, null, null, null, 2");
      while (page.rows.length) {
        seen.push(...page.rows.map((r) => r.id));
        const last = page.rows.at(-1);
        page = await one(ctx, buyer, "select public.get_usage_history('buyer', '1m', null, null, null, null, $1, $2, 2) as r", [last.occurred_at, last.id]);
      }
      assert.deepEqual(seen, all.rows.map((r) => r.id));
      assert.equal((await history(ctx, buyer, ", '1m', null, null, 'credits_spent'")).rows.length, 2);

      const sum = await one(ctx, buyer, "select public.get_usage_summary('buyer') as r", []);
      assert.deepEqual([sum.spent, sum.bought, sum.allowance_used], [1200, 0, 1]);
      assert.equal(sum.plan.walletBalanceMinor, 98800);
      assert.equal(sum.daily.length, 1);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.get_usage_history('buyer')")), /permission denied/);
      await assert.rejects(() => call(ctx.as, buyer, "select * from public.usage_rows($1, 'buyer')", [other.userId]), /permission denied/);
    },
  },
  {
    name: 'a wallet that does not add up is reported, to the right staff only',
    async run(ctx) {
      const finance = await staff(ctx, 'admin_finance');
      const list = () => one(ctx, finance, 'select public.admin_wallet_mismatches() as r', []);
      const buyer = await newBuyer(ctx.admin);
      await move(ctx, buyer, 'grant', 5000, `scn:${buyer.userId}:a`);
      assert.ok(!(await list()).some((w) => w.user_id === buyer.userId));
      await ctx.admin.query('update public.credit_wallets set balance_minor = 4000 where user_id = $1', [buyer.userId]);
      const bad = (await list()).find((w) => w.user_id === buyer.userId);
      assert.deepEqual([bad.balance_minor, bad.ledger_minor], [4000, 5000]);
      await assert.rejects(() => call(ctx.as, buyer, 'select public.admin_wallet_mismatches()'), /permission_denied/);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(sql(true));
      await ctx.admin.query(sql(false));
      await flip(ctx, false);
    },
  },
  cleanup,
];
