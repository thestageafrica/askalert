/** Scenario 575: the track and the banner say exactly what the rows say. */
import assert from 'node:assert/strict';
import { rpc, withSetting } from '../p44-fixtures.mjs';
import { activeFriend, clearedFriend, friend, person, plugOff, plugOn, referrer, check, referralOf } from '../p45-fixtures.mjs';

export const title = 'Plug Track: what the screens are told';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const track = (ctx, who, mode = 'buyer') => rpc(ctx, who, `select public.my_plug_track('${mode}') as r`);
const banner = (ctx, who) => rpc(ctx, who, "select public.my_plug_banner('buyer') as r");
const step = (t, n) => t.steps.find((s) => s.step === n);
const statuses = (t) => t.steps.map((s) => s.rewards.map((r) => r.status).join('+'));

export const tests = [
  {
    name: 'a new person: step 1 is reached, and the bar reads 0 of 1 for step 2',
    async run(ctx) {
      const a = await person(ctx, { verified: true });
      const b = await banner(ctx, a);
      assert.deepEqual([b.step, b.total, b.have, b.need], [2, 5, 0, 1]);
      const t = await track(ctx, a);
      assert.equal(t.next, 2);
      assert.deepEqual(statuses(t), ['earned', 'in_progress', 'locked', 'locked', 'locked+locked']);
      assert.deepEqual([step(t, 1).rewards[0].new, step(t, 1).rewards[0].text], [true, '₦200 credit']);
      assert.deepEqual(t.friends, []);
      const fresh = await person(ctx);
      assert.deepEqual([(await banner(ctx, fresh)).step, (await track(ctx, fresh)).next], [1, 1]);
    },
  },
  {
    name: 'waiting with its real date, earned, used and reversed, each as the rows have it',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await friend(ctx, a.code);
      await check(ctx, f);
      let t = await track(ctx, a);
      assert.equal(step(t, 2).rewards[0].status, 'waiting');
      const r = await referralOf(ctx, f);
      assert.equal(new Date(step(t, 2).rewards[0].date).getTime(), new Date(r.verified_at).getTime() + 7 * 86_400_000);
      assert.equal(step(t, 2).have, 0, 'no head start');
      const b = await referrer(ctx);
      await activeFriend(ctx, b.code);
      t = await track(ctx, b);
      assert.deepEqual([step(t, 2).rewards[0].status, t.next, step(t, 3).have, step(t, 3).need], ['earned', 3, 1, 3]);
      assert.equal(step(t, 3).rewards[0].status, 'in_progress');
      await ctx.admin.query("update public.plug_rewards set status = 'USED', used_minor = amount_minor where user_id = $1 and step = 2", [b.userId]);
      assert.equal(step(await track(ctx, b), 2).rewards[0].status, 'used');
      await ctx.admin.query("update public.plug_rewards set status = 'CLAWED_BACK' where user_id = $1 and step = 2", [b.userId]);
      await ctx.admin.query("update public.plug_referrals set status = 'REVERSED', reversed_at = now(), reverse_reason_code = 'refunded' where referrer_user_id = $1", [b.userId]);
      t = await track(ctx, b);
      assert.deepEqual([step(t, 2).rewards[0].status, t.friends[0].status], ['reversed', 'REVERSED']);
    },
  },
  {
    name: 'a friend is a number in a list until they turn their first name on, and never more than a first name',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await activeFriend(ctx, a.code);
      await ctx.admin.query("update public.profiles set display_name = 'Ngozi Okafor' where id = $1", [f.userId]);
      let t = await track(ctx, a);
      const [{ joined_at: joined, ...rest }] = t.friends;
      assert.deepEqual([t.friends.length, rest], [1, { n: 1, status: 'ACTIVE', name: null, checking: false }]);
      assert.ok(!Number.isNaN(Date.parse(joined)), 'the date the friend joined (migration 534)');
      assert.equal(await rpc(ctx, f, 'select public.plug_share_name(true) as r'), true);
      t = await track(ctx, a);
      assert.equal(t.friends[0].name, 'Ngozi');
      const text = JSON.stringify(t);
      assert.ok(!/Okafor|\+234|margin|commission|value_minor/i.test(text) && !text.includes(f.userId));
      await rpc(ctx, f, 'select public.plug_share_name(false) as r');
      assert.equal((await track(ctx, a)).friends[0].name, null);
    },
  },
  {
    name: 'a used-up budget and paused invites are said, and a seen reward is new once',
    async run(ctx) {
      const a = await referrer(ctx);
      await clearedFriend(ctx, a.code);
      await rpc(ctx, a, "select public.plug_seen_reward('buyer') as r");
      assert.ok((await track(ctx, a)).steps.every((s) => s.rewards.every((r) => !r.new)));
      await withSetting(ctx, 'plug_budget', 0, async () => assert.equal((await track(ctx, a)).budget_used, true));
      await ctx.admin.query("update public.feature_switches set enabled = false where key = 'plug_referral_code_field'");
      assert.equal((await track(ctx, a)).paused, true);
      await plugOn(ctx);
      assert.equal((await track(ctx, a)).paused, false);
    },
  },
  {
    name: 'the Prize Draw step is there only with its switch, and nobody reads another person’s track',
    async run(ctx) {
      const a = await referrer(ctx);
      assert.equal(step(await track(ctx, a), 6), undefined);
      await assert.rejects(track(ctx, a, 'vendor'), /not_a_vendor/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.my_plug_track('buyer')")), /permission denied/);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: a.userId }, (c) => c.query('select * from public.plug_people')), /permission denied/);
      await plugOff(ctx);
    },
  },
];
