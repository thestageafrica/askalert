/** Scenario 566: the track from the first friend to step 5. */
import assert from 'node:assert/strict';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { row } from '../p44-fixtures.mjs';
import { activeFriend, age, brief, check, clearedFriend, friend, pastWarranty, person, placed, plugOff, plugOn, referralOf, referrer, refresh, rewards, run, service, wallet, workingFriend } from '../p45-fixtures.mjs';

export const title = 'Plug Track: steps, waiting rewards and vesting';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const progress = (ctx, who) => row(ctx, 'select step_reached, joined_count, active_count, cleared_count from public.plug_track_progress where user_id = $1', [who.userId]);

export const tests = [
  {
    name: 'step 1 gives credit for one extra request, once, whichever side is opened',
    async run(ctx) {
      const a = await referrer(ctx);
      await refresh(ctx, a);
      await refresh(ctx, a);
      await refresh(ctx, a, 'vendor');
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED']);
      assert.deepEqual([await wallet(ctx, a), await wallet(ctx, a, 'vendor')], [20000, 0]);
      assert.equal((await row(ctx, "select entry_type from public.credit_ledger where user_id = $1", [a.userId])).entry_type, 'earn');
    },
  },
  {
    name: 'a verified friend is not enough: step 2 waits with a real date, then vests when the friend is active',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await friend(ctx, a.code);
      assert.equal((await referralOf(ctx, f)).status, 'VERIFIED');
      const waiting = (await rewards(ctx, a)).find((r) => r.step === 2);
      assert.equal(waiting.status, 'PENDING_VEST');
      const days = (waiting.vests_at - (await referralOf(ctx, f)).verified_at) / 86_400_000;
      assert.equal(Math.round(days), 7);
      assert.equal(await wallet(ctx, a), 20000, 'only step 1 so far');
      await age(ctx, f, 6);
      assert.equal(await check(ctx, f), 'VERIFIED');
      await age(ctx, f, 2);
      assert.equal(await check(ctx, f), 'ACTIVE');
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED']);
      assert.equal(await wallet(ctx, a), 50000);
      const told = (await ctx.admin.query("select title, body, url from public.notifications where user_id = $1 and event_type = 'plug.notice' order by created_at", [a.userId])).rows;
      assert.deepEqual(told.map((n) => n.title).sort(), ['A friend joined', 'You have a new reward', 'You have a new reward']);
      assert.match(told[2].body, /^₦300 credit\. Use it by \d/);
      assert.equal(told[2].url, '/app/plug/');
      assert.ok(!JSON.stringify(told).includes(a.code) && !JSON.stringify(told).includes(f.userId));
    },
  },
  {
    name: 'a friend with no request stays at verified, however long it takes',
    async run(ctx) {
      const a = await referrer(ctx);
      const quiet = await placed(ctx, a, 'VERIFIED');
      await age(ctx, quiet, 60);
      assert.equal(await check(ctx, quiet), 'VERIFIED');
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED']);
    },
  },
  {
    name: 'a paid job counts only when done and past its warranty; the smallest job setting holds',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await workingFriend(ctx, a.code, { done: false });
      let r = await referralOf(ctx, f);
      assert.deepEqual([r.status, r.first_paid_booking_id, r.clears_at], ['FIRST_JOB_PAID', f.x.bookingId, null]);
      const g = await workingFriend(ctx, a.code);
      r = await referralOf(ctx, g);
      assert.equal(r.status, 'FIRST_JOB_PAID');
      const b = await row(ctx, 'select completed_at, warranty_ends_at from public.bookings where id = $1', [g.x.bookingId]);
      assert.ok(r.clears_at >= b.warranty_ends_at && r.clears_at - b.completed_at >= 7 * 86_400_000 - 1000);
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT PENDING_VEST'));
      await pastWarranty(ctx, g);
      assert.equal(await check(ctx, g), 'CLEARED');
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT VESTED'));
      const small = await clearedFriend(ctx, a.code, { amount: 400000 });
      assert.equal((await referralOf(ctx, small)).status, 'FIRST_JOB_PAID');
    },
  },
  {
    name: 'three cleared friends reach step 5: a free plan month and credit; the wallet agrees with its history',
    async run(ctx) {
      const a = await referrer(ctx);
      await clearedFriend(ctx, a.code);
      await placed(ctx, a, 'CLEARED');
      await placed(ctx, a, 'CLEARED');
      await refresh(ctx, a);
      assert.deepEqual(await progress(ctx, a), { step_reached: 5, joined_count: 3, active_count: 3, cleared_count: 3 });
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED', '3 FEE_WAIVER VESTED', '4 STARTER_DISCOUNT VESTED', '5 STARTER_PLAN USED', '5 CREDIT VESTED']);
      assert.equal(await wallet(ctx, a), 20000 + 30000 + 100000 + 100000);
      const s = await row(ctx, "select plan_id, status, price_paid_minor, term_value_minor, ends_at - starts_at > interval '27 days' as month from public.subscriptions where user_id = $1 and plan_id = 'plan_buyer_starter'", [a.userId]);
      assert.deepEqual(s, { plan_id: 'plan_buyer_starter', status: 'active', price_paid_minor: 0, term_value_minor: 0, month: true });
      assert.equal((await row(ctx, "select public.plan_upgrade_credit($1, 'buyer') as r", [a.userId])).r, 0, 'a free month is worth nothing in an upgrade');
      const h = (await ctx.admin.query("select * from public.usage_rows($1, 'buyer')", [a.userId])).rows;
      assert.equal(h.reduce((n, r) => n + r.credits, 0), await wallet(ctx, a));
      assert.ok(h.filter((r) => r.kind === 'credits_earned').every((r) => r.source === 'earned' && r.value_minor === r.credits));
      assert.ok(h.some((r) => r.kind === 'reward_vested' && r.feature_key === 'starter_discount' && r.value_minor === 100000));
      assert.deepEqual(h.filter((r) => r.kind === 'plan_started' && r.feature_key === 'plan_buyer_starter').map((r) => [r.source, r.value_minor]), [['earned', 300000]]);
    },
  },
  {
    name: 'the same friend looked at many times, one by one or by the timer, gives each reward once',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await activeFriend(ctx, a.code);
      const before = [await brief(ctx, a), await wallet(ctx, a)];
      for (let i = 0; i < 3; i++) await check(ctx, f);
      const out = await run(ctx);
      assert.equal(out.failed, 0);
      await run(ctx);
      assert.deepEqual([await brief(ctx, a), await wallet(ctx, a)], before);
      assert.equal((await row(ctx, "select count(*)::int as n from cron.job where jobname = 'askalert-plug-track'")).n, 1);
      const who = await person(ctx);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query('select public.plug_run()')), /permission denied/);
      await service(ctx, 'select public.plug_run(1) as r');
    },
  },
  {
    name: 'rewards land on the side the code counts for',
    async run(ctx) {
      const a = await referrer(ctx);
      await placed(ctx, a, 'ACTIVE', 'vendor');
      await refresh(ctx, a, 'vendor');
      assert.deepEqual([await wallet(ctx, a), await wallet(ctx, a, 'vendor')], [0, 50000]);
      await clearTestCatalog(ctx.admin);
      await plugOff(ctx);
    },
  },
];
