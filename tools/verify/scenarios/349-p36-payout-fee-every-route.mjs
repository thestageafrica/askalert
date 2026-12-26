import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, payoutRow, release, setSwitch } from '../p35-fixtures.mjs';
import { earningStatus } from '../../../apps/web/src/lib/vendor/earnings-remote.ts';

export const title = 'The payout fee applies by hand too; override audited; what the vendor reads; to-do counts';

const superAdmin = async (ctx) => ({ userId: (await createAdmin(ctx.admin, 'admin_super')).userId });
const manual = (ctx, who, x, ref, fee = null, why = null) =>
  one(ctx, who, 'select public.admin_mark_payout_paid_manually($1, $2, $3, $4, $5) as r', [x.payoutId, 'paid from the company account', ref, fee, why]);
const lines = async (ctx, id) =>
  JSON.stringify((await ctx.admin.query(
    'select account, debit_minor, credit_minor, memo_code from public.ledger_entries where payout_id = $1 order by account, debit_minor, credit_minor',
    [id])).rows);
const margin = async (ctx, x) =>
  Number((await dbRow(ctx, "select margin_minor from public.payment_margin_rows(now() - interval '1 day', now() + interval '1 day') where payment_id = $1", [x.paymentId])).margin_minor);
const mine = async (ctx, x) => (await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', [])).find((r) => r.id === x.payoutId);
const todo = (ctx, who) => one(ctx, who, 'select public.admin_payout_todo() as r', []);

export const tests = [
  {
    name: 'setup: no leftover open payouts',
    async run(ctx) {
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
    },
  },
  {
    name: 'by hand: the same fee, ledger lines and margin as an automatic transfer',
    async run(ctx) {
      await setSwitch(ctx, true);
      let auto;
      try {
        auto = await job(ctx);
        await release(ctx, auto);
        await ctx.admin.query("select public.service_payout_transfer_result($1, 'paid', '950', null)", [auto.payoutId]);
      } finally {
        await setSwitch(ctx, false);
      }
      const x = await job(ctx);
      assert.equal(x.method, 'direct_split');
      await release(ctx, x);
      const sup = await superAdmin(ctx);
      await manual(ctx, sup, x, 'TRF-348-A');
      const [a, b] = [await payoutRow(ctx, auto.payoutId), await payoutRow(ctx, x.payoutId)];
      assert.ok(b.payout_fee_minor > 0);
      assert.deepEqual([b.payout_fee_minor, b.stamp_duty_minor, b.payout_fee_cost_minor], [a.payout_fee_minor, a.stamp_duty_minor, a.payout_fee_cost_minor]);
      assert.equal(await lines(ctx, x.payoutId), await lines(ctx, auto.payoutId));
      assert.equal(await margin(ctx, x), await margin(ctx, auto));
    },
  },
  {
    name: 'fee override: super admin with a reason, audited, shown to the vendor with the reference and date',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx);
      await release(ctx, x);
      const sup = await superAdmin(ctx);
      await assert.rejects(() => manual(ctx, x.world.ops, x, 'TRF-348-B', 0, 'agreed with vendor'), /super_admin_required/);
      await assert.rejects(() => manual(ctx, sup, x, 'TRF-348-B', 0, null), /fee_reason_required/);
      await assert.rejects(() => manual(ctx, sup, x, 'TRF-348-B', 0, 'acct 0123456789'), /bad_bank_reference/);
      const amount = (await payoutRow(ctx, x.payoutId)).amount_minor;
      await assert.rejects(() => manual(ctx, sup, x, 'TRF-348-B', amount, 'too much fee'), /out_of_bounds/);
      await manual(ctx, sup, x, 'TRF-348-B', 100, 'agreed with vendor');
      const p = await payoutRow(ctx, x.payoutId);
      assert.deepEqual([p.status, p.payout_fee_minor, p.stamp_duty_minor], ['paid', 100, 0]);
      const audit = await dbRow(ctx, "select payload->>'reason' as reason from public.audit_log where action = 'payout_fee_overridden' and record_id = $1", [x.payoutId]);
      assert.equal(audit.reason, 'agreed with vendor');
      const seen = await mine(ctx, x);
      assert.deepEqual([seen.fee_adjusted, seen.payout_fee_minor, seen.net_minor, seen.bank_reference], [true, 100, amount - 100, 'TRF-348-B']);
      assert.match(earningStatus(seen), /^Paid by bank transfer on \d{1,2} \w+ \d{4}, reference TRF-348-B$/);
    },
  },
  {
    name: 'a released payout tells the vendor the business days; only a super admin changes them',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx);
      await release(ctx, x);
      assert.equal(earningStatus(await mine(ctx, x)), 'Approved. AskAlert pays you by bank transfer within 2 business days.');
      const sup = await superAdmin(ctx);
      const set = (who, n) => call(ctx.as, who, 'select public.admin_set_payout_business_days($1)', [n]);
      await assert.rejects(() => set(x.world.ops, 3), /super_admin_required/);
      await assert.rejects(() => set(sup, 0), /out_of_bounds/);
      await set(sup, 3);
      assert.match(earningStatus(await mine(ctx, x)), /within 3 business days\./);
      await set(sup, 2);
    },
  },
  {
    name: 'to-do counts: released and unpaid with the oldest, waiting for settlement, waiting for the booking',
    async run(ctx) {
      await setSwitch(ctx, false);
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
      const released = await job(ctx);
      await release(ctx, released);
      await job(ctx, { fee: true });
      await job(ctx, { finish: false });
      const t = await todo(ctx, released.world.ops);
      assert.deepEqual([t.released_unpaid, t.waiting_settlement, t.waiting_finish], [1, 1, 1]);
      assert.ok(t.oldest_released_at);
      await assert.rejects(() => todo(ctx, released.vendor), /permission_denied/);
    },
  },
  cleanup,
];
