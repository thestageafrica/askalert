/** Scenario 567: disputes, refunds and chargebacks, and what they do to a reward. */
import assert from 'node:assert/strict';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { dispute, resolve, row } from '../p44-fixtures.mjs';
import { attach, brief, check, clearedFriend, pastWarranty, placed, plugOff, plugOn, referralOf, referrer, refresh, rewards, wallet, workingFriend } from '../p45-fixtures.mjs';

export const title = 'Plug Track: disputes, refunds and taking a reward back';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const statusOf = async (ctx, f) => { const r = await referralOf(ctx, f); return [r.status, r.reverse_reason_code]; };
const refund = (ctx, f, amount) => ctx.admin.query("insert into public.refunds (payment_id, amount_minor, kind, status, reason) values ($1, $2, 'partial', 'pending', 'Test refund')", [f.x.payment.payment_id, amount]);

export const tests = [
  {
    name: 'an open dispute pauses clearing; decided for the vendor, the job clears',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await workingFriend(ctx, a.code);
      const id = await dispute(ctx, f.x);
      await pastWarranty(ctx, f);
      assert.equal(await check(ctx, f), 'FIRST_JOB_PAID');
      const four = (await rewards(ctx, a)).filter((r) => r.step === 4);
      assert.deepEqual(four.map((r) => [r.status, r.vests_at]), [['PENDING_VEST', null]], 'paused, and no date is promised while it is open');
      await resolve(ctx, f.w.ops, id, 'release_to_vendor');
      await ctx.admin.query("update public.payouts set frozen = false, review_status = null where booking_id = $1", [f.x.bookingId]);
      await pastWarranty(ctx, f);
      assert.equal(await check(ctx, f), 'CLEARED');
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT VESTED'));
    },
  },
  {
    name: 'decided for the buyer, the friend no longer counts and the waiting reward goes',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await workingFriend(ctx, a.code);
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT PENDING_VEST'));
      await resolve(ctx, f.w.ops, await dispute(ctx, f.x), 'refund_full');
      await check(ctx, f);
      assert.deepEqual(await statusOf(ctx, f), ['REVERSED', 'dispute_lost']);
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT CLAWED_BACK'));
      assert.equal(await check(ctx, f), 'REVERSED', 'and it stays that way');
    },
  },
  {
    name: 'part of the money back: it counts while enough stays paid, and not when too little is left',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await workingFriend(ctx, a.code);
      await refund(ctx, f, 1000000);
      await pastWarranty(ctx, f);
      assert.equal(await check(ctx, f), 'CLEARED');
      await refund(ctx, f, 3100000);
      await check(ctx, f);
      assert.deepEqual(await statusOf(ctx, f), ['REVERSED', 'below_minimum']);
    },
  },
  {
    name: 'a chargeback after clearing takes back what is left; what was spent is noted and not charged',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await clearedFriend(ctx, a.code);
      assert.equal(await wallet(ctx, a), 50000);
      await ctx.admin.query("select public.credit_ledger_apply($1, 'buyer', 'spend', 35000, 'An extra request', $2)", [a.userId, `t:${a.userId}`]);
      const spent = await rewards(ctx, a);
      assert.deepEqual(spent.filter((r) => r.step < 3).map((r) => [r.step, r.used_minor, r.status]), [[1, 20000, 'USED'], [2, 15000, 'VESTED']]);
      await ctx.admin.query("insert into public.payment_fee_events (payment_id, kind, amount_minor, ref) values ($1, 'chargeback', 4500000, 'cb-test')", [f.x.payment.payment_id]);
      await check(ctx, f);
      assert.deepEqual(await statusOf(ctx, f), ['REVERSED', 'chargeback']);
      const two = (await rewards(ctx, a)).find((r) => r.step === 2);
      assert.deepEqual([two.status, two.debt_minor], ['CLAWED_BACK', 15000]);
      assert.equal(await wallet(ctx, a), 0);
      const h = (await ctx.admin.query("select * from public.usage_rows($1, 'buyer')", [a.userId])).rows;
      assert.equal(h.reduce((n, r) => n + r.credits, 0), 0);
      assert.deepEqual(h.filter((r) => r.kind === 'reward_debt').map((r) => r.value_minor), [15000]);
      assert.ok((await brief(ctx, a)).includes('1 WHATSAPP_REQUEST USED'), 'step 1 has nothing to do with the friend');
      // Another friend brings the step back, less what was already used.
      await placed(ctx, a, 'ACTIVE');
      await refresh(ctx, a);
      assert.equal(await wallet(ctx, a), 15000);
    },
  },
  {
    name: 'one of several friends reversed: a step stays while enough friends remain',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await clearedFriend(ctx, a.code);
      for (let i = 0; i < 3; i++) await placed(ctx, a, 'ACTIVE');
      await refresh(ctx, a);
      await refund(ctx, f, 4500000);
      await check(ctx, f);
      assert.deepEqual(await statusOf(ctx, f), ['REVERSED', 'refunded']);
      const now = await brief(ctx, a);
      assert.ok(now.includes('2 CREDIT VESTED') && now.includes('3 FEE_WAIVER VESTED') && now.includes('4 STARTER_DISCOUNT CLAWED_BACK'));
      assert.notEqual((await rewards(ctx, a)).find((r) => r.step === 2).source_referral_id, (await referralOf(ctx, f)).id);
    },
  },
  {
    name: 'a payout still under review waits; a friend who closes the account before the job counts is taken off',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await workingFriend(ctx, a.code);
      await pastWarranty(ctx, f);
      const n = (await ctx.admin.query("update public.payouts set review_status = 'pending' where booking_id = $1", [f.x.bookingId])).rowCount;
      assert.ok(n > 0);
      assert.equal(await check(ctx, f), 'FIRST_JOB_PAID');
      await ctx.admin.query("update public.payouts set review_status = 'approved' where booking_id = $1", [f.x.bookingId]);
      assert.equal(await check(ctx, f), 'CLEARED');
      const g = await placed(ctx, a, 'ACTIVE');
      await ctx.admin.query('update public.profiles set deletion_requested_at = now() where id = $1', [g.userId]);
      assert.equal(await check(ctx, g), 'REJECTED');
      assert.equal((await row(ctx, 'select active_count as n from public.plug_track_progress where user_id = $1', [a.userId])).n, 1);
      assert.equal(await attach(ctx, a, a.code), 'invalid');
      await clearTestCatalog(ctx.admin);
      await plugOff(ctx);
    },
  },
];
