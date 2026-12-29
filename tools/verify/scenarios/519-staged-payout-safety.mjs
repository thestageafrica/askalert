/** Scenario 519: the staged payout switch in both directions, disputes, refunds, cancellation, suspension, approval and the rollback. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOB, addQuote, booking, choose, fixedBookingInService, makeWorld, pay } from '../p13x-fixtures.mjs';
import { checkout, confirmPayment, dispute, finishWork, fresh, partRows, partsJob, partsOff, partsOn, releasePart, resolve, row, rpc, staff, startWork, state, withSetting } from '../p44-fixtures.mjs';

export const title = 'Staged payout: switch on and off, disputes, refunds and approval';

const paidOut = async (ctx, finance, id) => {
  await releasePart(ctx, finance, id);
  await ctx.admin.query("select public.service_mark_payout_paid($1, 'sent')", [id]);
};
const balanced = async (ctx, paymentId) => {
  const l = await row(ctx, 'select sum(debit_minor)::bigint as d, sum(credit_minor)::bigint as c from public.ledger_entries where payment_id = $1', [paymentId]);
  assert.equal(l.d, l.c);
};

export const tests = [
  {
    name: 'OFF: no plan on the quote, the check, the invoice or the payout, whatever plans and categories are set',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      await partsOff(ctx);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      assert.equal((await rpc(ctx, q.vendor, 'select public.vendor_payout_plan_preview($1, $2) as r', [w.cat, JOB * 3])).plan, null);
      assert.equal((await row(ctx, 'select payout_plan from public.quotes where id = $1', [q.quoteId])).payout_plan, null);
      const c = await checkout(ctx, w, q.quoteId);
      assert.equal(c.seen.plan, null);
      await confirmPayment(ctx, c.paymentId);
      assert.equal('payout_plan' in (await row(ctx, 'select breakdown_snapshot as s from public.payments where id = $1', [c.paymentId])).s, false);
      assert.deepEqual((await partRows(ctx, c.bookingId)).map((p) => [p.stage_no, p.stage_count]), [[1, 1]]);
      assert.deepEqual((await rpc(ctx, w.buyer, 'select public.booking_payout_parts($1) as r', [c.bookingId])).parts, []);
    },
  },
  {
    name: 'ON: only in the chosen categories, and never for a quote sent before it was switched on',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const early = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      await partsOn(ctx, w);
      assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_payment_check($1) as r', [early.quoteId])).plan, null, 'this vendor never saw a plan');
      const other = await makeWorld(ctx);
      const q = await addQuote(ctx, other, { type: 'fixed', amount: JOB });
      assert.equal((await rpc(ctx, other.buyer, 'select public.buyer_payment_check($1) as r', [q.quoteId])).plan, null);
    },
  },
  {
    name: 'switched off half way: a paid booking keeps its parts to the end; a quote not yet paid becomes one payment',
    async run(ctx) {
      const x = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      await startWork(ctx, x);
      await partsOff(ctx);
      const finance = await staff(ctx, 'admin_finance');
      const [a, b] = await partRows(ctx, x.bookingId);
      await paidOut(ctx, finance, a.id);
      await rpc(ctx, x.vendor, 'select public.vendor_part_ready($1) as r', [b.id]);
      await rpc(ctx, x.buyer, 'select public.buyer_part_ok($1) as r', [b.id]);
      await paidOut(ctx, finance, b.id);
      assert.equal((await rpc(ctx, x.buyer, 'select public.booking_payout_parts($1) as r', [x.bookingId])).parts.length, 3, 'the remaining part still shows');
      await finishWork(ctx, x);
      const c = (await partRows(ctx, x.bookingId))[2];
      await paidOut(ctx, finance, c.id);
      assert.deepEqual((await partRows(ctx, x.bookingId)).map((p) => p.state), ['paid', 'paid', 'paid']);
      await balanced(ctx, x.payment.payment_id);
      const y = await checkout(ctx, w, q.quoteId);
      assert.equal(y.seen.plan, null);
      await confirmPayment(ctx, y.paymentId);
      assert.equal((await partRows(ctx, y.bookingId)).length, 1);
    },
  },
  {
    name: 'the invoice is locked: the same price gives the same invoice, a new price closes it and needs the new plan confirmed',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await partsOn(ctx, w);
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const c = await checkout(ctx, w, q.quoteId);
      assert.equal((await pay(ctx, w.buyer, c.bookingId, 'service_payment', { confirm: false })).payment_id, c.paymentId);
      await ctx.admin.query('update public.staged_payout_plans set is_default = false');
      await ctx.admin.query("update public.staged_payout_plans set is_default = true where name = 'Start, halfway and finish'");
      assert.equal((await pay(ctx, w.buyer, c.bookingId, 'service_payment', { confirm: false })).payment_id, c.paymentId, 'a new default does not touch it');
      await ctx.admin.query('update public.bookings set job_price_minor = $2 where id = $1', [c.bookingId, JOB + 100000]);
      await assert.rejects(pay(ctx, w.buyer, c.bookingId, 'service_payment', { confirm: false }), /plan_not_confirmed/);
      const seen = await rpc(ctx, w.buyer, 'select public.buyer_payment_check(null, $1) as r', [c.bookingId]);
      await rpc(ctx, w.buyer, 'select public.buyer_confirm_payout_plan($1, $2) as r', [c.bookingId, seen.plan.key]);
      const next = await pay(ctx, w.buyer, c.bookingId, 'service_payment', { confirm: false });
      assert.notEqual(next.payment_id, c.paymentId);
      assert.equal((await row(ctx, 'select status from public.payments where id = $1', [c.paymentId])).status, 'cancelled');
    },
  },
  {
    name: 'the payment event twice makes one set of parts',
    async run(ctx) {
      const x = await partsJob(ctx);
      await confirmPayment(ctx, x.payment.payment_id);
      await confirmPayment(ctx, x.payment.payment_id, 'evt-second');
      assert.equal((await partRows(ctx, x.bookingId)).length, 2);
      await assert.rejects(ctx.admin.query('insert into public.payouts (vendor_profile_id, payment_id, amount_minor, stage_no) select vendor_profile_id, payment_id, 100, 2 from public.payouts where payment_id = $1 limit 1', [x.payment.payment_id]), /payouts_payment_stage_uidx/);
    },
  },
  {
    name: 'a dispute pauses the parts that are left; a full refund returns only their price, so nothing has to be taken back from the vendor',
    async run(ctx) {
      const x = await partsJob(ctx);
      const finance = await staff(ctx, 'admin_finance');
      await startWork(ctx, x);
      const [a] = await partRows(ctx, x.bookingId);
      await paidOut(ctx, finance, a.id);
      const claim = await dispute(ctx, x);
      const [, b] = await partRows(ctx, x.bookingId);
      assert.equal(b.state, 'paused');
      await assert.rejects(releasePart(ctx, finance, b.id), /payout_frozen/);
      await assert.rejects(rpc(ctx, finance, "select public.admin_make_part_due($1, 'Asked by the vendor') as r", [b.id]), /payout_frozen/);
      await resolve(ctx, x.ops, claim, 'refund_full');
      const s = await state(ctx, x);
      assert.ok(s.refunds_minor > JOB * 0.58 && s.refunds_minor < JOB * 0.62, `about the last 60 percent, got ${s.refunds_minor}`);
      assert.deepEqual((await partRows(ctx, x.bookingId)).map((p) => p.state), ['paid', 'cancelled']);
      assert.equal((await row(ctx, "select coalesce(sum(vendor_recovery_minor), 0)::int as n from public.refunds where payment_id = $1", [x.payment.payment_id])).n, 0);
      const fee = await row(ctx, "select coalesce(sum(amount_minor), 0)::int as n from public.refunds where payment_id = $1 and covers <> 'price'", [x.payment.payment_id]);
      assert.equal(fee.n, 0, 'the provider charge is not paid by AskAlert');
      await balanced(ctx, x.payment.payment_id);
    },
  },
  {
    name: 'if the rule says so, a full refund also returns the parts already sent, and that much is to be recovered',
    async run(ctx) {
      const x = await partsJob(ctx);
      const finance = await staff(ctx, 'admin_finance');
      await startWork(ctx, x);
      const [a] = await partRows(ctx, x.bookingId);
      await paidOut(ctx, finance, a.id);
      const claim = await dispute(ctx, x);
      await withSetting(ctx, 'staged_refund_sent_parts', 2, () => resolve(ctx, x.ops, claim, 'refund_full'));
      assert.equal((await state(ctx, x)).refunds_minor, JOB);
      assert.equal((await row(ctx, 'select vendor_recovery_minor as n from public.refunds where payment_id = $1', [x.payment.payment_id])).n, a.amount_minor);
    },
  },
  {
    name: 'a part refund comes out of the last part first; paying the vendor makes every part that is left due',
    async run(ctx) {
      const x = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      await startWork(ctx, x);
      const before = await partRows(ctx, x.bookingId);
      await resolve(ctx, x.ops, await dispute(ctx, x), 'refund_partial', { amount: 500000 });
      const after = await partRows(ctx, x.bookingId);
      assert.deepEqual(after.slice(0, 2).map((p) => p.amount_minor), before.slice(0, 2).map((p) => p.amount_minor));
      assert.ok(after[2].amount_minor < before[2].amount_minor && after[2].amount_minor > 0);
      assert.deepEqual(after.map((p) => p.state), ['due', 'due', 'due']);
      const y = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      await startWork(ctx, y);
      await resolve(ctx, y.ops, await dispute(ctx, y), 'release_to_vendor');
      assert.deepEqual((await partRows(ctx, y.bookingId)).map((p) => p.state), ['due', 'due', 'due']);
    },
  },
  {
    name: 'cancelled before work starts: the whole price goes back and every part is cancelled',
    async run(ctx) {
      const x = await partsJob(ctx);
      await rpc(ctx, x.ops, "select public.refund_booking_payment($1, 'vendor_cancelled', 'The vendor cannot come') as r", [x.payment.payment_id]);
      const s = await state(ctx, x);
      assert.deepEqual([s.stage, s.refunds_minor], ['cancelled', JOB]);
      assert.deepEqual((await partRows(ctx, x.bookingId)).map((p) => p.state), ['cancelled', 'cancelled']);
      await balanced(ctx, x.payment.payment_id);
    },
  },
  {
    name: 'a suspended vendor is not paid the next part, by hand or automatically',
    async run(ctx) {
      const x = await partsJob(ctx);
      await startWork(ctx, x);
      const [a] = await partRows(ctx, x.bookingId);
      const status = (s) => ctx.admin.query("with c as (select set_config('askalert.vendor_internal','on',true)) update public.vendor_profiles set status = $2 from c where id = $1", [x.vendor.profileId, s]);
      await status('suspended');
      await assert.rejects(releasePart(ctx, await staff(ctx, 'admin_finance'), a.id), /vendor_suspended/);
      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic'");
      await ctx.admin.query('select public.release_due_payouts()');
      await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual'");
      assert.equal((await partRows(ctx, x.bookingId))[0].status, 'pending');
      await status('approved');
      await releasePart(ctx, await staff(ctx, 'admin_finance'), a.id);
    },
  },
  {
    name: 'staff can make a part due early with a reason: finance and super admin only; a part released early goes out under the limit',
    async run(ctx) {
      const x = await partsJob(ctx);
      const finance = await staff(ctx, 'admin_finance');
      const boss = await staff(ctx, 'admin_super');
      const [a, b] = await partRows(ctx, x.bookingId);
      const early = (who, reason = 'Materials were bought early') => rpc(ctx, who, 'select public.admin_make_part_due($1, $2) as r', [a.id, reason]);
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) await assert.rejects(early(await staff(ctx, role)), /permission_denied/);
      await assert.rejects(early(finance, 'x'), /reason_required/);
      await withSetting(ctx, 'staged_staff_release', 1, () => assert.rejects(early(finance), /staff_release_off/));
      await early(finance);
      assert.equal((await row(ctx, "select payload->>'reason' as r from public.audit_log where record_id = $1 and action = 'payout_part_made_due'", [a.id])).r, 'Materials were bought early');
      const page = await rpc(ctx, finance, 'select public.admin_payment_payouts($1) as r', [x.payment.payment_id]);
      const list = page.payouts;
      assert.deepEqual(list.map((p) => [p.part_no, p.part_state]), [[1, 'due'], [2, 'waiting']]);
      assert.equal(list[0].figures.gross_minor, a.amount_minor);
      // The second person rule adds the parts together (scenario 524).
      await ctx.admin.query('update public.payout_approval_settings set enabled = true, threshold_minor = $1', [a.amount_minor + b.amount_minor + 1]);
      try {
        assert.equal((await releasePart(ctx, finance, a.id)).status, 'processing', 'the whole is under the limit');
        await startWork(ctx, x);
        await finishWork(ctx, x);
        await ctx.admin.query('update public.payout_approval_settings set threshold_minor = $1', [a.amount_minor + b.amount_minor]);
        const r = await releasePart(ctx, finance, b.id);
        assert.equal(r.status, 'waiting_approval');
        await assert.rejects(fresh(ctx, finance, 'select public.admin_approve_payout($1) as r', [r.approval_id]), /own_request/);
        await fresh(ctx, boss, 'select public.admin_approve_payout($1) as r', [r.approval_id]);
      } finally {
        await ctx.admin.query('update public.payout_approval_settings set enabled = false');
      }
      assert.equal((await partRows(ctx, x.bookingId))[1].status, 'processing');
    },
  },
  {
    name: 'the vendor statement has one line for the payment, not one for each part',
    async run(ctx) {
      const x = await partsJob(ctx, { plan: 'Start, halfway and finish' });
      // No screen may call it; the server does, as the vendor.
      await ctx.admin.query('begin');
      await ctx.admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: x.vendor.userId, role: 'authenticated' })]);
      const s = (await row(ctx, 'select public.get_vendor_earnings_statement($1) as r', [x.vendor.profileId])).r;
      await ctx.admin.query('rollback');
      assert.equal(s.filter((l) => l.payment_id === x.payment.payment_id).length, 1);
      await partsOff(ctx);
    },
  },
  {
    name: 'who may call what, and the migration comes off and goes on again',
    async run(ctx) {
      const names = ['staged_parts', 'staged_vendor_share', 'staged_plan_for', 'booking_category', 'staged_refund_cap', 'payout_part_state', 'payout_plan_key'];
      const open = (await ctx.admin.query(`select proname from pg_proc p where pronamespace = 'public'::regnamespace and (proname = any($1) and has_function_privilege('authenticated', p.oid, 'execute')
        or proname in ('buyer_payment_check', 'buyer_confirm_payout_plan', 'buyer_checkout_quote', 'vendor_part_ready', 'buyer_part_ok', 'booking_payout_parts', 'vendor_payout_plan_preview', 'vendor_choose_payout_plan',
          'admin_make_part_due', 'admin_get_staged_payout', 'admin_save_staged_plan', 'admin_set_staged_categories') and has_function_privilege('anon', p.oid, 'execute'))`, [names])).rows;
      assert.deepEqual(open, []);
      const file = (down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/20261211000444_staged_payout${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
      await ctx.admin.query('begin');
      try {
        await assert.rejects(ctx.admin.query(file(true)), /parts_still_open/);
      } finally {
        await ctx.admin.query('rollback');
      }
      await ctx.admin.query('begin');
      try {
        // Only for this check: as if no booking had parts.
        await ctx.admin.query('set local session_replication_role = replica');
        await ctx.admin.query('delete from public.payouts where stage_count > 1');
        await ctx.admin.query('set local session_replication_role = origin');
        await ctx.admin.query(file(true));
        await ctx.admin.query(file(false));
        const w = await makeWorld(ctx);
        await fixedBookingInService(ctx, w, JOB);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
