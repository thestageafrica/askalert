import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club price lines add up exactly in whole kobo, and AskAlert’s fee is not one of them';

const COSTS = [
  [club.COST, 150000, 5],
  [{ product_usd_cents: 333, shipping_usd_cents: 77, duty_usd_cents: 13, handling_usd_cents: 9, local_minor: 12345, fee_minor: 98765 }, 153377, 3.75],
  [{ product_usd_cents: 1, shipping_usd_cents: 999, duty_usd_cents: 1, handling_usd_cents: 0, local_minor: 0, fee_minor: 0 }, 99999, 0],
];

export const tests = [
  {
    name: 'every line is a whole number of kobo, none is negative, and together they are the price',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const me = await club.buyer(ctx);
      const made = await club.makeBatch(ctx);
      for (const [cost, rate, buffer] of COSTS) {
        await club.one(ctx, made.sup, 'select public.admin_save_club_batch($1, $2) as r', [made.batchId, { cost, rate_kobo_per_usd: rate, rate_source: 'bank quote', fx_buffer_pct: buffer }]);
        const { price } = await club.one(ctx, me, 'select public.club_item($1) as r', [made.batchId]);
        const lines = [price.unit_minor, price.shipping_minor, price.duties_minor, price.handling_minor, price.vat_minor];
        assert.ok(lines.every((n) => Number.isInteger(n) && n >= 0), JSON.stringify(price));
        assert.equal(lines.reduce((a, n) => a + n, 0), price.total_minor);
        assert.equal(price.total_minor, (await club.row(ctx, 'club_batches', made.batchId)).price.unit_total_minor);
        assert.equal(price.dollar_rate_minor, Math.round(rate * (1 + buffer / 100)));
        assert.ok(!Number.isNaN(Date.parse(price.rate_date)));
        assert.equal(JSON.stringify(price).includes('fee'), false);
      }
      // Later scenarios count the shipments that are not at the usual rate.
      await club.one(ctx, made.sup, 'select public.admin_save_club_batch($1, $2) as r', [made.batchId, made.data]);
    },
  },
  {
    name: 'only a super admin changes the price; the change is recorded with both figures and followers are told',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const me = await club.buyer(ctx);
      await club.interest(ctx, me, made.batchId);
      const save = (who, data) => club.one(ctx, who, 'select public.admin_save_club_batch($1, $2) as r', [made.batchId, data]);
      const ops = await club.staff(ctx, 'admin_operations');
      await save(ops, { target_units: 12 });
      await assert.rejects(() => save(ops, { cost: club.COST }), /permission_denied/);
      await assert.rejects(() => save(ops, { fx_buffer_pct: 1 }), /permission_denied/);
      await save(made.sup, { cost: { ...club.COST, product_usd_cents: 900 } });
      const log = (await ctx.admin.query("select payload from public.audit_log where action = 'club_price_changed' and record_id = $1 order by created_at desc limit 1", [made.batchId])).rows[0].payload;
      assert.ok(log.new_price > log.old_price);
      const told = await ctx.admin.query("select count(*)::int as n from public.notifications where user_id = $1 and title = 'Price updated'", [me.userId]);
      assert.equal(told.rows[0].n, 1);
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).target_units, 12);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
