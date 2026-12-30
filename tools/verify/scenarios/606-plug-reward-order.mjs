/** Scenario 606: reward credit is spent and taken back in one order (migration 520): the oldest first, then the lower step, then the id. */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { placed, plugOn, referrer, refresh, rewards, run, wallet } from '../p45-fixtures.mjs';

const NAME = '20261211000520_plug_reward_order';
export const title = 'Plug Track: the order in which reward credit is spent and taken back';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };

const spend = (ctx, who, amount) =>
  ctx.admin.query("select public.credit_ledger_apply($1, 'buyer', 'spend', $2, 'For this test', $3)", [who.userId, amount, `spend:${who.userId}`]);
const reverse = async (ctx, who) => {
  await ctx.admin.query("update public.plug_referrals set status = 'REVERSED', reversed_at = now() where referrer_user_id = $1", [who.userId]);
  await refresh(ctx, who);
};
/** A person whose rewards came in one go. Step 1 gives 20000, step 2 gives 30000 and step 3, with three friends, 100000. */
async function together(ctx, friends = 1) {
  const who = await referrer(ctx);
  for (let i = 0; i < friends; i += 1) await placed(ctx, who, 'ACTIVE');
  await refresh(ctx, who);
  const got = await rewards(ctx, who);
  assert.deepEqual(got.map((r) => r.step), friends === 3 ? [1, 2, 3] : [1, 2]);
  assert.equal(new Set(got.map((r) => r.vested_at.getTime())).size, 1, 'they came at the same moment');
  return { who, idsAgainstSteps: got[1].id < got[0].id };
}
const older = (ctx, who, step) =>
  ctx.admin.query("update public.plug_rewards set vested_at = vested_at - interval '1 day' where user_id = $1 and step = $2", [who.userId, step]);
const used = async (ctx, who) => (await rewards(ctx, who)).map((r) => [r.step, r.used_minor]);
const eventOrder = async (ctx, who, event) => (await ctx.admin.query(
  'select w.step from public.plug_reward_events e join public.plug_rewards w on w.id = e.reward_id where e.user_id = $1 and e.event = $2 order by e.id', [who.userId, event])).rows.map((r) => r.step);

export const tests = [
  {
    name: 'rewards that came together: the lower step is spent first, whatever their ids, and a reversal always leaves the same balance',
    async run(ctx) {
      let against = 0;
      for (let i = 0; i < 24; i += 1) {
        const { who, idsAgainstSteps } = await together(ctx);
        against += idsAgainstSteps ? 1 : 0;
        await spend(ctx, who, 25000);
        assert.deepEqual(await used(ctx, who), [[1, 20000], [2, 5000]]);
        await reverse(ctx, who);
        const two = (await rewards(ctx, who)).find((r) => r.step === 2);
        assert.deepEqual([two.status, two.debt_minor], ['CLAWED_BACK', 5000]);
        assert.equal(await wallet(ctx, who), 0);
      }
      assert.ok(against > 0, 'no pair had its ids against its steps, so this proved nothing');
    },
  },
  {
    name: 'an older reward is spent before a lower step',
    async run(ctx) {
      const { who } = await together(ctx);
      await older(ctx, who, 2);
      await spend(ctx, who, 25000);
      assert.deepEqual(await used(ctx, who), [[1, 0], [2, 25000]]);
    },
  },
  {
    name: 'rewards are taken back in the same order: the oldest first, then the lower step',
    async run(ctx) {
      const { who } = await together(ctx, 3);
      await reverse(ctx, who);
      assert.deepEqual(await eventOrder(ctx, who, 'clawed_back'), [2, 3]);
      const b = await together(ctx, 3);
      await older(ctx, b.who, 3);
      await reverse(ctx, b.who);
      assert.deepEqual(await eventOrder(ctx, b.who, 'clawed_back'), [3, 2]);
      assert.equal(await wallet(ctx, b.who), 20000, 'the reward for their own number stays');
    },
  },
  {
    name: 'rewards that end on the same day end in the same order',
    async run(ctx) {
      const { who } = await together(ctx, 3);
      await older(ctx, who, 3);
      await ctx.admin.query("update public.plug_rewards set expires_at = date_trunc('day', now()) - interval '1 day' where user_id = $1", [who.userId]);
      assert.equal((await run(ctx)).failed, 0);
      assert.deepEqual(await eventOrder(ctx, who, 'expired'), [3, 1, 2]);
      assert.equal(await wallet(ctx, who), 0);
    },
  },
  {
    name: 'the id is the last tie-break; the browser still cannot call these functions; the migration rolls back and goes on again',
    async run(ctx) {
      const source = async () => (await ctx.admin.query("select string_agg(prosrc, '' order by proname) as s from pg_proc where proname in ('plug_reward_spend', 'plug_refresh', 'plug_run')")).rows[0].s;
      const open = async () => (await ctx.admin.query(`select count(*)::int as n from pg_proc p, unnest(array['anon', 'authenticated']) r
        where p.proname in ('plug_reward_spend', 'plug_refresh', 'plug_run') and has_function_privilege(r, p.oid, 'execute')`)).rows[0].n;
      const after = await source();
      assert.match(after, /order by vested_at, step, id for update loop/);
      assert.match(after, /order by expires_at, vested_at, step, id limit/);
      assert.equal(await open(), 0);
      await ctx.admin.query(club.migration(NAME, true));
      const before = await source();
      assert.match(before, /order by vested_at, id for update loop/);
      // The words docs/DEPLOY_MANIFEST.md looks for before 520 is pushed.
      assert.ok(before.includes('x(step, kind, value, needs, friends) order by 1, 2 desc'));
      assert.ok(before.includes('order by expires_at limit greatest(p_limit, 1)'));
      await ctx.admin.query(club.migration(NAME));
      assert.equal(await source(), after);
      assert.equal(await open(), 0);
    },
  },
];
