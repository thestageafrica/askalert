import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { addBank, cleanup, dbRow, job, one, payoutRow, release, setSwitch } from '../p35-fixtures.mjs';
import { moneyProblem } from '../../../apps/admin/src/lib/money-errors.ts';
import { releasedNote, stateLabel } from '../../../apps/admin/src/lib/release-queue.ts';

export const title = 'Payout release: plain reasons, settlement shown, and paid by hand';

const refusal = async (run) => {
  try {
    await run();
  } catch (error) {
    return error.message;
  }
  return assert.fail('expected a refusal');
};
const queueRow = async (ctx, x) =>
  (await one(ctx, x.world.ops, "select public.admin_list_release_queue('all') as r", [])).rows.find((r) => r.id === x.payoutId);
const superAdmin = async (ctx) => ({ userId: (await createAdmin(ctx.admin, 'admin_super')).userId });
const manual = (ctx, who, x, ref = 'TRF-REF-2026-01', reason = 'paid from the company account') =>
  one(ctx, who, 'select public.admin_mark_payout_paid_manually($1, $2, $3) as r', [x.payoutId, reason, ref]);
/** The vendor side of the books for one payout, without ids. */
const lines = async (ctx, id) =>
  (await ctx.admin.query(
    'select account, debit_minor, credit_minor, memo_code from public.ledger_entries where payout_id = $1 order by account, debit_minor, credit_minor',
    [id],
  )).rows;

export const tests = [
  {
    // The queue shows at most 200 rows; payouts left by earlier scenarios are cleared so ours are in it.
    name: 'setup: no leftover open payouts',
    async run(ctx) {
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
    },
  },
  {
    name: 'not settled: release is refused with a Fees report link; once marked, both screens say when and by whom',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx, { fee: true });
      const message = await refusal(() => release(ctx, x));
      const problem = moneyProblem(message, { paymentId: x.paymentId });
      assert.equal(problem.text, 'The money for this payment is not marked settled yet.');
      assert.equal(problem.link.href, `/reports/fees/?payment=${x.paymentId}`);
      assert.deepEqual((await queueRow(ctx, x)).settlement, { settled_at: null, settled_by: null, waiting: true });

      const sup = await superAdmin(ctx);
      await ctx.admin.query("insert into public.profiles (id, display_name) values ($1, 'Ada Staff') on conflict (id) do update set display_name = 'Ada Staff'", [sup.userId]);
      let report = await one(ctx, sup, 'select public.admin_payment_margin_report() as r', []);
      assert.ok(report.awaiting_settlement.some((r) => r.payment_id === x.paymentId && r.holds_payout));
      await one(ctx, sup, 'select public.admin_mark_payment_settled($1, $2) as r', [x.paymentId, 'seen on the statement']);

      // A fresh read, as after a reload.
      report = await one(ctx, sup, 'select public.admin_payment_margin_report() as r', []);
      assert.ok(!report.awaiting_settlement.some((r) => r.payment_id === x.paymentId));
      const done = report.recently_settled.find((r) => r.payment_id === x.paymentId);
      const listed = report.observed_rates.find((r) => r.payment_id === x.paymentId);
      for (const row of [done, listed, (await queueRow(ctx, x)).settlement]) {
        assert.ok(row.settled_at);
        assert.equal(row.settled_by, 'Ada Staff');
      }
      assert.equal(listed.cost_source, 'reported_plus_vat');
      assert.equal((await release(ctx, x)).status, 'processing');
      await assert.rejects(() => call(ctx.as, x.world.buyer, 'select public.payment_settlement_info($1)', [x.paymentId]), /permission denied/);
    },
  },
  {
    name: 'booking not finished, a dispute, a paused account: each has its own words',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx, { finish: false });
      assert.match(moneyProblem(await refusal(() => release(ctx, x))).text, /booking is not finished/);
      const y = await job(ctx);
      await ctx.admin.query('update public.payouts set frozen = true where id = $1', [y.payoutId]);
      assert.match(moneyProblem(await refusal(() => release(ctx, y))).text, /dispute or reported problem/);
      await ctx.admin.query('update public.payouts set frozen = false where id = $1', [y.payoutId]);
      await ctx.admin.query("update public.vendor_bank_accounts set payouts_paused_until = now() + interval '1 day' where vendor_profile_id = $1", [y.vendor.profileId]);
      assert.match(moneyProblem(await refusal(() => release(ctx, y))).text, /bank account changed/);
      assert.match(moneyProblem('something never seen').text, /^That did not work\. Reference: E-[0-9A-Z]{7}$/);
    },
  },
  {
    name: 'transfer off: a transfer payout is refused and stays ready; bank problems are named',
    async run(ctx) {
      await setSwitch(ctx, true);
      let x;
      try {
        x = await job(ctx);
        assert.equal(x.method, 'transfer');
        await ctx.admin.query('delete from public.vendor_bank_accounts where vendor_profile_id = $1', [x.vendor.profileId]);
        assert.match(moneyProblem(await refusal(() => release(ctx, x))).text, /no payout bank account/);
        await addBank(ctx, x.vendor, 'review');
        assert.match(moneyProblem(await refusal(() => release(ctx, x))).text, /name on the vendor/);
        await addBank(ctx, x.vendor);
      } finally {
        await setSwitch(ctx, false);
      }
      // Migration 288: the refusal is for asking to send it by transfer; with no route it would follow the default.
      const problem = moneyProblem(await refusal(() =>
        one(ctx, x.world.ops, "select public.admin_release_payout($1, 'test', 'transfer') as r", [x.payoutId])));
      assert.match(problem.text, /^Automatic transfer is off/);
      assert.equal((await payoutRow(ctx, x.payoutId)).status, 'pending');
    },
  },
  {
    name: 'switch off: a split payout released says nothing is sent and is not labelled as being paid',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx);
      assert.equal((await release(ctx, x)).will_send, false);
      const row = await queueRow(ctx, x);
      assert.equal(stateLabel(row), 'Released, nothing sent');
      assert.match(releasedNote(row, false), /Nothing is sent automatically/);
      const mine = await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', []);
      assert.equal(mine.find((r) => r.id === x.payoutId).sent, false);
    },
  },
  {
    name: 'paid by hand: super admin only, needs a reference, once, and the books match an automatic payment',
    async run(ctx) {
      await setSwitch(ctx, true);
      let auto;
      try {
        auto = await job(ctx);
        await release(ctx, auto);
        await ctx.admin.query("select public.service_payout_transfer_result($1, 'paid', '900', null)", [auto.payoutId]);
      } finally {
        await setSwitch(ctx, false);
      }

      const x = await job(ctx);
      const sup = await superAdmin(ctx);
      assert.match(await refusal(() => manual(ctx, x.world.ops, x)), /super_admin_required/);
      assert.match(await refusal(() => manual(ctx, x.vendor, x)), /super_admin_required/);
      assert.match(await refusal(() => manual(ctx, sup, x, '0123456789')), /bad_bank_reference/);
      assert.match(await refusal(() => manual(ctx, sup, x, 'acct 0123456789')), /bad_bank_reference/);
      assert.match(await refusal(() => manual(ctx, sup, x, 'TRF-1', 'no')), /reason_required/);
      assert.equal((await manual(ctx, sup, x)).status, 'paid');
      assert.equal((await manual(ctx, sup, x)).idempotent, true);
      const strip = (rows) => JSON.stringify(rows);
      assert.equal(strip(await lines(ctx, x.payoutId)), strip(await lines(ctx, auto.payoutId)));
      const audit = await dbRow(ctx, "select count(*)::int as n from public.audit_log where action = 'payout_marked_paid_manually' and record_id = $1", [x.payoutId]);
      assert.equal(audit.n, 1);
      assert.match(await refusal(() => manual(ctx, sup, auto)), /payout_already_paid/);
    },
  },
  {
    name: 'paid by hand is refused once a transfer was, or may have been, sent; a transfer payout keeps the same fee lines',
    async run(ctx) {
      await setSwitch(ctx, true);
      const sup = await superAdmin(ctx);
      let hand;
      let auto;
      try {
        for (const [outcome, provider] of [['queued', '901'], ['unclear', null]]) {
          const x = await job(ctx);
          await release(ctx, x);
          await ctx.admin.query('select public.service_payout_transfer_result($1, $2, $3, null)', [x.payoutId, outcome, provider]);
          assert.match(await refusal(() => manual(ctx, sup, x)), /transfer_already_sent/);
        }
        auto = await job(ctx);
        await release(ctx, auto);
        await ctx.admin.query("select public.service_payout_transfer_result($1, 'paid', '902', null)", [auto.payoutId]);
        hand = await job(ctx);
      } finally {
        await setSwitch(ctx, false);
      }
      await manual(ctx, sup, hand);
      assert.equal(JSON.stringify(await lines(ctx, hand.payoutId)), JSON.stringify(await lines(ctx, auto.payoutId)));
    },
  },
  cleanup,
];
