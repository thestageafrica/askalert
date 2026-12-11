/**
 * Scenario 116 (R6 / 135c): the release screen's list shows ledger lines, who may release, that a
 * stopped payout cannot go out, and that releasing twice pays once.
 */
import assert from 'node:assert/strict';
import { JOB, booking, call, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'R6c: release queue shows the ledger lines; release and retry are safe';

const queue = async (ctx, who, state = 'all') =>
  (await call(ctx.as, who, 'select public.admin_list_release_queue($1) as r', [state])).rows[0].r;

export const tests = [
  {
    name: 'a payout appears with its ledger lines, waiting until the job is done, ready after, and only an admin can look',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      await assert.rejects(() => queue(ctx, w.buyer), /permission_denied/);

      let q = await queue(ctx, w.ops);
      let row = q.rows.find((r) => r.booking_id === x.bookingId);
      assert.ok(row, 'the payout is listed');
      assert.equal(row.state, 'waiting');
      const accounts = row.ledger.map((l) => l.account);
      assert.ok(accounts.includes('booking_funds') && accounts.includes('vendor_payable'), 'the ledger lines are there before any release');
      const debit = row.ledger.reduce((n, l) => n + l.debit_minor, 0);
      const credit = row.ledger.reduce((n, l) => n + l.credit_minor, 0);
      assert.equal(debit, credit, 'the lines add up');

      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);
      q = await queue(ctx, w.ops, 'ready');
      row = q.rows.find((r) => r.booking_id === x.bookingId);
      assert.ok(row, 'ready after the buyer confirms');
      assert.equal(row.state, 'ready');

      const first = (await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2) as r', [row.id, 'Checked the lines'])).rows[0].r;
      assert.equal(first.status, 'processing');
      const second = (await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2) as r', [row.id, 'Again'])).rows[0].r;
      assert.equal(second.idempotent, true, 'the second press changes nothing');
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.payouts where booking_id = $1", [x.bookingId])).rows[0].n, 1, 'one payout');
    },
  },
  {
    name: 'a payout stopped by a reported issue shows as stopped and cannot be released; a failed one can be retried with the same reference',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w, JOB);
      let b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_dispute($1,$2,$3)', [x.bookingId, b.state_version, 'The work is not finished']);
      let row = (await queue(ctx, w.ops, 'frozen')).rows.find((r) => r.booking_id === x.bookingId);
      assert.ok(row);
      assert.equal(row.state, 'frozen');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_release_payout($1)', [row.id]), /payout_frozen|payout_not_eligible/);

      await ctx.admin.query("update public.payouts set status = 'failed', frozen = false, failure_reason = 'bank_declined' where id = $1", [row.id]);
      row = (await queue(ctx, w.ops, 'failed')).rows.find((r) => r.id === row.id);
      assert.equal(row.state, 'failed');
      const ref = row.reference;
      await call(ctx.as, w.ops, 'select public.admin_retry_payout($1)', [row.id]);
      const after = (await ctx.admin.query('select status, reference from public.payouts where id = $1', [row.id])).rows[0];
      assert.equal(after.status, 'pending');
      assert.equal(after.reference, ref, 'the same reference is kept');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
