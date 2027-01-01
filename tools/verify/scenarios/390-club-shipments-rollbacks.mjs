import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';
export const title = 'Ivy Club shipments, pickup, claims, rate, metrics, and every rollback';

const CHAIN = ['20261211000360_club_shell', '20261211000361_club_products', '20261211000362_club_interest', '20261211000363_club_orders',
  '20261211000364_club_money', '20261211000365_club_shipments', '20261211000366_club_rates', '20261211000367_club_metrics',
  '20261211000418_club_privacy_fixes', '20261211000419_club_images_requests',
  '20261211000420_club_product_pages', '20261211000421_club_reviews',
  '20261211000422_club_savings_claims', '20261211000423_club_staff_tools',
  '20261211000424_club_dollar_payments', '20261211000425_club_staff_reads', '20261211000430_club_join_codes',
  '20261211000431_club_group_links', '20261211000432_club_leave', '20261211000437_club_uncollected_goods',
  // Later migrations that use the club tables: they come off first and go back last.
  '20261211000493_prize_campaigns', '20261211000494_prize_admin', '20261211000495_prize_entries', '20261211000496_prize_draw',
  '20261211000502_plug_card_privacy', '20261211000503_prize_details_key', '20261211000514_recruiter_rewards', '20261211000536_late_payments'];

export const tests = [
  {
    name: 'milestones go in order, a pickup code works once, and collecting makes a member',
    async run(ctx) {
      // Collecting makes a member only where joining needs no WhatsApp code.
      await club.flip(ctx, 'club_whatsapp_join', false);
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 1 }, [me]);
      const order = await club.checkout(ctx, me, made.batchId);
      await club.pay(ctx, order.payment_id);
      const step = (milestone) => club.one(ctx, made.sup, 'select public.admin_add_club_milestone($1, $2) as r', [made.batchId, milestone]);
      await assert.rejects(() => step('shipped'), /milestone_order/);
      for (const m of ['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup']) await step(m);
      const track = await club.one(ctx, me, 'select public.club_tracking($1) as r', [order.order_id]);
      assert.equal(track.milestones.length, 7);
      assert.match(track.pickup.code, /^\d{6}$/);
      const collect = (code) => club.one(ctx, made.sup, 'select public.admin_club_collect($1, $2) as r', [order.order_id, code]);
      assert.equal((await collect('000000x')).code, 'wrong_code');
      assert.equal((await collect(track.pickup.code)).ok, true);
      assert.equal((await collect(track.pickup.code)).code, 'not_collectable');
      assert.equal((await club.one(ctx, me, "select public.my_club('import') as r", [])).level, 'ivy');
      assert.equal((await club.row(ctx, 'club_batches', made.batchId)).state, 'COMPLETED');
      await club.one(ctx, me, 'select public.club_confirm_received($1) as r', [order.order_id]);
      await club.one(ctx, me, "select public.club_open_claim($1, 'damaged', 'The lamp arrived broken') as r", [order.order_id]);
      const claim = (await club.one(ctx, made.sup, 'select public.admin_club_claims() as r', [])).find((c) => c.order_id === order.order_id);
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_operations'), "select public.admin_club_claims($1, 'refunded', 100) as r", [claim.id]), /permission_denied/);
      await club.one(ctx, made.sup, "select public.admin_club_claims($1, 'refunded', 500000) as r", [claim.id]);
      const refunds = await ctx.admin.query('select amount_minor, kind from public.refunds where payment_id = $1', [order.payment_id]);
      assert.deepEqual(refunds.rows, [{ amount_minor: 500000, kind: 'partial' }]);
      await club.flip(ctx, 'club_whatsapp_join', true);
    },
  },
  {
    name: 'a new rate reprices only what is unpaid; metrics name no member and hide margin from operations',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const before = (await club.row(ctx, 'club_batches', made.batchId)).price.unit_total_minor;
      const paid = (await ctx.admin.query('select unit_minor, total_minor from public.club_orders order by created_at limit 1')).rows[0];
      const set = (rate) => club.one(ctx, made.sup, "select public.admin_set_club_rate($1, 'bank quote', 'weekly update') as r", [rate]);
      assert.equal((await set(151000)).repriced, 0);
      assert.ok((await set(180000)).repriced >= 1);
      assert.ok((await club.row(ctx, 'club_batches', made.batchId)).price.unit_total_minor > before);
      assert.deepEqual((await ctx.admin.query('select unit_minor, total_minor from public.club_orders order by created_at limit 1')).rows[0], paid);
      const metrics = await club.one(ctx, await club.staff(ctx, 'admin_operations'), 'select public.admin_club_metrics() as r', []);
      assert.ok(metrics.length > 0 && metrics.every((m) => m.margin_minor === null));
      assert.doesNotMatch(JSON.stringify(metrics), /user_id/);
    },
  },
  {
    name: 'each club migration rolls back, newest first, and goes on again',
    async run(ctx) {
      await laterOff(ctx);
      for (const name of [...CHAIN].reverse()) await ctx.admin.query(club.migration(name, true));
      assert.equal((await ctx.admin.query("select to_regclass('public.club_settings') as t")).rows[0].t, null);
      // Club payments stay on record, so the demo batch is the only club row that comes back.
      for (const name of CHAIN) await ctx.admin.query(club.migration(name, false));
      await laterOn(ctx);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.club_batches')).rows[0].n, 1);
    },
  },
  cleanup,
];
