/**
 * Scenario 113 (R5): auto-confirm countdown and one reminder, expired invoice renewal, invoice extras.
 */
import assert from 'node:assert/strict';
import { call, eventKeys, fixedBookingInService, makeWorld, plan } from '../p13x-fixtures.mjs';

export const title = 'R5: auto-confirm countdown and reminder, expired invoice renewal, invoice extras';

export const tests = [
  {
    name: 'the plan shows the auto-confirm time; one reminder is written 24h before, once',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w);
      assert.equal((await plan(ctx.as, w.buyer, x.bookingId)).auto_confirm_at ?? null, null, 'nothing before the vendor marks it done');

      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1, (select state_version from public.bookings where id = $1))', [x.bookingId]);
      const p = await plan(ctx.as, w.buyer, x.bookingId);
      assert.ok(p.auto_confirm_at, 'has an auto-confirm time');
      assert.ok(p.auto_confirm_hours_left > 0, 'has hours left');

      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal((await eventKeys(ctx.admin, x.bookingId)).includes('job_auto_confirm_reminder'), false, 'too early for the reminder');

      await ctx.admin.query(
        `update public.bookings set vendor_marked_done_at = timezone('utc', now()) - make_interval(hours => (select job_auto_confirm_hours - 20 from public.booking_policy_settings where id = 'default')) where id = $1`,
        [x.bookingId]);
      await ctx.admin.query('select public.process_booking_timers()');
      await ctx.admin.query('select public.process_booking_timers()');
      const n = (await eventKeys(ctx.admin, x.bookingId)).filter((k) => k === 'job_auto_confirm_reminder').length;
      assert.equal(n, 1, 'exactly one reminder');
    },
  },
  {
    name: 'an expired invoice is flagged and renewed into a fresh one; a stranger cannot renew it',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = (await import('../p13x-fixtures.mjs'));
      const quote = await q.addQuote(ctx, w, { type: 'fixed', amount: q.JOB });
      const chosen = await q.choose(ctx, w, quote);
      const r = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1, \'service_payment\', null) as r', [chosen.bookingId])).rows[0].r;
      await ctx.admin.query(`update public.payments set expires_at = timezone('utc', now()) - interval '1 hour' where id = $1`, [r.payment_id]);

      const inv = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [r.payment_id])).rows[0].r;
      assert.equal(inv.is_expired, true, 'flagged expired');
      assert.equal(inv.booking_id, chosen.bookingId);

      const fresh = (await call(ctx.as, w.buyer, 'select public.renew_expired_payment($1) as r', [r.payment_id])).rows[0].r;
      assert.notEqual(fresh.payment_id, r.payment_id, 'a new invoice');
      const inv2 = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [fresh.payment_id])).rows[0].r;
      assert.equal(inv2.is_expired, false);

      await assert.rejects(
        () => call(ctx.as, quote.vendor, 'select public.renew_expired_payment($1)', [r.payment_id]),
        /invoice_not_found/);
    },
  },
  {
    name: 'the vendor sees commission and VAT as separate lines on a paid invoice; the buyer does not',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w);
      const id = x.payment.payment_id;
      const vendorInv = (await call(ctx.as, x.vendor, 'select public.get_payment_invoice($1) as r', [id])).rows[0].r;
      assert.ok(vendorInv.vendor_receive, 'vendor sees receive lines');
      const v = vendorInv.vendor_receive;
      assert.equal(v.amount_minor - v.commission_minor - v.vat_minor, v.vendor_amount_minor, 'lines add up');
      const buyerInv = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [id])).rows[0].r;
      assert.equal(buyerInv.vendor_receive ?? null, null, 'buyer sees no vendor lines');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
