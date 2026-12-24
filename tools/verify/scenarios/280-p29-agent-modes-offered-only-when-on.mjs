import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignHighRequestPlan } from '../helpers.mjs';
import { call, makeWorld } from '../p13x-fixtures.mjs';
import { setFlag } from '../p23x-fixtures.mjs';

export const title = 'Assist and Autopilot can only be asked for while their switch is on';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const NAME = '20261211000232_agent_modes_offered_only_when_on';
const flags = async (as) => (await as({ role: 'anon' }, (c) => c.query('select public.public_agent_modes() as r'))).rows[0].r;

async function buyer(ctx) {
  const world = await makeWorld(ctx, { budgetMax: 9000000 });
  await assignHighRequestPlan(ctx.admin, world.buyer);
  const row = (await ctx.admin.query('select category_slug, need_payload from public.requests where id = $1', [world.created.request_id])).rows[0];
  let n = 0;
  return async (involvement) => {
    n += 1;
    const payload = {
      title: `Ask ${n}`,
      ...(involvement ? { involvement } : {}),
      structured: { ...row.need_payload.structured, involvement: undefined, startDate: `2030-02-${String(10 + n)}` },
    };
    const res = await call(ctx.as, world.buyer, "select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, null, null) as r", [
      row.category_slug,
      JSON.stringify(payload),
    ]);
    const id = res.rows[0].r.request_id;
    return (await ctx.admin.query("select need_payload->>'involvement' as m from public.requests where id = $1", [id])).rows[0].m;
  };
}

export const tests = [
  {
    name: 'switches off: a forced Assist or Autopilot request is refused with a clear message, and no mode means Match',
    async run(ctx) {
      const ask = await buyer(ctx);
      await setFlag(ctx.admin, 'ASSIST_ENABLED', false);
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
      assert.deepEqual(await flags(ctx.as), { assist: false, autopilot: false });
      await assert.rejects(ask('assist'), /Assist is not available right now\. Choose Match or Relay\./);
      await assert.rejects(ask('autopilot'), /Autopilot is not available right now/);
      assert.equal(await ask(null), 'match');
      assert.equal(await ask('relay'), 'relay');
    },
  },
  {
    name: 'switches on: both are accepted, and the rollback restores the old behaviour',
    async run(ctx) {
      const ask = await buyer(ctx);
      await setFlag(ctx.admin, 'ASSIST_ENABLED', true);
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', true);
      assert.deepEqual(await flags(ctx.as), { assist: true, autopilot: true });
      assert.equal(await ask('assist'), 'assist');
      await setFlag(ctx.admin, 'ASSIST_ENABLED', false);
      await setFlag(ctx.admin, 'AGENT_AUTOPILOT_ENABLED', false);
      await ctx.admin.query(sqlFile('rollbacks', `${NAME}.down.sql`));
      assert.equal(await ask('assist'), 'assist');
      await ctx.admin.query(sqlFile('migrations', `${NAME}.sql`));
      await assert.rejects(ask('assist'), /mode_not_available/);
    },
  },
];
