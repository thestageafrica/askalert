import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club products, price card, states, and interest';

export const tests = [
  {
    name: 'the price is worked out in kobo, rounded up to whole naira, and only the buffer changes it',
    async run(ctx) {
      const price = async (buffer) => (await ctx.admin.query('select public.club_price($1, 150000, $2) as r', [club.COST, buffer])).rows[0].r;
      const a = await price(0);
      assert.deepEqual([a.goods_minor, a.unit_minor], [1350000, 1500000]);
      assert.equal(a.unit_total_minor, a.unit_minor + a.vat_minor);
      const b = await price(5);
      assert.deepEqual([b.goods_minor, b.fee_minor, b.local_minor], [1417500, 100000, 50000]);
      await assert.rejects(() => ctx.admin.query("select public.club_price('{}', 150000, 0)"), /cost_invalid/);
    },
  },
  {
    name: 'states cannot be skipped, restricted goods are refused, money is for super admin and finance',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const move = (who, to) => club.one(ctx, who, 'select public.admin_move_club_batch($1, $2) as r', [made.batchId, to]);
      await assert.rejects(() => move(made.sup, 'LOCKED'), /transition_refused/);
      await assert.rejects(async () => move(await club.staff(ctx, 'admin_support'), 'GATE_READY'), /permission_denied/);
      await assert.rejects(() => club.one(ctx, made.sup, 'select public.admin_save_club_product(null, $1) as r', [{ name: 'Herbal medicine', category: 'Health' }]), /restricted_item/);
      const events = await ctx.admin.query('select to_state from public.club_batch_events where batch_id = $1', [made.batchId]);
      assert.deepEqual(events.rows.map((r) => r.to_state), ['INTEREST']);
      const list = async (role) => club.one(ctx, await club.staff(ctx, role), 'select public.admin_list_club_batches() as r', []);
      assert.ok((await list('admin_finance')).batches[0].cost);
      const seen = await list('admin_operations');
      assert.doesNotMatch(JSON.stringify(seen), /product_usd_cents|rate_kobo_per_usd|supplier_id/);
      await assert.rejects(async () => club.call(ctx.as, await club.buyer(ctx), 'select * from public.club_suppliers'), /permission denied/);
    },
  },
  {
    name: 'one interest per person, editable and withdrawable; counts hidden; no other member and no cost shown',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx, { maxUnits: 3 });
      const a = await club.buyer(ctx);
      const b = await club.buyer(ctx);
      await club.interest(ctx, a, made.batchId, 2);
      await club.interest(ctx, a, made.batchId, 3);
      await club.interest(ctx, b, made.batchId, 1);
      await assert.rejects(() => club.interest(ctx, a, made.batchId, 4), /units_invalid/);
      const list = await club.one(ctx, b, 'select public.club_list_open() as r', []);
      const card = list.batches.find((x) => x.id === made.batchId);
      assert.deepEqual([card.interested, card.mine.units], [null, 1]);
      assert.ok(!list.batches.some((x) => x.demo));
      assert.doesNotMatch(JSON.stringify(list), /usd|rate_kobo|fee_minor|goods_minor/);
      assert.ok(!JSON.stringify(list).includes(a.userId));
      const demand = await club.one(ctx, made.sup, 'select public.admin_club_demand($1) as r', [made.batchId]);
      assert.deepEqual([demand.people, demand.units, demand.gate_open], [2, 4, false]);
      await club.interest(ctx, a, made.batchId, 0);
      assert.equal((await club.one(ctx, made.sup, 'select public.admin_club_demand($1) as r', [made.batchId])).units, 1);
      await assert.rejects(() => club.one(ctx, made.sup, 'select public.admin_open_club_window($1) as r', [made.batchId]), /gate_not_met/);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
