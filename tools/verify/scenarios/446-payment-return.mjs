import assert from 'node:assert/strict';
import { newBuyer as newBuyerId } from '../p13x-fixtures.mjs';
import { cleanup, one } from '../p35-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

export const title = 'Payment return: a top-up or plan purchase loads for its payer and for nobody else';

const newBuyer = async (admin) => ({ userId: await newBuyerId(admin) });
const invoice = (ctx, who, purpose, mode = 'buyer') =>
  one(ctx, who, 'select public.create_payment_invoice($1, $2::jsonb, $3) as r', [purpose, '{}', mode]);
const view = (ctx, who, id) => one(ctx, who, 'select public.get_payment_invoice($1) as r', [id]);
const settle = async (ctx, id) => {
  await ctx.admin.query("update public.payments set status = 'paid', paid_at = now() where id = $1", [id]);
  await ctx.admin.query('select public.service_confirm_plan_payment($1)', [id]);
};

export const tests = [
  {
    name: 'a credit top-up and a plan purchase show before and after payment',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      for (const [who, purpose, mode] of [[buyer, 'credit_topup', 'buyer'], [buyer, 'buyer_starter', 'buyer'], [vendor, 'vendor_pro', 'vendor'], [vendor, 'credit_topup', 'vendor']]) {
        const made = await invoice(ctx, who, purpose, mode);
        assert.equal((await view(ctx, who, made.payment_id)).purpose, purpose);
        await settle(ctx, made.payment_id);
        const paid = await view(ctx, who, made.payment_id);
        assert.equal(paid.status, 'paid');
        assert.ok(paid.breakdown.total_minor > 0);
        // The return screen picks the wallet from the payer's own payment row; the Pro plan is always the vendor's.
        const row = await one(ctx, who, "select meta->>'mode' as r from public.payments where id = $1", [made.payment_id]);
        if (purpose !== 'vendor_pro') assert.equal(row ?? 'buyer', mode);
        assert.equal((await one(ctx, who, 'select public.buyer_poll_payment_status($1) as r', [made.payment_id])).status, 'paid');
        await assert.rejects(async () => view(ctx, await newBuyer(ctx.admin), made.payment_id), /invoice_forbidden|invoice_not_found/);
      }
      // A lost session is a signed-out caller: this refusal is what the page showed as 'Could not load invoice.'
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.get_payment_invoice(gen_random_uuid())')), /permission denied/);
    },
  },
  cleanup,
];
