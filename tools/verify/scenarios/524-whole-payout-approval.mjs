/** Scenario 524: the second-person limit counts all the parts of a payout together (migration 448). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { finishWork, fresh, partRows, partsJob, releasePart, row, rpc, staff, startWork } from '../p44-fixtures.mjs';

export const title = 'Second approver on a payout in parts: the whole amount counts, on every path';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000448_whole_payout_approval${ext}`, import.meta.url), 'utf8');
const rule = (ctx, threshold, enabled = true) => ctx.admin.query('update public.payout_approval_settings set enabled = $1, threshold_minor = $2', [enabled, threshold]);
const statusOf = async (ctx, id) => (await row(ctx, 'select status from public.payouts where id = $1', [id])).status;
const whole = (parts) => parts.reduce((n, p) => n + p.amount_minor, 0);
/** A job in parts whose first part is ready to go. */
async function started(ctx) {
  const x = await partsJob(ctx);
  await startWork(ctx, x);
  return { ...x, parts: await partRows(ctx, x.bookingId) };
}

export const tests = [
  {
    name: 'every part is under the limit but the whole is not: each part waits for its own second person',
    async run(ctx) {
      const x = await started(ctx);
      const [finance, boss] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_super')];
      const total = whole(x.parts);
      assert.ok(x.parts.every((p) => p.amount_minor < total));
      await rule(ctx, total);
      try {
        const [a, b] = x.parts;
        const asked = await releasePart(ctx, finance, a.id);
        assert.equal(asked.status, 'waiting_approval');
        const seen = (await rpc(ctx, boss, 'select public.admin_payout_approvals($1) as r', [[a.id]])).requests[0];
        assert.deepEqual([seen.whole_minor, seen.part_count, seen.amount_minor < seen.whole_minor], [total, x.parts.length, true]);
        const queue = (await rpc(ctx, finance, "select public.admin_list_release_queue('all') as r")).rows;
        assert.equal(queue.find((r) => r.id === a.id).whole_minor, total);
        await assert.rejects(fresh(ctx, finance, 'select public.admin_approve_payout($1) as r', [asked.approval_id]), /own_request/);
        await fresh(ctx, boss, 'select public.admin_approve_payout($1) as r', [asked.approval_id]);
        assert.equal(await statusOf(ctx, a.id), 'processing');
        await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent')", [a.id]);
        await finishWork(ctx, x);
        const next = await releasePart(ctx, finance, b.id);
        assert.equal(next.status, 'waiting_approval', 'a part already paid still counts');
        assert.notEqual(next.approval_id, asked.approval_id);
        await assert.rejects(ctx.admin.query("update public.payouts set status = 'processing' where id = $1", [b.id]), /second_approval_required/, 'no way round it');
        await fresh(ctx, boss, 'select public.admin_approve_payout($1) as r', [next.approval_id]);
        assert.equal(await statusOf(ctx, b.id), 'processing');
      } finally {
        await rule(ctx, 10000000, false);
      }
    },
  },
  {
    name: 'one kobo under the limit, or the rule off: a part goes with one person',
    async run(ctx) {
      const finance = await staff(ctx, 'admin_finance');
      const x = await started(ctx);
      await rule(ctx, whole(x.parts) + 1);
      try {
        assert.equal((await releasePart(ctx, finance, x.parts[0].id)).status, 'processing');
        const y = await started(ctx);
        await rule(ctx, 1, false);
        assert.equal((await releasePart(ctx, finance, y.parts[0].id)).status, 'processing');
      } finally {
        await rule(ctx, 10000000, false);
      }
    },
  },
  {
    name: 'the automatic release leaves the parts of a large payout for people',
    async run(ctx) {
      const x = await started(ctx);
      const before = await row(ctx, "select payout_release_mode as m from public.booking_policy_settings where id = 'default'");
      await rule(ctx, whole(x.parts));
      try {
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic' where id = 'default'");
        await ctx.admin.query("update public.payouts set eligible_at = now() - interval '1 hour' where id = $1", [x.parts[0].id]);
        await ctx.admin.query('select public.release_due_payouts()');
        assert.equal(await statusOf(ctx, x.parts[0].id), 'pending');
        await rule(ctx, whole(x.parts) + 1);
        await ctx.admin.query('select public.release_due_payouts()');
        assert.equal(await statusOf(ctx, x.parts[0].id), 'processing');
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = $1 where id = 'default'", [before.m]);
        await rule(ctx, 10000000, false);
      }
    },
  },
  {
    name: 'the helper is not open to people, and the rollback goes back to one part at a time and forward again',
    async run(ctx) {
      const finance = await staff(ctx, 'admin_finance');
      await assert.rejects(rpc(ctx, finance, 'select public.payout_whole_minor(o) as r from public.payouts o limit 1'), /permission denied/);
      const x = await started(ctx);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await rule(ctx, whole(x.parts));
      assert.equal((await releasePart(ctx, finance, x.parts[0].id)).status, 'processing');
      await ctx.admin.query(sql('migrations', '.sql'));
      const y = await started(ctx);
      assert.equal((await releasePart(ctx, finance, y.parts[0].id)).status, 'waiting_approval');
      await rule(ctx, 10000000, false);
    },
  },
];
