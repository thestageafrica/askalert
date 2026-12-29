/** Scenario 518: a booking paid under one of the old payout plans (444, replaced by the split of 498) still runs to its last part. */
import assert from 'node:assert/strict';
import { makeWorld, notificationsFor } from '../p13x-fixtures.mjs';
import { finishWork, partRows, partsJob, partsOff, releasePart, row, rpc, staff, startWork, withSetting } from '../p44-fixtures.mjs';

export const title = 'Old payout plans: bookings already paid in three parts keep every part, and each is paid once';

const states = async (ctx, x) => (await partRows(ctx, x.bookingId)).map((p) => p.state);

export const tests = [
  {
    name: 'from start to finish: each part falls due at its own moment, is paid through the usual release, and only once',
    async run(ctx) {
      const x = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      const finance = await staff(ctx, 'admin_finance');
      assert.deepEqual(await states(ctx, x), ['waiting', 'waiting', 'waiting']);
      let [a, b, c] = await partRows(ctx, x.bookingId);
      await assert.rejects(releasePart(ctx, finance, a.id), /payout_not_eligible/);
      await assert.rejects(rpc(ctx, x.vendor, 'select public.vendor_part_ready($1) as r', [b.id]), /job_not_running/);
      await startWork(ctx, x);
      assert.deepEqual(await states(ctx, x), ['due', 'waiting', 'waiting']);
      await releasePart(ctx, finance, a.id);
      assert.equal((await releasePart(ctx, finance, a.id)).idempotent, true);
      await ctx.admin.query("select public.service_mark_payout_paid($1, 'part-1')", [a.id]);
      await ctx.admin.query("select public.service_mark_payout_paid($1, 'part-1')", [a.id]);
      const out = await row(ctx, "select count(*)::int as n, sum(debit_minor)::int as s from public.ledger_entries where payout_id = $1 and account = 'vendor_payable'", [a.id]);
      assert.deepEqual([out.n, out.s], [1, a.amount_minor], 'one ledger line for the part');
      // Halfway: the vendor says ready, the buyer agrees.
      await assert.rejects(rpc(ctx, x.buyer, 'select public.buyer_part_ok($1) as r', [b.id]), /part_not_open/);
      await rpc(ctx, x.vendor, 'select public.vendor_part_ready($1) as r', [b.id]);
      assert.deepEqual(await states(ctx, x), ['paid', 'waiting_answer', 'waiting']);
      assert.equal((await notificationsFor(ctx.admin, x.buyer, 'payout.part_ready')).length, 1);
      const mine = await rpc(ctx, x.buyer, 'select public.booking_payout_parts($1) as r', [x.bookingId]);
      assert.equal(mine.parts[1].can_agree, true);
      assert.equal(mine.parts.some((p) => 'gross_minor' in p || 'net_minor' in p), false);
      await assert.rejects(rpc(ctx, x.vendor, 'select public.buyer_part_ok($1) as r', [b.id]), /not_authorised/);
      await rpc(ctx, x.buyer, 'select public.buyer_part_ok($1) as r', [b.id]);
      assert.equal((await rpc(ctx, x.buyer, 'select public.buyer_part_ok($1) as r', [b.id])).already, true);
      assert.deepEqual(await states(ctx, x), ['paid', 'due', 'waiting']);
      await finishWork(ctx, x);
      assert.deepEqual(await states(ctx, x), ['paid', 'due', 'due']);
      const vendorView = await rpc(ctx, x.vendor, 'select public.booking_payout_parts($1) as r', [x.bookingId]);
      assert.equal(vendorView.parts.every((p) => p.net_minor === p.gross_minor - p.payout_fee_minor), true);
      const list = await rpc(ctx, x.vendor, 'select public.vendor_list_earnings() as r');
      assert.deepEqual(list.map((p) => p.part_no).sort(), [1, 2, 3]);
      const stranger = await makeWorld(ctx);
      await assert.rejects(rpc(ctx, stranger.buyer, 'select public.booking_payout_parts($1) as r', [x.bookingId]), /not_authorised/);
    },
  },
  {
    name: 'a silent buyer counts as agreed after the days in settings, a late answer changes nothing, and that can be switched off',
    async run(ctx) {
      const x = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      await startWork(ctx, x);
      const part = (await partRows(ctx, x.bookingId))[1];
      await rpc(ctx, x.vendor, 'select public.vendor_part_ready($1) as r', [part.id]);
      const due = (await partRows(ctx, x.bookingId))[1].eligible_at;
      assert.equal(Math.round((due - Date.now()) / 86400000), 3);
      await ctx.admin.query("update public.payouts set eligible_at = timezone('utc', now()) - interval '1 minute' where id = $1", [part.id]);
      const finance = await staff(ctx, 'admin_finance');
      await releasePart(ctx, finance, part.id);
      assert.equal((await rpc(ctx, x.buyer, 'select public.buyer_part_ok($1) as r', [part.id])).already, true);
      const y = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      await startWork(ctx, y);
      await withSetting(ctx, 'staged_auto_release', 1, async () => {
        const p = (await partRows(ctx, y.bookingId))[1];
        await rpc(ctx, y.vendor, 'select public.vendor_part_ready($1) as r', [p.id]);
        assert.equal((await partRows(ctx, y.bookingId))[1].eligible_at, null, 'it waits for the buyer or for staff');
      });
    },
  },
  {
    name: 'a last part that waits some days, and nobody can make or choose a plan any more',
    async run(ctx) {
      await ctx.admin.query(`insert into public.staged_payout_plans (name, stages) values ('Later', '[{"name":"Start","pct":20,"trigger":"start"},{"name":"Later","pct":80,"trigger":"after_done"}]')`);
      const x = await partsJob(ctx, { plan: 'Later' });
      await startWork(ctx, x);
      await finishWork(ctx, x);
      const [first, last] = await partRows(ctx, x.bookingId);
      assert.equal(first.state, 'due');
      assert.equal(Math.round((last.eligible_at - Date.now()) / 86400000), 7);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'payout.scheduled')).length, 1);
      const id = (await row(ctx, "select id from public.staged_payout_plans where name = 'Later'")).id;
      await assert.rejects(rpc(ctx, x.vendor, 'select public.vendor_choose_payout_plan($1) as r', [id]), /permission denied/);
      const boss = await staff(ctx, 'admin_super');
      await assert.rejects(rpc(ctx, boss, "select public.admin_save_staged_plan(null, 'New', '[]', true, false, 'Trying a plan') as r"), /permission denied/);
      await assert.rejects(rpc(ctx, boss, "select public.admin_set_staged_categories('{}', 'Clearing the list') as r"), /permission denied/);
      await partsOff(ctx);
    },
  },
];
