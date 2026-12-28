import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plans: one checkout for 1 to 6 months with the term discount, applied exactly once';

const invoice = (ctx, who, purpose, ref, mode = 'buyer') =>
  club.one(ctx, who, 'select public.create_payment_invoice($1, $2::jsonb, $3) as r', [purpose, JSON.stringify(ref), mode]);
const confirm = async (ctx, id) => {
  await ctx.admin.query("update public.payments set status = 'paid', paid_at = now() where id = $1", [id]);
  return (await ctx.admin.query('select public.service_confirm_plan_payment($1) as r', [id])).rows[0].r;
};
const paidPlans = async (ctx, user) => (await ctx.admin.query(
  "select * from public.subscriptions where user_id = $1 and plan_id not in ('plan_buyer_free', 'plan_vendor_free') order by starts_at", [user])).rows;

export const tests = [
  {
    name: 'the invoice shows price times months, the term discount and the total, and only the right side can buy',
    async run(ctx) {
      const buyer = await club.buyer(ctx);
      const one = await invoice(ctx, buyer, 'buyer_starter', {});
      assert.deepEqual([one.breakdown.subtotal_minor, one.breakdown.discount_minor], [300000, 0]);
      const three = await invoice(ctx, buyer, 'buyer_starter', { months: 3 });
      assert.deepEqual([three.breakdown.subtotal_minor, three.breakdown.discount_minor, three.breakdown.discount_pct, three.breakdown.upgrade_credit_minor], [900000, 90000, 10, 0]);
      assert.equal(three.breakdown.net_minor + three.breakdown.vat_minor, three.total_minor);
      assert.equal(three.breakdown.line_items[0].quantity, 3);
      // The first invoice is no longer payable.
      assert.equal((await ctx.admin.query('select status from public.payments where id = $1', [one.payment_id])).rows[0].status, 'cancelled');
      for (const months of [0, 7, 'x']) await assert.rejects(() => invoice(ctx, buyer, 'buyer_starter', { months }), /term_invalid/);
      await assert.rejects(() => invoice(ctx, buyer, 'vendor_pro', {}), /invalid_mode_for_purpose/);
      await assert.rejects(() => invoice(ctx, buyer, 'plan', { plan_id: 'plan_vendor_pro' }, 'vendor'), /invalid_purpose/);
      await assert.rejects(() => invoice(ctx, buyer, 'plan', { plan_id: 'plan_buyer_free' }), /plan_unavailable/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.create_payment_invoice('buyer_starter')")), /permission denied/);
    },
  },
  {
    name: 'two provider callbacks give one plan, with the price, discount and payment kept',
    async run(ctx) {
      const buyer = await club.buyer(ctx);
      const inv = await invoice(ctx, buyer, 'buyer_starter', { months: 2 });
      await confirm(ctx, inv.payment_id);
      await confirm(ctx, inv.payment_id);
      const rows = await paidPlans(ctx, buyer.userId);
      assert.equal(rows.length, 1);
      assert.deepEqual([rows[0].term_months, rows[0].discount_minor, rows[0].price_paid_minor, rows[0].payment_id], [2, 30000, inv.total_minor, inv.payment_id]);
      const receipt = (await ctx.admin.query('select receipt_number, breakdown_snapshot from public.payments where id = $1', [inv.payment_id])).rows[0];
      assert.ok(receipt.receipt_number);
      assert.equal(receipt.breakdown_snapshot.discount_minor, 30000);
    },
  },
  {
    name: 'a plan the super admin adds is bought through the same checkout and applied once',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      await club.one(ctx, sup, 'select public.admin_save_plan(null, $1::jsonb, $2) as r',
        [JSON.stringify({ mode: 'buyer', name: 'Family', ladder_rank: 3, price_minor: 1200000 }), 'agreed with the owner']);
      const buyer = await club.buyer(ctx);
      const inv = await invoice(ctx, buyer, 'plan', { plan_id: 'plan_buyer_family', months: 1 });
      await confirm(ctx, inv.payment_id);
      await confirm(ctx, inv.payment_id);
      const rows = await paidPlans(ctx, buyer.userId);
      assert.deepEqual(rows.map((r) => r.plan_id), ['plan_buyer_family']);
      await club.one(ctx, sup, 'select public.admin_save_plan($1, $2::jsonb, $3) as r',
        ['plan_buyer_family', JSON.stringify({ name: 'Family', ladder_rank: 3, active: false }), 'agreed with the owner']);
      await assert.rejects(() => invoice(ctx, buyer, 'plan', { plan_id: 'plan_buyer_family' }), /plan_unavailable/);
    },
  },
  {
    name: "the provider's callback, twice, gives one plan; the payment page and the fees report show the purchase",
    async run(ctx) {
      const buyer = await club.buyer(ctx);
      const sup = await club.staff(ctx, 'admin_super');
      const inv = await invoice(ctx, buyer, 'buyer_starter', { months: 2 });
      await ctx.admin.query('update public.payments set provider_app_fee_minor = 4200 where id = $1', [inv.payment_id]);
      for (const event of ['a', 'a', 'b']) {
        await ctx.admin.query('select public.service_confirm_payment_verified($1, $2, $3)', [inv.payment_id, 'ref-' + inv.payment_id, event + inv.payment_id]);
      }
      const rows = await paidPlans(ctx, buyer.userId);
      assert.deepEqual(rows.map((r) => [r.payment_id, r.term_months, r.status]), [[inv.payment_id, 2, 'active']]);
      const page = await club.one(ctx, sup, 'select public.admin_payment_page($1) as r', [inv.payment_id]);
      assert.match(JSON.stringify(page), /buyer_starter/);
      const report = await club.one(ctx, sup, 'select public.admin_fees_report() as r', []);
      assert.deepEqual(report.collection_fees.rows.filter((r) => r.payment_id === inv.payment_id).map((r) => r.amount_minor), [4200]);
    },
  },
  {
    name: 'credit top-ups still go the earlier way, and the migration rolls back and goes on again',
    async run(ctx) {
      const buyer = await club.buyer(ctx);
      assert.ok((await invoice(ctx, buyer, 'credit_topup', {})).payment_id);
      await ctx.admin.query(club.migration('20261211000371_plan_purchase', true));
      assert.ok((await invoice(ctx, buyer, 'buyer_starter', {})).payment_id);
      await ctx.admin.query(club.migration('20261211000371_plan_purchase'));
      assert.equal((await invoice(ctx, buyer, 'buyer_starter', { months: 4 })).breakdown.discount_minor, 120000);
    },
  },
  cleanup,
];
