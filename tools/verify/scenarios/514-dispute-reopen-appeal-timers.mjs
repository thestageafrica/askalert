/**
 * Scenario 514: disputes: second person for large decisions, reopening, a second dispute, a stuck booking, appeals, evidence and timers.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JOB, booking, call, notificationsFor } from '../p13x-fixtures.mjs';
import { dispute, fresh, paidJob, resolve, row, rpc, staff, state } from '../p44-fixtures.mjs';

export const title = 'Disputes: second person, reopen, appeals by each side, evidence dates and timers';

const note = (ctx, who, claim, text = 'Here is what happened on the day') => rpc(ctx, who, "select public.support_case_reply('claim', $1, $2) as r", [claim, text]);
const appeal = (ctx, who, x) => rpc(ctx, who, "select public.booking_request_appeal($1, 'I do not agree with this decision') as r", [x.bookingId]);
const late = (ctx, claim, column) => ctx.admin.query(`update public.claims set ${column} = now() - interval '1 hour' where id = $1`, [claim]);
const audits = async (ctx, claim) => (await ctx.admin.query("select action from public.audit_log where record_id = $1 and action like 'booking_dispute_%' order by created_at", [claim])).rows.map((r) => r.action);
async function largeNeedsTwo(ctx, fn) {
  await ctx.admin.query("update public.payout_approval_settings set enabled = true, threshold_minor = 1000 where id = 'default'");
  try {
    await fn();
  } finally {
    await ctx.admin.query("update public.payout_approval_settings set enabled = false, threshold_minor = 10000000 where id = 'default'");
  }
}

export const tests = [
  {
    name: 'a large decision waits for another person with a fresh code; until then no money, booking or request moves',
    async run(ctx) {
      await largeNeedsTwo(ctx, async () => {
        const x = await paidJob(ctx);
        const claim = await dispute(ctx, x);
        const superAdmin = await staff(ctx, 'admin_super');
        const finance = await staff(ctx, 'admin_finance');
        const r = await resolve(ctx, superAdmin, claim, 'refund_full');
        assert.equal(r.status, 'waiting_for_second_person');
        let s = await state(ctx, x);
        assert.deepEqual([s.stage, s.payment, s.refunds_minor, s.frozen], ['disputed', 'paid', 0, true]);
        await assert.rejects(resolve(ctx, superAdmin, claim, 'close'), /waiting_for_second_person/);
        const decide = "select public.admin_decide_dispute_proposal($1, $2, $3) as r";
        await assert.rejects(fresh(ctx, superAdmin, decide, [r.proposal_id, true, '']), /own_request/);
        await assert.rejects(fresh(ctx, x.ops, decide, [r.proposal_id, true, '']), /permission_denied/);
        await assert.rejects(rpc(ctx, finance, decide, [r.proposal_id, true, '']), /fresh_code_required/);
        await assert.rejects(fresh(ctx, finance, decide, [r.proposal_id, false, '']), /reason_required/);
        await fresh(ctx, finance, decide, [r.proposal_id, false, 'The photos do not show it']);
        assert.equal((await state(ctx, x)).stage, 'disputed');
        const second = await resolve(ctx, superAdmin, claim, 'refund_full');
        const done = await fresh(ctx, finance, decide, [second.proposal_id, true, '']);
        assert.equal(done.stage, 'cancelled');
        s = await state(ctx, x);
        assert.deepEqual([s.stage, s.request, s.refunds_minor], ['cancelled', 'CANCELLED', JOB]);
        assert.equal((await fresh(ctx, finance, decide, [second.proposal_id, true, ''])).ok, false, 'approving twice does nothing');
        assert.equal((await state(ctx, x)).refunds_minor, JOB);
        assert.deepEqual(await audits(ctx, claim), ['booking_dispute_proposed', 'booking_dispute_refused', 'booking_dispute_proposed', 'booking_dispute_decided', 'booking_dispute_approved']);
      });
    },
  },
  {
    name: 'reopen with a reason: the payout stops again, the request leaves Completed, and only what is left can be refunded',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await resolve(ctx, x.ops, claim, 'refund_partial', { amount: JOB / 4 });
      await assert.rejects(rpc(ctx, x.ops, "select public.admin_reopen_dispute($1, 'short') as r", [claim]), /reason_required/);
      await assert.rejects(rpc(ctx, await staff(ctx, 'admin_support'), "select public.admin_reopen_dispute($1, 'New photos arrived today') as r", [claim]), /permission_denied/);
      await rpc(ctx, x.ops, "select public.admin_reopen_dispute($1, 'New photos arrived today') as r", [claim]);
      let s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.frozen], ['disputed', 'IN_PROGRESS', true]);
      assert.equal((await rpc(ctx, x.ops, "select public.admin_reopen_dispute($1, 'New photos arrived today') as r", [claim])).idempotent, true);
      await assert.rejects(resolve(ctx, x.ops, claim, 'refund_partial', { amount: JOB }), /refund_exceeds_payment/);
      await resolve(ctx, x.ops, claim, 'refund_full');
      s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.payment, s.refunds_minor, s.payout], ['cancelled', 'CANCELLED', 'refunded', JOB, 'cancelled']);
      await rpc(ctx, x.ops, "select public.admin_reopen_dispute($1, 'Checking once more please') as r", [claim]);
      await assert.rejects(resolve(ctx, x.ops, claim, 'refund_full'), /nothing_to_refund/);
      await assert.rejects(resolve(ctx, x.ops, claim, 'redo', { redo: new Date(Date.now() + 86400000).toISOString() }), /nothing_paid/);
      await resolve(ctx, x.ops, claim, 'close');
      assert.equal((await state(ctx, x)).request, 'CANCELLED');
      assert.equal((await audits(ctx, claim)).filter((a) => a === 'booking_dispute_reopened').length, 2);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'booking_dispute_resolved')).length, 3, 'each decision is told');
    },
  },
  {
    name: 'a second dispute on the same booking works like the first one',
    async run(ctx) {
      const x = await paidJob(ctx);
      const first = await dispute(ctx, x);
      await resolve(ctx, x.ops, first, 'redo', { redo: new Date(Date.now() + 86400000).toISOString() });
      const second = await dispute(ctx, x, 'buyer', 'It is still not working after the second visit');
      assert.notEqual(second, first);
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.frozen], ['disputed', true]);
      await resolve(ctx, x.ops, second, 'refund_full');
      assert.equal((await state(ctx, x)).request, 'CANCELLED');
    },
  },
  {
    name: 'a booking stuck in Disputed with no open case is listed, gets a case, and can be decided',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await ctx.admin.query("delete from public.claims where id = $1", [claim]);
      const stuck = await rpc(ctx, x.ops, 'select public.admin_stuck_disputes() as r');
      assert.ok(stuck.some((b) => b.booking_id === x.bookingId));
      const made = await rpc(ctx, x.ops, "select public.admin_open_stuck_dispute($1, 'The case was lost, deciding it now') as r", [x.bookingId]);
      assert.equal((await rpc(ctx, x.ops, "select public.admin_open_stuck_dispute($1, 'The case was lost, deciding it now') as r", [x.bookingId])).claim_id, made.claim_id);
      await resolve(ctx, x.ops, made.claim_id, 'release_to_vendor');
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.frozen], ['done', 'COMPLETED', false]);
    },
  },
  {
    name: 'one appeal for each side, inside the window, read by someone else; "changed" opens the case for a different person to decide',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      await resolve(ctx, x.ops, claim, 'release_to_vendor');
      const a = await appeal(ctx, x.buyer, x);
      await assert.rejects(appeal(ctx, x.buyer, x), /already_appealed/);
      const v = await appeal(ctx, x.vendor, x);
      const close = (who, id, outcome) => rpc(ctx, who, "select public.admin_close_booking_appeal($1, $2, 'We looked at it again') as r", [id, outcome]);
      await assert.rejects(close(x.ops, a.appeal_id, 'changed'), /different_reviewer/);
      const other = await staff(ctx, 'admin_operations');
      await close(other, v.appeal_id, 'unchanged');
      assert.equal((await state(ctx, x)).stage, 'done');
      await close(other, a.appeal_id, 'changed');
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.request, s.frozen], ['disputed', 'IN_PROGRESS', true]);
      await assert.rejects(resolve(ctx, x.ops, claim, 'refund_full'), /different_reviewer/);
      await resolve(ctx, other, claim, 'refund_full');
      await assert.rejects(appeal(ctx, x.buyer, x), /already_appealed/);
      const y = await paidJob(ctx);
      const c2 = await dispute(ctx, y);
      await resolve(ctx, y.ops, c2, 'release_to_vendor');
      await ctx.admin.query("update public.claims set decided_at = now() - interval '8 days' where id = $1", [c2]);
      await assert.rejects(appeal(ctx, y.buyer, y), /appeal_closed/);
    },
  },
  {
    name: 'evidence: both sides add notes until the date, contact details are hidden, and a staff question opens it again',
    async run(ctx) {
      const x = await paidJob(ctx);
      const claim = await dispute(ctx, x);
      const deadlines = await row(ctx, 'select respond_by, first_reply_by, evidence_until, escalate_by, responded_at from public.claims where id = $1', [claim]);
      assert.ok(deadlines.respond_by && deadlines.first_reply_by && deadlines.evidence_until && deadlines.escalate_by && !deadlines.responded_at);
      await note(ctx, x.vendor, claim, 'Call me on 08031234567 and I will explain');
      const saved = await row(ctx, 'select body from public.case_messages where claim_id = $1', [claim]);
      assert.doesNotMatch(saved.body, /08031234567/);
      assert.ok((await row(ctx, 'select responded_at from public.claims where id = $1', [claim])).responded_at, 'the answer stops the clock');
      await late(ctx, claim, 'evidence_until');
      await assert.rejects(note(ctx, x.buyer, claim), /evidence_closed/);
      await assert.rejects(rpc(ctx, x.vendor, "select public.support_start_photo('claim', $1, 'image/jpeg') as r", [claim]), /evidence_closed/);
      await note(ctx, x.ops, claim, 'Please send a photo of the finished work');
      await note(ctx, x.buyer, claim);
      await rpc(ctx, x.vendor, "select public.support_start_photo('claim', $1, 'image/jpeg') as r", [claim]);
    },
  },
  {
    name: 'timers: no answer, no first reply and too long open each tell the right staff once',
    async run(ctx) {
      const x = await paidJob(ctx);
      const superAdmin = await staff(ctx, 'admin_super');
      const claim = await dispute(ctx, x);
      for (const c of ['respond_by', 'first_reply_by', 'escalate_by']) await late(ctx, claim, c);
      const n = async () => (await row(ctx, "select count(distinct dedupe_key)::int as n from public.admin_notifications where entity_id = $1 and dedupe_key ~ '^dispute_(no_answer|no_reply|escalated)'", [claim])).n;
      await ctx.admin.query('select public.process_booking_timers()');
      const c = await row(ctx, 'select respond_late_at, first_reply_late_at, escalated_at from public.claims where id = $1', [claim]);
      assert.ok(c.respond_late_at && c.first_reply_late_at && c.escalated_at);
      assert.equal(await n(), 3);
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal(await n(), 3);
      const mine = (await rpc(ctx, superAdmin, "select public.admin_list_booking_disputes('open') as r")).find((r) => r.id === claim);
      assert.ok(mine.escalated_at && mine.left_minor === JOB);
      await assert.rejects(call(ctx.as, x.ops, 'select public.dispute_run_timers()'), /permission denied/);
    },
  },
  {
    name: 'the rollback puts the older functions back and the migration applies again',
    async run(ctx) {
      const root = new URL('../../../supabase/', import.meta.url);
      const [down, up] = await Promise.all([
        readFile(new URL('rollbacks/20261211000440_dispute_outcomes.down.sql', root), 'utf8'),
        readFile(new URL('migrations/20261211000440_dispute_outcomes.sql', root), 'utf8'),
      ]);
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(down);
        assert.equal((await row(ctx, "select to_regprocedure('public.admin_resolve_dispute(uuid,text,text,integer,timestamptz)') is null as gone")).gone, true);
        await ctx.admin.query(up);
        assert.ok(await booking(ctx.admin, (await row(ctx, 'select id from public.bookings limit 1')).id));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
