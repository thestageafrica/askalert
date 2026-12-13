/**
 * Scenario 106: booking payments carry a full invoice and VAT on the AskAlert commission only.
 *
 * With VAT switched on: the inspection fee, the balance and the service payment each show a VAT
 * line worth 7.5% of the AskAlert commission, the buyer still pays the same total, and the buyer's
 * copy of the invoice does not show the commission. With VAT off there is no VAT line.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Booking invoice: pay number, expiry, line items and VAT on the commission';

async function setVat(admin, on) {
  await admin.query("delete from public.rate_settings where note = 'p106'");
  await admin.query(
    `insert into public.rate_settings (effective_from, commission_pct, vat_enabled, vat_pct, buyer_pays_booking_vat, note)
     values (timezone('utc', now()) - interval '1 millisecond', 10, $1, 7.5, false, 'p106')`,
    [on],
  );
}

async function invoiceFor(ctx, buyer, bookingId, purpose) {
  const created = (await call(ctx.as, buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, purpose, null])).rows[0].r;
  const inv = (await call(ctx.as, buyer, 'select public.get_payment_invoice($1) as r', [created.payment_id])).rows[0].r;
  return { created, inv };
}

export const tests = [
  {
    name: 'inspection fee invoice: pay number, expiry, line item, and VAT on the platform share only',
    async run(ctx) {
      await setVat(ctx.admin, true);
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const { created, inv } = await invoiceFor(ctx, w.buyer, bookingId, 'inspection_fee');
        assert.equal(created.amount_minor, FEE, 'the buyer still pays the fee, no more');
        assert.ok(inv.pay_number, 'has a pay number');
        assert.ok(inv.expires_at, 'has an expiry');
        const b = inv.breakdown;
        assert.equal(b.line_items[0].label, 'Inspection fee');
        assert.equal(b.total_minor, FEE);
        assert.equal(b.vat_enabled, true);
        // Platform share is 20% of the fee with a ₦1,000 minimum; VAT is 7.5% of that.
        const share = Math.max(Math.round(FEE * 0.2), 100_000);
        assert.equal(b.vat_minor, Math.round(share * 0.075));
        assert.equal(b.vat_label, 'VAT on AskAlert service fee');
        assert.equal(b.commission_minor, undefined, 'the buyer does not see the commission');
        assert.equal(b.commission_pct, undefined);
        assert.match(b.for_label, /Inspection fee/);
      } finally {
        await ctx.admin.query("delete from public.rate_settings where note = 'p106'");
      }
    },
  },
  {
    name: 'with VAT off there is no VAT line; a second payment for the same stage is the same invoice',
    async run(ctx) {
      await setVat(ctx.admin, false);
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const first = await invoiceFor(ctx, w.buyer, bookingId, 'inspection_fee');
        assert.equal(first.inv.breakdown.vat_minor, 0);
        const again = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, 'inspection_fee', null])).rows[0].r;
        assert.equal(again.payment_id, first.created.payment_id);
      } finally {
        await ctx.admin.query("delete from public.rate_settings where note = 'p106'");
      }
    },
  },
  {
    name: 'an expired unpaid invoice is closed and a fresh one is made',
    async run(ctx) {
      await setVat(ctx.admin, false);
      try {
        const w = await makeWorld(ctx);
        const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
        const { bookingId } = await choose(ctx, w, q);
        const first = await invoiceFor(ctx, w.buyer, bookingId, 'inspection_fee');
        await ctx.admin.query("update public.payments set expires_at = timezone('utc', now()) - interval '1 minute' where id = $1", [first.created.payment_id]);
        const next = (await call(ctx.as, w.buyer, 'select public.create_booking_payment($1,$2,$3) as r', [bookingId, 'inspection_fee', null])).rows[0].r;
        assert.notEqual(next.payment_id, first.created.payment_id);
        const old = (await ctx.admin.query('select status from public.payments where id = $1', [first.created.payment_id])).rows[0];
        assert.equal(old.status, 'cancelled');
      } finally {
        await ctx.admin.query("delete from public.rate_settings where note = 'p106'");
      }
    },
  },
  {
    name: 'split: VAT on the commission for the fee, the balance and a fixed price, never on the vendor share',
    async run({ admin }) {
      const s = JSON.stringify({ commission_pct: 10, vat_enabled: true, vat_pct: 7.5, prices_include_vat: false,
        processor_fee_bearer: 'platform', processor_fee_minor: 0, insp_fee_platform_share_pct: 50, insp_fee_credit_pct: 100 });
      const one = async (sql, args) => (await admin.query(sql, args)).rows[0].r;
      const fee = await one("select public.split_payment(500000, 'inspection_fee', $1::jsonb) as r", [s]);
      assert.equal(fee.commission_minor, 250000);
      assert.equal(fee.vat_minor, 18750);
      assert.equal(fee.vendor_amount_minor, 231250);
      const bal = await one("select public.split_payment(4000000, 'inspection_balance', $1::jsonb, 250000, 4500000) as r", [s]);
      assert.equal(bal.commission_minor, 200000);
      assert.equal(bal.vat_minor, 15000);
      const fixed = await one("select public.split_payment(1800000, 'service_payment', $1::jsonb) as r", [s]);
      assert.equal(fixed.vat_minor, 13500);
      assert.equal(fixed.vendor_amount_minor, 1606500);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
