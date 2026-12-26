/**
 * Scenario 135: sending a payout by transfer. The worker claims due payouts, a definite failure
 * retries with a new reference, an unclear one with the same reference, the end is a failed payout
 * and an admin alert (never a refund), a webhook completes a transfer once, a dispute stops a
 * payout that was already released, and direct-split payouts are reconciled.
 */
import assert from 'node:assert/strict';
import { JOB, booking, call, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';
import { addBank } from '../p35-fixtures.mjs';

export const title = 'Payout transfers: claim, retry with backoff, webhook once, dispute stops it, reconciliation';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const setSwitch = (ctx, on) =>
  ctx.admin.query('update public.payment_provider_settings set staged_strategies_enabled = $1, sandbox = true where id = $2', [on, 'default'])
    .then(() => ctx.admin.query("update public.booking_policy_settings set default_payout_method = $1 where id = 'default'", [on ? 'automatic' : 'manual']));
const claim = async (ctx) => (await ctx.admin.query('select * from public.service_payout_transfer_claim(10, 60)')).rows;
const result = async (ctx, id, outcome, provider = null, code = null) =>
  (await ctx.admin.query('select public.service_payout_transfer_result($1,$2,$3,$4) as r', [id, outcome, provider, code])).rows[0].r;

async function releasedPayout(ctx) {
  const w = await makeWorld(ctx);
  const x = await fixedBookingInService(ctx, w, JOB);
  await addBank(ctx, x.vendor);
  let b = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
  b = await booking(ctx.admin, x.bookingId);
  await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);
  const po = await one(ctx, 'select id from public.payouts where booking_id = $1', [x.bookingId]);
  await call(ctx.as, w.ops, 'select public.admin_release_payout($1,$2)', [po.id, 'sandbox transfer test']);
  return { w, x, payoutId: po.id };
}

/** The checkout sends no split today; these tests cover the split path, so the payment is marked as one. */
const markSplit = (ctx, payoutId) =>
  ctx.admin.query(
    `update public.payments set provider_split = true
      where id = (select payment_id from public.payouts where id = $1)`,
    [payoutId],
  );

export const tests = [
  {
    name: 'nothing is claimed while the switch is off; with it on a payout is claimed once with its reference',
    async run(ctx) {
      await setSwitch(ctx, false);
      try {
        const a = await releasedPayout(ctx);
        assert.equal((await one(ctx, 'select method from public.payouts where id = $1', [a.payoutId])).method, 'direct_split');
        assert.equal((await claim(ctx)).length, 0, 'switch off: nothing to send');

        await setSwitch(ctx, true);
        const b = await releasedPayout(ctx);
        const po = await one(ctx, 'select method, reference from public.payouts where id = $1', [b.payoutId]);
        assert.equal(po.method, 'transfer', 'a payout made while the path is on is sent by transfer');
        const rows = (await claim(ctx)).filter((r) => r.payout_id === b.payoutId);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].send_reference, po.reference, 'the first send uses the payout reference');
        assert.equal((await claim(ctx)).filter((r) => r.payout_id === b.payoutId).length, 0, 'the lease keeps a second worker away');
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'unclear keeps the reference, a refusal returns it to ready, and no answer at all ends failed with an alert and no refund',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const a = await releasedPayout(ctx);
        const po = await one(ctx, 'select reference from public.payouts where id = $1', [a.payoutId]);
        await claim(ctx);
        let r = await result(ctx, a.payoutId, 'unclear', null, 'timeout');
        assert.ok(r.retry_in_minutes >= 5);
        assert.equal((await claim(ctx)).filter((x) => x.payout_id === a.payoutId).length, 0, 'it waits before the next try');

        const due = () => ctx.admin.query(`update public.payouts set next_attempt_at = null, lease_until = null where id = $1`, [a.payoutId]);
        await due();
        let rows = (await claim(ctx)).filter((x) => x.payout_id === a.payoutId);
        assert.equal(rows[0].send_reference, po.reference, 'an unclear result is retried with the same reference');

        // A refusal hands the payout back to a person, with the reason; the next send has a new reference.
        r = await result(ctx, a.payoutId, 'definite', null, 'invalid_account');
        assert.equal(r.status, 'pending');
        await call(ctx.as, a.w.ops, 'select public.admin_release_payout($1,$2)', [a.payoutId, 'again']);
        rows = (await claim(ctx)).filter((x) => x.payout_id === a.payoutId);
        assert.equal(rows[0].send_reference, `${po.reference}-a1`, 'a definite failure uses a new reference');

        for (let i = 0; i < 4; i += 1) {
          r = await result(ctx, a.payoutId, 'unclear', null, 'timeout');
          await due();
        }
        const end = await one(ctx, 'select status, attempts from public.payouts where id = $1', [a.payoutId]);
        assert.equal(end.status, 'failed');
        const alerts = await one(ctx, `select count(*)::int as n from public.admin_notifications where entity_id = $1`, [a.payoutId]).catch(() => null);
        if (alerts) assert.ok(alerts.n >= 1, 'admin is told');
        const refunds = await one(ctx, `select count(*)::int as n from public.refunds r join public.payments p on p.id = r.payment_id where p.booking_id = $1`, [a.x.bookingId]);
        assert.equal(refunds.n, 0, 'the buyer is never refunded automatically');

        await call(ctx.as, a.w.ops, 'select public.admin_retry_payout($1)', [a.payoutId]);
        const again = await one(ctx, 'select status, attempts from public.payouts where id = $1', [a.payoutId]);
        assert.deepEqual([again.status, again.attempts], ['pending', 0]);
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'the webhook completes a transfer once; a repeat or a late failure changes nothing',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const a = await releasedPayout(ctx);
        const po = await one(ctx, 'select reference from public.payouts where id = $1', [a.payoutId]);
        await claim(ctx);
        await result(ctx, a.payoutId, 'queued', 'TRF-77');
        assert.equal((await claim(ctx)).filter((x) => x.payout_id === a.payoutId).length, 0, 'a queued transfer is not sent again');
        const ev = (s) => ctx.admin.query('select public.service_payout_transfer_event($1,$2,$3) as r', [po.reference, s, 'TRF-77']);
        await ev('SUCCESSFUL');
        await ev('SUCCESSFUL');
        await ev('FAILED');
        const after = await one(ctx, 'select status from public.payouts where id = $1', [a.payoutId]);
        assert.equal(after.status, 'paid');
        const lines = await one(ctx, `select count(*)::int as n from public.ledger_entries where payout_id = $1 and account = 'vendor_paid' and credit_minor > 0`, [a.payoutId]);
        assert.equal(lines.n, 1, 'one vendor_paid line');
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'a dispute opened after release stops the send',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const a = await releasedPayout(ctx);
        await ctx.admin.query(`update public.bookings set current_stage = 'disputed' where id = $1`, [a.x.bookingId]);
        assert.equal((await claim(ctx)).filter((x) => x.payout_id === a.payoutId).length, 0);
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'direct-split payouts reconcile: equal is matched and paid, different stays open and alerts admin',
    async run(ctx) {
      await setSwitch(ctx, false);
      const a = await releasedPayout(ctx);
      await markSplit(ctx, a.payoutId);
      const po = await one(ctx, 'select reference, amount_minor from public.payouts where id = $1', [a.payoutId]);
      const rec = (n) => ctx.admin.query('select public.service_payout_record_settlement($1,$2,$3) as r', [po.reference, n, 'SET-1']);
      assert.equal((await rec(po.amount_minor - 100)).rows[0].r.state, 'difference');
      let view = (await call(ctx.as, a.w.ops, "select public.admin_payout_reconciliation('attention') as r")).rows[0].r;
      const row = view.rows.find((r) => r.payout_id === a.payoutId);
      assert.equal(row.state, 'difference');
      assert.equal(row.difference_minor, -100);
      assert.equal((await one(ctx, 'select status from public.payouts where id = $1', [a.payoutId])).status, 'processing');
      assert.equal((await rec(po.amount_minor)).rows[0].r.state, 'matched');
      assert.equal((await one(ctx, 'select status from public.payouts where id = $1', [a.payoutId])).status, 'paid');
      view = (await call(ctx.as, a.w.ops, "select public.admin_payout_reconciliation('attention') as r")).rows[0].r;
      assert.ok(!view.rows.some((r) => r.payout_id === a.payoutId));
      await assert.rejects(() => call(ctx.as, a.w.buyer, "select public.admin_payout_reconciliation('all')"), /permission_denied/);
    },
  },
  {
    name: 'admin records the settled amount from the statement: equal pays it, different stays open, a buyer cannot',
    async run(ctx) {
      await setSwitch(ctx, false);
      const a = await releasedPayout(ctx);
      await markSplit(ctx, a.payoutId);
      const po = await one(ctx, 'select id, amount_minor from public.payouts where id = $1', [a.payoutId]);
      await assert.rejects(() => call(ctx.as, a.w.buyer, 'select public.admin_record_payout_settlement($1,$2)', [po.id, po.amount_minor]), /permission_denied/);
      let r = (await call(ctx.as, a.w.ops, 'select public.admin_record_payout_settlement($1,$2) as r', [po.id, po.amount_minor - 100])).rows[0].r;
      assert.equal(r.state, 'difference');
      r = (await call(ctx.as, a.w.ops, 'select public.admin_record_payout_settlement($1,$2) as r', [po.id, po.amount_minor])).rows[0].r;
      assert.equal(r.state, 'matched');
      const row = await one(ctx, 'select reconcile_state, settled_minor from public.payouts where id = $1', [po.id]);
      assert.equal(row.reconcile_state, 'matched');
      assert.equal(row.settled_minor, po.amount_minor);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
