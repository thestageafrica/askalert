import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, release, setSwitch } from '../p35-fixtures.mjs';
import { settlementLines, settlementsSchema, vendorLine } from '../../../apps/admin/src/lib/payout-reconciliation.ts';

export const title = 'Provider settlements by buyer payment; staff ids on a payout are not selectable';

const STAFF = ['released_by', 'reviewed_by', 'manual_paid_by', 'fee_override_by', 'handled_by'];
const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const clearQueue = (ctx) => ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
const superAdmin = async (ctx) => ({ userId: (await createAdmin(ctx.admin, 'admin_super')).userId });
const settlements = async (ctx, x, state = 'all') =>
  settlementsSchema.parse(await one(ctx, x.world.ops, 'select public.admin_provider_settlements($1) as r', [state]));
const rowFor = async (ctx, x, state = 'all') => (await settlements(ctx, x, state)).rows.find((r) => r.payment_id === x.paymentId);
const naira = (text) => text.replace(/[^0-9,]/g, '');

export const tests = [
  {
    name: 'the figures are buyer paid less Flutterwave cost, per payment, and the vendor share is its own line',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const before = (await settlements(ctx, await job(ctx))).totals.expected_minor;
      let added = 0;
      for (const [paid, fee, cost, shown] of [[5_663_100, 163_100, 79_284, '55,838'], [22_644_400, 644_400, 317_022, '223,274']]) {
        const x = await job(ctx);
        await ctx.admin.query(
          'update public.payments set amount_minor = $2, processing_fee_minor = $3, provider_cost_minor = $4 where id = $1',
          [x.paymentId, paid - fee, fee, cost]);
        const row = await rowFor(ctx, x);
        assert.deepEqual([row.buyer_paid_minor, row.fee_minor, row.cost_minor, row.expected_minor], [paid, fee, cost, paid - cost]);
        assert.equal(naira(settlementLines(row)[3][1]), shown);
        assert.equal(row.payouts.length, 1);
        assert.match(vendorLine(row.payouts[0]), /: not released yet$/);
        added += paid - cost;
      }
      const x = await job(ctx);
      const totals = (await settlements(ctx, x)).totals;
      assert.equal(totals.expected_minor - before, added + (await rowFor(ctx, x)).expected_minor);
    },
  },
  {
    name: 'the vendor line follows the payout: waiting for settlement, released, paid by hand',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const x = await job(ctx, { fee: true });
      assert.match(vendorLine((await rowFor(ctx, x)).payouts[0]), /: waiting for settlement$/);
      const sup = await superAdmin(ctx);
      await one(ctx, sup, 'select public.admin_mark_payment_settled($1, $2) as r', [x.paymentId, 'seen on the statement']);
      assert.equal((await rowFor(ctx, x, 'matched')).state, 'matched');
      await release(ctx, x);
      assert.match(vendorLine((await rowFor(ctx, x)).payouts[0]), /: released, not paid yet$/);
      await one(ctx, sup, 'select public.admin_mark_payout_paid_manually($1, $2, $3) as r', [x.payoutId, 'company account', 'TRF-352']);
      assert.match(vendorLine((await rowFor(ctx, x)).payouts[0]), /: paid by hand on /);
      await assert.rejects(() => call(ctx.as, x.vendor, "select public.admin_provider_settlements('all')"), /permission_denied/);
    },
  },
  {
    name: 'a vendor cannot select a staff id; admins read them by function; the earnings screen still works',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const sup = await superAdmin(ctx);
      await release(ctx, x);
      await one(ctx, sup, 'select public.admin_mark_payout_paid_manually($1, $2, $3, 100, $4) as r',
        [x.payoutId, 'company account', 'TRF-352-B', 'agreed with vendor']);
      const own = await call(ctx.as, x.vendor, 'select id, status, handled_method, paid_at from public.payouts where id = $1', [x.payoutId]);
      assert.equal(own.rows.length, 1);
      for (const column of STAFF) {
        await assert.rejects(() => call(ctx.as, x.vendor, `select ${column} from public.payouts`), /permission denied/, column);
        await assert.rejects(() => call(ctx.as, x.vendor, `select id from public.payouts where ${column} is not null`), /permission denied/, column);
      }
      await assert.rejects(() => call(ctx.as, x.vendor, 'select * from public.payouts'), /permission denied/);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.admin_payout_staff($1::uuid[])', [[x.payoutId]]), /permission_denied/);

      const ids = (await one(ctx, sup, 'select public.admin_payout_staff($1::uuid[]) as r', [[x.payoutId]]))[x.payoutId];
      assert.deepEqual([ids.handled_by, ids.manual_paid_by, ids.fee_override_by], [sup.userId, sup.userId, sup.userId]);
      assert.equal(ids.released_by, x.world.ops.userId);

      const mine = await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', []);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.get_vendor_payout_detail($1)', [x.payoutId]), /permission denied/);
      assert.ok(mine.some((r) => r.id === x.payoutId));
      const seen = JSON.stringify(mine);
      for (const id of [sup.userId, x.world.ops.userId]) assert.ok(!seen.includes(id));
      // No client reads the table directly, so no screen depends on the hidden columns.
      for (const file of ['apps/web/src/lib/vendor/earnings-remote.ts', 'apps/admin/src/lib/payments-admin.ts']) {
        assert.doesNotMatch(source(file), /from\(['"]payouts['"]\)/);
      }
    },
  },
  {
    name: 'the rollback of 290 runs and the migration applies again',
    async run(ctx) {
      const can = async () => (await dbRow(ctx, "select has_column_privilege('authenticated', 'public.payouts', 'handled_by', 'select') as y", [])).y;
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000290_provider_settlements_and_staff_ids.down.sql'));
        assert.equal(await can(), true);
        await ctx.admin.query(source('supabase/migrations/20261211000290_provider_settlements_and_staff_ids.sql'));
        assert.equal(await can(), false);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
