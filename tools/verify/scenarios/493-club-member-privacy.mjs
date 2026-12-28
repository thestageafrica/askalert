import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: a member’s budget and ceiling stay theirs, and pickup codes come from a secure source';

export const tests = [
  {
    name: 'a ceiling given by fewer than three members is not shown, even to a super admin',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx);
      const say = async (ceiling) => club.one(ctx, await club.buyer(ctx), 'select public.club_set_interest($1, 1, $2) as r', [made.batchId, ceiling]);
      await say(1234500);
      await say(1234500);
      await say(7000000);
      const curve = async () => (await club.one(ctx, made.sup, 'select public.admin_club_demand($1) as r', [made.batchId])).curve;
      assert.deepEqual(await curve(), []);
      await say(1234500);
      assert.deepEqual(await curve(), [{ ceiling_minor: 1234500, units: 3 }]);
    },
  },
  {
    name: 'the pickup code is six digits from the secure generator',
    async run(ctx) {
      const codes = (await ctx.admin.query('select public.club_pickup_code() as c from generate_series(1, 300)')).rows.map((r) => r.c);
      assert.ok(codes.every((c) => /^\d{6}$/.test(c)));
      assert.ok(new Set(codes).size > 290);
      const def = (await ctx.admin.query("select pg_get_functiondef('public.admin_add_club_milestone(uuid,text,text,date,date)'::regprocedure) as d")).rows[0].d;
      assert.doesNotMatch(def, /random\(\) \*/);
    },
  },
  {
    name: 'the demonstration shipment takes interest from testers only, and the headline makes no price claim',
    async run(ctx) {
      const demo = 'c1ab0000-0000-4000-8000-000000000002';
      const me = await club.buyer(ctx);
      if (await club.row(ctx, 'club_batches', demo)) {
        await assert.rejects(() => club.interest(ctx, me, demo), /interest_closed/);
        await club.one(ctx, await club.staff(ctx, 'admin_super'), "select public.admin_set_club_tester($1, true, 'scenario') as r", [me.userId]);
        assert.equal((await club.interest(ctx, me, demo)).ok, true);
      }
      assert.doesNotMatch((await club.one(ctx, me, "select public.my_club('import') as r", [])).headline, /insider/i);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
