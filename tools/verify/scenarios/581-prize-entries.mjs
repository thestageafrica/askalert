/** Scenario 581: Prize Draw tickets. How they are earned, lost and frozen. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { dispute, resolve, row, rpc } from '../p44-fixtures.mjs';
import { check, clearedFriend, person, placed, plugOn, referralOf, referrer } from '../p45-fixtures.mjs';
import { agree, back, boss as makeBoss, campaign, card, clean, liveCampaign, run, setDraw, tickets, toFreeze } from '../p46-fixtures.mjs';

export const title = 'Prize Draw: tickets, the cap, taking back and the freeze';
export const setup = async (ctx) => {
  await clearTestCatalog(ctx.admin);
  await plugOn(ctx);
  const boss = await makeBoss(ctx);
  return { boss };
};
const removed = async (ctx, id) => (await ctx.admin.query("select removed_reason as r from public.prize_entries where campaign_id = $1 and status = 'REMOVED' order by ticket_number", [id])).rows.map((r) => r.r);
const cleared = async (ctx, a, n) => { const out = []; for (let i = 0; i < n; i += 1) out.push(await placed(ctx, a, 'CLEARED')); return out; };
const start = async (ctx, more) => { await clean(ctx); const id = await liveCampaign(ctx, ctx.boss, more); await setDraw(ctx, true); return id; };

export const tests = [
  {
    name: 'nothing is made before the tick; then one ticket for five cleared friends, more for more, up to the cap',
    async run(ctx) {
      const id = await start(ctx);
      const a = await referrer(ctx);
      await cleared(ctx, a, 4);
      assert.deepEqual([(await card(ctx, a)).ready, (await card(ctx, a)).more], [false, 1]);
      await cleared(ctx, a, 1);
      const seen = await card(ctx, a);
      assert.deepEqual([seen.ready, seen.agreed, seen.tickets, seen.total], [true, false, [], 0]);
      await assert.rejects(rpc(ctx, a, 'select public.my_prize_claim($1, false, 1) as r', [id]), /adult_required/);
      await assert.rejects(rpc(ctx, a, 'select public.my_prize_claim($1, true, 2) as r', [id]), /terms_changed/);
      assert.deepEqual(await tickets(ctx, id), []);
      await agree(ctx, a, id);
      assert.deepEqual(await tickets(ctx, id, a), [1]);
      assert.equal((await row(ctx, 'select earned_from_cleared_count as n from public.prize_entries where campaign_id = $1', [id])).n, 5);
      const first = await card(ctx, a);
      assert.deepEqual([first.tickets, first.total, first.more], [[{ n: 1, new: true }], 1, 5]);
      assert.deepEqual((await card(ctx, a)).tickets, [{ n: 1, new: false }], 'a ticket is new once');
      // Now that the person agreed, the next ones come by themselves when a friend clears.
      const friends = await cleared(ctx, a, 14);
      await ctx.admin.query("update public.plug_referrals set status = 'FIRST_JOB_PAID' where id = $1", [(await referralOf(ctx, friends[0])).id]);
      await ctx.admin.query("update public.plug_referrals set status = 'CLEARED' where id = $1", [(await referralOf(ctx, friends[0])).id]);
      assert.deepEqual(await tickets(ctx, id, a), [1, 2, 3]);
      await cleared(ctx, a, 6);
      await agree(ctx, a, id);
      assert.deepEqual(await tickets(ctx, id, a), [1, 2, 3], 'the cap is three');
      assert.equal((await card(ctx, a)).more, null);
    },
  },
  {
    name: 'each friend counts once: a second draw needs new friends; a cancelled one gives them back',
    async run(ctx) {
      const one = await start(ctx, { entries_per_referrals: 2 });
      const a = await referrer(ctx);
      await cleared(ctx, a, 2);
      await agree(ctx, a, one);
      assert.equal((await tickets(ctx, one, a)).length, 1);
      const other = await liveCampaign(ctx, ctx.boss, { entries_per_referrals: 2, eligible_mode: 'vendor' });
      await assert.rejects(agree(ctx, a, other), /not_eligible/, 'a draw for vendors');
      await rpc(ctx, ctx.boss, "select public.admin_prize_cancel($1, 'No more stock left') as r", [one]);
      const two = await liveCampaign(ctx, ctx.boss, { entries_per_referrals: 2 });
      await agree(ctx, a, two);
      assert.equal((await tickets(ctx, two, a)).length, 1);
      await agree(ctx, a, two);
      assert.equal((await tickets(ctx, two, a)).length, 1, 'not twice for the same two');
    },
  },
  {
    name: 'a refund, a dispute lost and a smaller job after a refund each take the matching ticket out',
    async run(ctx) {
      const id = await start(ctx, { entries_per_referrals: 1, min_job_value_kobo: 3000000 });
      const refund = (f, amount) => ctx.admin.query("insert into public.refunds (payment_id, amount_minor, kind, status, reason) values ($1, $2, 'partial', 'pending', 'Test refund')", [f.x.payment.payment_id, amount]);
      const a = await referrer(ctx);
      const [f1, f2, f3] = [await clearedFriend(ctx, a.code), await clearedFriend(ctx, a.code), await clearedFriend(ctx, a.code)];
      await agree(ctx, a, id);
      assert.deepEqual(await tickets(ctx, id, a), [1, 2, 3]);
      await refund(f1, 4500000);
      await check(ctx, f1);
      assert.equal((await referralOf(ctx, f1)).status, 'REVERSED');
      assert.deepEqual(await tickets(ctx, id, a), [2, 3], 'at once');
      await resolve(ctx, f2.w.ops, await dispute(ctx, f2.x), 'refund_full');
      await check(ctx, f2);
      assert.equal((await referralOf(ctx, f2)).reverse_reason_code, 'dispute_lost');
      assert.deepEqual(await tickets(ctx, id, a), [3]);
      // Still a job for Plug Track, but too small for this draw.
      await refund(f3, 2000000);
      await check(ctx, f3);
      assert.equal((await referralOf(ctx, f3)).status, 'CLEARED');
      await card(ctx, a);
      assert.deepEqual(await tickets(ctx, id, a), []);
      assert.deepEqual(await removed(ctx, id), ['friend_lost', 'friend_lost', 'friend_lost']);
    },
  },
  {
    name: 'staff, people without a checked number and deleted accounts have no ticket',
    async run(ctx) {
      const id = await start(ctx, { entries_per_referrals: 1 });
      const a = await referrer(ctx);
      await cleared(ctx, a, 1);
      await agree(ctx, a, id);
      await assert.rejects(agree(ctx, await person(ctx), id), /not_eligible/);
      await ctx.admin.query("insert into public.user_roles (user_id, role, status) values ($1, 'admin_support', 'active')", [a.userId]);
      await assert.rejects(agree(ctx, a, id), /not_eligible/);
      await card(ctx, a);
      assert.deepEqual(await removed(ctx, id), ['not_eligible']);
    },
  },
  {
    name: 'two days before the end the tickets freeze: the hash and a public number still to come are published, and nothing moves after',
    async run(ctx) {
      const id = await start(ctx, { entries_per_referrals: 1 });
      const [a, b, late] = [await referrer(ctx), await referrer(ctx), await referrer(ctx)];
      const [fa] = await cleared(ctx, a, 2);
      await cleared(ctx, b, 1);
      await cleared(ctx, late, 1);
      await agree(ctx, a, id);
      await agree(ctx, b, id);
      await run(ctx);
      assert.equal((await campaign(ctx, id)).frozen_at, null, 'not yet');
      // A friend under review holds the freeze up until staff decide.
      await ctx.admin.query("update public.plug_referrals set review_flag = true, review_reason_code = 'burst' where invitee_user_id = $1", [fa.userId]);
      await toFreeze(ctx, id);
      assert.equal((await campaign(ctx, id)).frozen_at, null);
      assert.ok(await row(ctx, "select 1 as y from public.admin_notifications where dedupe_key like 'job-alert:prize_freeze:reviews_open:%'"));
      await ctx.admin.query('update public.plug_referrals set review_flag = false, review_reason_code = null where invitee_user_id = $1', [fa.userId]);
      await assert.rejects(agree(ctx, late, id), /entry_closed/, 'too late, frozen or not');
      await run(ctx);
      const c = await campaign(ctx, id);
      assert.ok(c.frozen_at);
      assert.equal(c.entries_count, 3);
      assert.equal(c.entries_hash, createHash('sha256').update('1,2,3').digest('hex'), 'anyone can work the hash out');
      const at = 1692803367 + (Number(c.drand_round) - 1) * 3;
      assert.ok(at >= c.ends_at.getTime() / 1000 + 3600 && at < c.ends_at.getTime() / 1000 + 3603, 'the round comes out an hour after the end');
      assert.ok(at > Date.now() / 1000, 'it does not exist yet');
      await ctx.admin.query("update public.plug_referrals set status = 'REVERSED', reverse_reason_code = 'refunded' where invitee_user_id = $1", [fa.userId]);
      await card(ctx, a);
      await run(ctx);
      assert.deepEqual(await tickets(ctx, id), [1, 2, 3]);
      await assert.rejects(ctx.admin.query('update public.prize_campaigns set drand_round = drand_round + 1 where id = $1', [id]), /prize_locked/);
      assert.equal((await row(ctx, 'select public.prize_freeze($1) as r', [id])).r, 'not_due', 'once');
      await back(ctx, id, 3);
      await run(ctx);
      assert.equal((await campaign(ctx, id)).status, 'CLOSED');
      await setDraw(ctx, false);
      assert.equal(await card(ctx, a), null, 'nothing is shown while the switch is off');
      await clean(ctx);
    },
  },
];
