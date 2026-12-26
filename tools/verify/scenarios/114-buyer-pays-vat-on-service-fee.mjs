/**
 * Scenario 114: the buyer pays the VAT on the AskAlert service fee, on top of the stage amount.
 * The admin switch (rate_settings.buyer_pays_booking_vat) turns it off.
 */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { FEE, JOB, addQuote, call, choose, ledger, makeWorld, pay, plan, sumBy } from '../p13x-fixtures.mjs';

export const title = 'VAT on the AskAlert service fee is added to the buyer total, with an admin switch';

async function rates(admin, { vat = true, buyer = true } = {}) {
  await admin.query("delete from public.rate_settings where note = 'p114'");
  await admin.query(
    `insert into public.rate_settings (effective_from, commission_pct, vat_enabled, vat_pct, buyer_pays_booking_vat, note)
     values (timezone('utc', now()) - interval '1 millisecond', 10, $1, 7.5, $2, 'p114')`,
    [vat, buyer],
  );
}
// Signed-in users are shut out of the summary since the money lockdown; the server reads it for the buyer.
const summary = async (as, who, bookingId, purpose) =>
  (await as({ role: 'service_role', sub: who.userId ?? who }, (c) => c.query('select public.get_booking_payment_summary($1, $2) as r', [bookingId, purpose]))).rows[0].r;
const clear = (admin) => admin.query("delete from public.rate_settings where note = 'p114'");

export const tests = [
  {
    name: 'inspection fee: total = fee + VAT on the platform share; vendor is not charged the VAT; the credit is the fee',
    async run(ctx) {
      await rates(ctx.admin);
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const p = await pay(ctx, w.buyer, bookingId, 'inspection_fee');
        const vat = Math.round(Math.max(Math.round(FEE * 0.2), 100_000) * 0.075);
        assert.equal(p.amount_minor, FEE + vat, 'the buyer is charged the fee plus VAT');

        const inv = (await call(ctx.as, w.buyer, 'select public.get_payment_invoice($1) as r', [p.payment_id])).rows[0].r;
        assert.equal(inv.breakdown.total_minor, FEE + vat);
        assert.equal(inv.breakdown.vat_minor, vat);
        assert.equal(inv.breakdown.vat_inclusive, false, 'VAT is shown as added');
        assert.equal(inv.breakdown.line_items[0].total_minor, FEE, 'the line item is the fee');

        const row = (await ctx.admin.query('select amount_minor, base_minor, vat_minor, commission_minor, vendor_amount_minor, status from public.payments where id = $1', [p.payment_id])).rows[0];
        assert.equal(row.status, 'paid');
        assert.equal(row.base_minor, FEE);
        assert.equal(row.vat_minor, vat);
        assert.equal(row.vendor_amount_minor, FEE - row.commission_minor, 'the vendor gets the fee less commission, no VAT taken');

        const rows = await ledger(ctx.admin, p.payment_id);
        const debit = rows.reduce((n, r) => n + Number(r.debit_minor), 0);
        const credit = rows.reduce((n, r) => n + Number(r.credit_minor), 0);
        assert.equal(debit, credit, 'the ledger balances');
        assert.equal(sumBy(rows, 'vat_payable', 'credit_minor'), vat, 'the VAT is held as VAT payable');

        const pl = await plan(ctx.as, w.buyer, bookingId);
        assert.equal(pl.credited_fee_minor, FEE, 'the credit toward the job is the fee, not the fee plus VAT');

        await assert.rejects(() => call(ctx.as, w.buyer, 'select public.get_booking_payment_summary($1, $2)', [bookingId, 'inspection_fee']), /permission denied/);
        const sum = await summary(ctx.as, w.buyer, bookingId, 'inspection_fee');
        assert.equal(sum.ok, false, 'the stage is already paid, so there is nothing more to pay');
      } finally { await clear(ctx.admin); }
    },
  },
  {
    name: 'service payment: total = price + VAT on the 10% commission; the summary shows it; asking again returns the same invoice',
    async run(ctx) {
      await rates(ctx.admin);
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
        const { bookingId } = await choose(ctx, w, q);
        const created = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, 'service_payment', null])).rows[0].r;
        const vat = Math.round(Math.round(JOB * 0.1) * 0.075);
        assert.equal(created.amount_minor, JOB + vat);
        const again = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, 'service_payment', null])).rows[0].r;
        assert.equal(again.payment_id, created.payment_id, 'asking again returns the same open invoice');
        const sum = await summary(ctx.as, w.buyer, bookingId, 'service_payment');
        assert.equal(sum.total_minor, JOB + vat, 'the summary total includes VAT');
        assert.equal(sum.vat_line.amount_minor, vat);
      } finally { await clear(ctx.admin); }
    },
  },
  {
    name: 'with the switch off, VAT comes out of the vendor share and the buyer total is the stage amount',
    async run(ctx) {
      await rates(ctx.admin, { buyer: false });
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const p = await pay(ctx, w.buyer, bookingId, 'inspection_fee');
        assert.equal(p.amount_minor, FEE, 'the buyer pays the fee only');
        const row = (await ctx.admin.query('select vat_minor, commission_minor, vendor_amount_minor from public.payments where id = $1', [p.payment_id])).rows[0];
        assert.equal(row.vendor_amount_minor, FEE - row.commission_minor - row.vat_minor, 'the vendor bears the VAT');
      } finally { await clear(ctx.admin); }
    },
  },
  {
    name: 'with VAT switched off altogether there is no VAT either way',
    async run(ctx) {
      await rates(ctx.admin, { vat: false });
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const created = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, 'inspection_fee', null])).rows[0].r;
        assert.equal(created.amount_minor, FEE);
      } finally { await clear(ctx.admin); }
    },
  },
  {
    name: 'the switch is on by default, saved by a super admin only, and kept when other rates change',
    async run(ctx) {
      assert.equal((await ctx.admin.query('select buyer_pays_booking_vat as b from public.get_active_rate_settings()')).rows[0].b, true);
      const w = await makeWorld(ctx);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_update_rate_settings($1::jsonb)', [JSON.stringify({ buyer_pays_booking_vat: false })]), /only admin_super/);
      await call(ctx.as, sup, 'select public.admin_update_rate_settings($1::jsonb, null, $2)', [JSON.stringify({ buyer_pays_booking_vat: false, note: 'p114 off' }), 'p114 off']);
      assert.equal((await ctx.admin.query('select buyer_pays_booking_vat as b from public.get_active_rate_settings()')).rows[0].b, false, 'saved off');
      await call(ctx.as, sup, 'select public.admin_update_rate_settings($1::jsonb, null, $2)', [JSON.stringify({ commission_pct: 11, note: 'p114 rate' }), 'p114 rate']);
      assert.equal((await ctx.admin.query('select buyer_pays_booking_vat as b from public.get_active_rate_settings()')).rows[0].b, false, 'kept when another rate changes');
      await call(ctx.as, sup, 'select public.admin_update_rate_settings($1::jsonb, null, $2)', [JSON.stringify({ buyer_pays_booking_vat: true, commission_pct: 10, note: 'p114 reset' }), 'p114 reset']);
      assert.equal((await ctx.admin.query('select buyer_pays_booking_vat as b from public.get_active_rate_settings()')).rows[0].b, true, 'turned back on');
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
