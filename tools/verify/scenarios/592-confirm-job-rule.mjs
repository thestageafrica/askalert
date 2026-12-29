/** Scenario 592: one rule says when "Confirm job done" shows, in every state of a booking (migration 505). */
import assert from 'node:assert/strict';
import { booking, call, plan } from '../p13x-fixtures.mjs';
import { dispute, finishWork, paidJob, partRows, partsJob, partsOff, releasePart, resolve, row, rpc, staff, startWork } from '../p44-fixtures.mjs';

export const title = 'Confirm job done: one rule for the home card, the bookings page, the request page, the panel and the notice';

const markDone = async (ctx, x) => call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, (await booking(ctx.admin, x.bookingId)).state_version]);
const confirm = async (ctx, x) => call(ctx.as, x.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, (await booking(ctx.admin, x.bookingId)).state_version]);
/** What each place answers. They must always agree. */
async function shown(ctx, x) {
  const list = (await rpc(ctx, x.buyer, 'select public.buyer_list_requests() as r')).find((r) => r.id === x.requestId).booking;
  const one = (await rpc(ctx, x.buyer, 'select public.buyer_get_request($1) as r', [x.requestId])).booking;
  const panel = await plan(ctx.as, x.buyer, x.bookingId);
  const answers = [list.can_confirm, one.can_confirm, panel.next_action?.key === 'confirm_or_dispute'];
  assert.equal(new Set(answers).size, 1, `the places disagree: ${answers}`);
  return { can: list.can_confirm, list, panel };
}

export const tests = [
  {
    name: 'Paid: no. Started: no, and the list says it started. Marked done by the vendor: yes. Confirmed: no, with the time stored',
    async run(ctx) {
      const x = await paidJob(ctx);
      let s = await shown(ctx, x);
      assert.deepEqual([s.can, s.list.status, s.list.started_at], [false, 'paid', null]);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.buyer_confirm_job_done($1)', [x.bookingId]), /not_ready_to_confirm/);
      await startWork(ctx, x);
      s = await shown(ctx, x);
      assert.equal(s.can, false);
      assert.ok(s.list.started_at);
      await markDone(ctx, x);
      assert.equal((await shown(ctx, x)).can, true);
      const seller = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(seller.next_action.key, 'waiting_for_buyer_confirmation');
      await confirm(ctx, x);
      s = await shown(ctx, x);
      assert.deepEqual([s.can, s.list.status], [false, 'completed']);
      assert.ok(s.list.buyer_confirmed_at && s.list.completed_at);
    },
  },
  {
    name: 'The notice asks while the answer is open, and stops asking after it',
    async run(ctx) {
      const x = await paidJob(ctx);
      await markDone(ctx, x);
      const notice = () => row(ctx, "select title, read_at from public.notifications where event_type = 'booking_vendor_marked_done' and data->>'booking_id' = $1", [x.bookingId]);
      const before = await notice();
      assert.match(before.title, /done\?/i);
      assert.equal(before.read_at, null);
      await confirm(ctx, x);
      const after = await notice();
      assert.equal(after.title, 'Nothing left to confirm');
      assert.ok(after.read_at);
    },
  },
  {
    name: 'Confirmed by itself after the waiting time: no, with the time stored',
    async run(ctx) {
      const x = await paidJob(ctx);
      await markDone(ctx, x);
      await ctx.admin.query("update public.bookings set vendor_marked_done_at = now() - interval '60 days' where id = $1", [x.bookingId]);
      await ctx.admin.query('select public.process_booking_timers_base()');
      const s = await shown(ctx, x);
      assert.deepEqual([s.can, s.list.status], [false, 'completed']);
      assert.ok(s.list.buyer_confirmed_at);
    },
  },
  {
    name: 'In dispute: no. After "do it again": no, until the vendor marks it done again. Refunded: no',
    async run(ctx) {
      const x = await paidJob(ctx);
      await markDone(ctx, x);
      const claim = await dispute(ctx, x);
      assert.equal((await shown(ctx, x)).can, false);
      await resolve(ctx, x.ops, claim, 'redo', { redo: new Date(Date.now() + 86400000).toISOString() });
      assert.equal((await shown(ctx, x)).can, false);
      await markDone(ctx, x);
      assert.equal((await shown(ctx, x)).can, true);
      const y = await paidJob(ctx);
      await markDone(ctx, y);
      await resolve(ctx, y.ops, await dispute(ctx, y), 'refund_full');
      assert.equal((await shown(ctx, y)).can, false);
    },
  },
  {
    name: 'Cancelled, and a finished job the vendor was paid for: no',
    async run(ctx) {
      const x = await paidJob(ctx);
      await markDone(ctx, x);
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query("update public.payouts set status = 'paid' where booking_id = $1", [x.bookingId]);
        assert.equal((await row(ctx, 'select public.booking_can_confirm($1) as r', [x.bookingId])).r, false, 'paid out');
      } finally {
        await ctx.admin.query('rollback');
      }
      await ctx.admin.query("select public.booking_advance_stage($1, 'cancelled', 'admin', (select state_version from public.bookings where id = $1), 'booking_cancelled')", [x.bookingId]);
      assert.equal((await shown(ctx, x)).can, false);
    },
  },
  {
    name: 'Paid in two parts: the part sent at the start does not hide the button',
    async run(ctx) {
      const x = await partsJob(ctx, { start: 40 });
      try {
        await startWork(ctx, x);
        const [a] = await partRows(ctx, x.bookingId);
        await releasePart(ctx, await staff(ctx, 'admin_finance'), a.id);
        await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent')", [a.id]);
        assert.equal((await shown(ctx, x)).can, false);
        await markDone(ctx, x);
        assert.equal((await shown(ctx, x)).can, true);
        await confirm(ctx, x);
        assert.equal((await shown(ctx, x)).can, false);
      } finally {
        await partsOff(ctx);
      }
    },
  },
  {
    name: 'The rule is not open to the app, and confirming twice is refused',
    async run(ctx) {
      const x = await paidJob(ctx);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.booking_can_confirm($1)', [x.bookingId]), /permission denied/);
      await finishWork(ctx, x);
      await assert.rejects(confirm(ctx, x), /wrong_stage/);
      await assert.rejects(call(ctx.as, x.buyer, 'select public.buyer_confirm_job_done($1)', [x.bookingId]), /not_ready_to_confirm/);
    },
  },
];
