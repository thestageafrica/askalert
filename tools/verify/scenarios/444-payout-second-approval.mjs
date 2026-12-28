import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addBank, cleanup, job, one, payoutRow, setSwitch } from '../p35-fixtures.mjs';

export const title = 'Second approver: a large payout is released by two different people, on every path';

const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const rule = (ctx, enabled, threshold = 100000) =>
  ctx.admin.query("update public.payout_approval_settings set enabled = $1, threshold_minor = $2, expiry_hours = 48 where id = 'default'", [enabled, threshold]);
const release = (ctx, who, x, route = null) => one(ctx, who, 'select public.admin_release_payout($1, $2, $3) as r', [x.payoutId, 'test', route]);
/** A call by someone who entered an authenticator code this many minutes ago. */
const after = (ctx, who, minutes, sql, params) =>
  ctx.as({ role: 'authenticated', sub: who.userId, amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - minutes * 60 }] },
    async (c) => (await c.query(sql, params)).rows[0].r);
const approve = (ctx, who, id, minutes = 1) => after(ctx, who, minutes, 'select public.admin_approve_payout($1) as r', [id]);
const requests = async (ctx, x) =>
  (await ctx.admin.query('select * from public.payout_approvals where payout_id = $1 order by requested_at', [x.payoutId])).rows;
const status = async (ctx, x) => (await payoutRow(ctx, x.payoutId)).status;
const fresh = async (ctx) => {
  await setSwitch(ctx, false);
  return job(ctx);
};

export const tests = [
  {
    name: 'off by default: one press releases, as before',
    async run(ctx) {
      const s = (await ctx.admin.query('select * from public.payout_approval_settings')).rows[0];
      assert.deepEqual([s.enabled, Number(s.threshold_minor), s.expiry_hours], [false, 10000000, 48]);
      const x = await fresh(ctx);
      assert.equal((await release(ctx, x.world.ops, x)).status, 'processing');
      assert.deepEqual(await requests(ctx, x), []);
    },
  },
  {
    name: 'below the threshold nothing changes',
    async run(ctx) {
      await rule(ctx, true, 10000000);
      const x = await fresh(ctx);
      assert.equal((await release(ctx, x.world.ops, x)).status, 'processing');
      assert.deepEqual(await requests(ctx, x), []);
    },
  },
  {
    name: 'at or above it: a request, and only a different super admin or finance with a fresh code releases it',
    async run(ctx) {
      await rule(ctx, true);
      const [asker, other, sup] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_super')];
      const x = await fresh(ctx);
      await assert.rejects(() => release(ctx, x.world.ops, x), /second_approval_required/);
      for (const role of ['admin_support', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(() => release(ctx, who, x), /permission_denied/);
      }
      const asked = await release(ctx, asker, x);
      assert.equal(asked.status, 'waiting_approval');
      assert.equal((await release(ctx, other, x)).approval_id, asked.approval_id, 'a second press is not an approval');
      assert.equal(await status(ctx, x), 'pending');
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(() => approve(ctx, who, asked.approval_id), /permission_denied/);
      }
      await assert.rejects(() => approve(ctx, asker, asked.approval_id), /own_request/);
      await assert.rejects(() => call(ctx.as, other, 'select public.admin_approve_payout($1)', [asked.approval_id]), /fresh_code_required/);
      await assert.rejects(() => approve(ctx, other, asked.approval_id, 11), /fresh_code_required/);
      assert.equal((await approve(ctx, sup, asked.approval_id)).status, 'processing');
      const po = await payoutRow(ctx, x.payoutId);
      assert.deepEqual([po.status, po.released_by], ['processing', sup.userId]);
      assert.deepEqual((await requests(ctx, x)).map((r) => [r.status, r.used_at !== null]), [['approved', true]]);
      assert.deepEqual(await approve(ctx, other, asked.approval_id), { ok: false, code: 'approved' });

      const y = await fresh(ctx);
      const own = await release(ctx, sup, y);
      await assert.rejects(() => approve(ctx, sup, own.approval_id), /own_request/, 'a super admin cannot either');
    },
  },
  {
    name: 'by bank transfer: approved only while the transfer switch allows it',
    async run(ctx) {
      await rule(ctx, true);
      await setSwitch(ctx, true);
      const [asker, other] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_finance')];
      try {
        const x = await job(ctx);
        const asked = await release(ctx, asker, x, 'transfer');
        assert.equal(asked.route, 'transfer', JSON.stringify(asked));
        await setSwitch(ctx, false);
        await assert.rejects(() => approve(ctx, other, asked.approval_id), /transfer_off/);
        await setSwitch(ctx, true);
        assert.equal((await approve(ctx, other, asked.approval_id)).status, 'processing');
        assert.equal((await payoutRow(ctx, x.payoutId)).method, 'transfer');
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'a change of amount or bank account, or a stop, makes the request void',
    async run(ctx) {
      await rule(ctx, true);
      const [asker, other] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_finance')];
      for (const [change, reason] of [
        [(x) => ctx.admin.query('update public.payouts set amount_minor = amount_minor - 100 where id = $1', [x.payoutId]), 'payout_changed'],
        [(x) => ctx.admin.query("update public.vendor_bank_accounts set account_last4 = '9999' where vendor_profile_id = $1", [x.vendor.profileId]), 'bank_account_changed'],
        [(x) => ctx.admin.query('update public.payouts set frozen = true where id = $1', [x.payoutId]), 'payout_stopped'],
        [(x) => ctx.admin.query('update public.payouts set settled_minor = 1 where id = $1', [x.payoutId]), 'settlement_changed'],
      ]) {
        const x = await fresh(ctx);
        const asked = await release(ctx, asker, x);
        await change(x);
        const done = await approve(ctx, other, asked.approval_id);
        assert.equal(done.ok, false, reason);
        const [r] = await requests(ctx, x);
        assert.deepEqual([r.status, r.reason], ['void', reason]);
        assert.equal(await status(ctx, x), 'pending', reason);
      }
      const y = await fresh(ctx);
      const first = await release(ctx, asker, y);
      await addBank(ctx, y.vendor);
      await ctx.admin.query("update public.vendor_bank_accounts set account_name = 'Another Name' where vendor_profile_id = $1", [y.vendor.profileId]);
      assert.notEqual((await release(ctx, asker, y)).approval_id, first.approval_id, 'it starts again');
    },
  },
  {
    name: 'an unanswered request expires; reject needs a reason; cancel is for the requester or a super admin',
    async run(ctx) {
      await rule(ctx, true);
      const [asker, other, sup] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_super')];
      const reject = (who, id, why) => one(ctx, who, 'select public.admin_reject_payout_approval($1, $2) as r', [id, why]);
      const cancel = (who, id) => one(ctx, who, 'select public.admin_cancel_payout_approval($1) as r', [id]);
      const x = await fresh(ctx);
      const late = await release(ctx, asker, x);
      await ctx.admin.query("update public.payout_approvals set expires_at = now() - interval '1 second' where id = $1", [late.approval_id]);
      assert.deepEqual(await approve(ctx, other, late.approval_id), { ok: false, code: 'expired' });
      assert.equal(await status(ctx, x), 'pending');
      const again = await release(ctx, asker, x);
      await assert.rejects(() => reject(other, again.approval_id, 'too short'), /reason_required/);
      await assert.rejects(() => reject(asker, again.approval_id, 'long enough reason'), /own_request/);
      await assert.rejects(() => cancel(other, again.approval_id), /permission_denied/);
      assert.equal((await reject(other, again.approval_id, 'long enough reason')).ok, true);
      const third = await release(ctx, asker, x);
      assert.equal((await cancel(asker, third.approval_id)).ok, true);
      const fourth = await release(ctx, asker, x);
      assert.equal((await cancel(sup, fourth.approval_id)).ok, true);
      assert.deepEqual((await requests(ctx, x)).map((r) => r.status), ['expired', 'rejected', 'cancelled', 'cancelled']);
    },
  },
  {
    name: 'no other path releases it: by hand, the scheduled run, a retry, a direct write',
    async run(ctx) {
      await rule(ctx, true);
      const sup = await staff(ctx, 'admin_super');
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'failed')");
      const x = await fresh(ctx);
      const manual = () => call(ctx.as, sup, 'select public.admin_mark_payout_paid_manually($1, $2, $3)', [x.payoutId, 'paid from the company account', 'TRF-444-A']);
      await assert.rejects(manual, /second_approval_required/);
      await assert.rejects(() => ctx.admin.query("update public.payouts set status = 'processing' where id = $1", [x.payoutId]), /second_approval_required/);
      await assert.rejects(() => ctx.admin.query("update public.payouts set status = 'paid' where id = $1", [x.payoutId]), /second_approval_required/);

      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic' where id = 'default'");
      try {
        await ctx.admin.query('select public.release_due_payouts()');
        assert.equal(await status(ctx, x), 'pending', 'the scheduled run leaves it');
        await rule(ctx, false);
        await ctx.admin.query('select public.release_due_payouts()');
        assert.equal(await status(ctx, x), 'processing', 'and releases it with the rule off');
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual' where id = 'default'");
        await rule(ctx, true);
      }

      await ctx.admin.query("update public.payouts set status = 'failed', released_at = null where id = $1", [x.payoutId]);
      await one(ctx, sup, 'select public.admin_retry_payout($1) as r', [x.payoutId]);
      assert.equal((await release(ctx, sup, x)).status, 'waiting_approval', 'a retry is asked for again');

      const y = await fresh(ctx);
      const told = await svc(ctx.as, "select public.service_payout_transfer_event($1, 'SUCCESSFUL', '4440') as r", [y.reference]);
      assert.equal(told.rows[0].r.ok, true, 'money a provider says it moved is still recorded');
      assert.equal(await status(ctx, y), 'paid');
      await rule(ctx, false);
    },
  },
  cleanup,
];
