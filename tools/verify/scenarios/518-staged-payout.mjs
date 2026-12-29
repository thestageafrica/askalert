/** Scenario 518: paying the vendor in parts, from the vendor's quote to the last part. */
import assert from 'node:assert/strict';
import { JOB, FEE, acceptJobPrice, addQuote, booking, call, inspectionBookingWithFeePaid, makeWorld, notificationsFor, pay, sendJobPrice, visitDone } from '../p13x-fixtures.mjs';
import { checkout, confirmPayment, finishWork, partRows, partsJob, partsOff, partsOn, releasePart, row, rpc, staff, startWork, withSetting } from '../p44-fixtures.mjs';

export const title = 'Staged payout: the plan is seen by both sides before the invoice, and each part is paid once';

const states = async (ctx, x) => (await partRows(ctx, x.bookingId)).map((p) => p.state);
const save = (ctx, who, stages, { id = null, name = 'Test plan', active = true, def = false, reason = 'Trying a new plan' } = {}) =>
  rpc(ctx, who, 'select public.admin_save_staged_plan($1, $2, $3, $4, $5, $6) as r', [id, name, JSON.stringify(stages), active, def, reason]);

export const tests = [
  {
    name: 'the vendor sees each part and its payout fee before sending the price; the parts add up to the share to the kobo',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w, 'Start, halfway and finish');
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const p = await rpc(ctx, q.vendor, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, JOB]);
      assert.deepEqual(p.plan.parts.map((s) => s.pct), [30, 30, 40]);
      for (const s of p.plan.parts) assert.equal(s.net_minor, s.gross_minor - s.fee_minor);
      const c = await checkout(ctx, w, q.quoteId);
      await confirmPayment(ctx, c.paymentId);
      const rows = await partRows(ctx, c.bookingId);
      const share = (await row(ctx, 'select vendor_amount_minor as v from public.payments where id = $1', [c.paymentId])).v;
      assert.deepEqual(rows.map((r) => r.amount_minor), p.plan.parts.map((s) => s.gross_minor), 'what was shown is what is paid');
      assert.equal(rows.reduce((n, r) => n + r.amount_minor, 0), share);
      await assert.rejects(rpc(ctx, w.buyer, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, JOB]), /not_authorised/);
      const none = await rpc(ctx, q.vendor, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, 3000000]);
      assert.equal(none.plan, null, 'below the smallest price there is one payment');
    },
  },
  {
    name: 'a part below the smallest amount joins the next one, and a plan left with one part is one payment',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w, 'Start, halfway and finish');
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const pct = async () => (await rpc(ctx, q.vendor, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, JOB])).plan?.parts.map((s) => [s.name, s.pct]) ?? null;
      await withSetting(ctx, 'staged_min_stage', 1400000, async () => assert.deepEqual(await pct(), [['Halfway', 60], ['When the job is done', 40]]));
      await withSetting(ctx, 'staged_min_stage', 1800000, async () => assert.deepEqual(await pct(), null));
    },
  },
  {
    name: 'the buyer sees the plan and the total before the invoice, and must confirm that plan; the buyer never sees the vendor amounts',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const seen = await rpc(ctx, w.buyer, 'select public.buyer_payment_check($1) as r', [q.quoteId]);
      assert.deepEqual(seen.plan.stages.map((s) => s.pct), [40, 60]);
      assert.equal(seen.total_minor, seen.price_minor + seen.vat_minor + seen.processing_fee_minor);
      assert.doesNotMatch(JSON.stringify(seen), /commission|vendor|net_minor|gross/);
      await assert.rejects(rpc(ctx, w.buyer, 'select public.buyer_checkout_quote($1) as r', [q.quoteId]), /plan_not_confirmed/);
      await assert.rejects(rpc(ctx, w.buyer, "select public.buyer_checkout_quote($1, null, 'other') as r", [q.quoteId]), /plan_changed/);
      assert.equal((await row(ctx, 'select status from public.quotes where id = $1', [q.quoteId])).status !== 'accepted', true, 'nothing was booked');
      await assert.rejects(rpc(ctx, q.vendor, 'select public.buyer_payment_check($1) as r', [q.quoteId]), /not_authorised/);
      const c = await checkout(ctx, w, q.quoteId);
      const pay1 = await row(ctx, 'select amount_minor, breakdown_snapshot from public.payments where id = $1', [c.paymentId]);
      assert.equal(pay1.breakdown_snapshot.payout_plan.stages.length, 2, 'the invoice carries the plan');
      assert.equal(pay1.amount_minor, JOB + seen.vat_minor);
      const line = (await rpc(ctx, w.buyer, 'select public.get_payment_processing($1) as r', [c.paymentId])).options[0];
      assert.equal(line.total_minor, seen.total_minor, 'the total shown before is the total on the invoice');
    },
  },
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
    name: 'after a visit the plan follows the job price, on what is left to pay; the visit fee itself is one payment',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      assert.equal((await booking(ctx.admin, x.bookingId)).payout_plan, null);
      await visitDone(ctx, x.vendor, x.bookingId);
      await sendJobPrice(ctx, x.vendor, x.bookingId, JOB + FEE);
      await acceptJobPrice(ctx, w.buyer, x.bookingId);
      const seen = await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1) as r', [x.bookingId]);
      assert.deepEqual([seen.price_minor, seen.plan.stages.length], [JOB, 2]);
      await assert.rejects(pay(ctx, w.buyer, x.bookingId, 'inspection_balance'), /plan_not_confirmed/);
      await rpc(ctx, w.buyer, 'select public.buyer_confirm_payout_plan($1, $2) as r', [x.bookingId, seen.plan.key]);
      await pay(ctx, w.buyer, x.bookingId, 'inspection_balance');
      const rows = (await ctx.admin.query('select stage, stage_no, stage_count from public.payouts where booking_id = $1 order by stage, stage_no', [x.bookingId])).rows;
      assert.deepEqual(rows.map((r) => [r.stage, r.stage_no, r.stage_count]), [['inspection_balance', 1, 2], ['inspection_balance', 2, 2], ['inspection_fee', 1, 1]]);
    },
  },
  {
    name: 'plans: a super admin with a reason only; percentages make 100; the last part waits for the finished job; the change is on record',
    async run(ctx) {
      const boss = await staff(ctx, 'admin_super');
      const good = [{ name: 'Start', pct: 20, trigger: 'start' }, { name: 'Later', pct: 80, trigger: 'after_done' }];
      for (const role of ['admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(save(ctx, who, good), /super_admin_required/);
        await assert.rejects(rpc(ctx, who, "select public.admin_set_staged_categories('{}', 'Clearing the list') as r"), /super_admin_required/);
        await assert.rejects(rpc(ctx, who, "select public.admin_set_feature_switch('staged_payout', true, 'Turning it on') as r"), /super_admin_required/);
      }
      await assert.rejects(save(ctx, boss, good, { reason: 'x' }), /reason_required/);
      await assert.rejects(save(ctx, boss, [{ name: 'Start', pct: 50, trigger: 'start' }, { name: 'End', pct: 40, trigger: 'done' }]), /percent_total/);
      await assert.rejects(save(ctx, boss, [{ name: 'Start', pct: 50, trigger: 'done' }, { name: 'End', pct: 50, trigger: 'start' }]), /last_stage_trigger/);
      await assert.rejects(save(ctx, boss, [{ name: 'All', pct: 100, trigger: 'done' }]), /stages_count/);
      await save(ctx, boss, good);
      await assert.rejects(rpc(ctx, boss, "select public.admin_set_staged_categories(array['not-there'], 'Adding one') as r"), /category_invalid/);
      const page = await rpc(ctx, boss, 'select public.admin_get_staged_payout() as r');
      assert.equal(page.plans.some((p) => p.name === 'Test plan'), true);
      assert.equal(page.history[0].reason, 'Trying a new plan');
      await assert.rejects(ctx.as({ role: 'authenticated', sub: (await makeWorld(ctx)).buyer }, (c) => c.query('select public.admin_get_staged_payout()')), /permission_denied/);
    },
  },
  {
    name: 'a last part that waits some days, and one a vendor chose for their next quotes',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const late = (await row(ctx, "select id from public.staged_payout_plans where name = 'Test plan' limit 1")).id;
      await rpc(ctx, q.vendor, 'select public.vendor_choose_payout_plan($1) as r', [late]);
      assert.equal((await rpc(ctx, q.vendor, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, JOB * 2])).plan.name, 'Test plan');
      assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_payment_check($1) as r', [q.quoteId])).plan.name, 'Start and finish', 'a quote already sent keeps its plan');
      await ctx.admin.query('update public.quotes set amount_minor = $2 where id = $1', [q.quoteId, JOB * 2]);
      const c = await checkout(ctx, w, q.quoteId);
      await confirmPayment(ctx, c.paymentId);
      const x = { ...c, vendor: q.vendor, buyer: w.buyer };
      await startWork(ctx, x);
      await finishWork(ctx, x);
      const [first, last] = await partRows(ctx, c.bookingId);
      assert.equal(first.state, 'due');
      assert.equal(Math.round((last.eligible_at - Date.now()) / 86400000), 7);
      const scheduled = await notificationsFor(ctx.admin, q.vendor.userId, 'payout.scheduled');
      assert.equal(scheduled.length, 1);
      await partsOff(ctx);
    },
  },
];
