import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, newBuyer as newBuyerId } from '../p13x-fixtures.mjs';
import { cleanup, one } from '../p35-fixtures.mjs';

export const title = 'Credit packs: priced on the server, credited once, processor fee recorded';

const newBuyer = async (admin) => ({ userId: await newBuyerId(admin) });
const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const sql = (name, down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
const MIG = '20261211000351_credit_packs';
const flip = async (ctx, on) => one(ctx, await staff(ctx, 'admin_super'), "select public.admin_set_feature_switch('credit_packs', $1, 'scenario') as r", [on]);
const invoice = (ctx, who, refs, mode = 'buyer') =>
  one(ctx, who, "select public.create_payment_invoice('credit_topup', $1::jsonb, $2) as r", [JSON.stringify(refs), mode]);
const paymentRow = async (ctx, id) => (await ctx.admin.query('select * from public.payments where id = $1', [id])).rows[0];
const pack = async (ctx, mode, price) => (await ctx.admin.query('select id from public.credit_packs where mode = $1 and price_minor = $2', [mode, price])).rows[0].id;
const settle = async (ctx, id, appFee) => {
  await ctx.admin.query("update public.payments set status = 'paid', paid_at = now(), provider_app_fee_minor = $2 where id = $1", [id, appFee]);
  await ctx.admin.query('select public.service_confirm_plan_payment($1)', [id]);
};

export const tests = [
  {
    name: 'off, the top-up is what it was and no packs are offered',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      assert.deepEqual((await one(ctx, buyer, "select public.my_credit_packs('buyer') as r", [])).packs, []);
      const made = await invoice(ctx, buyer, {});
      const p = await paymentRow(ctx, made.payment_id);
      assert.equal(p.net_minor, 100000);
      assert.ok(!('pack_id' in p.meta));
    },
  },
  {
    name: 'on, the chosen pack sets price and credits; the other mode’s pack and no pack are refused',
    async run(ctx) {
      await flip(ctx, true);
      const buyer = await newBuyer(ctx.admin);
      const offered = await one(ctx, buyer, "select public.my_credit_packs('buyer') as r", []);
      assert.deepEqual(offered.packs.map((p) => p.price_minor), [50000, 100000, 300000, 500000]);
      await assert.rejects(() => invoice(ctx, buyer, {}), /pack_unavailable/);
      await assert.rejects(async () => invoice(ctx, buyer, { pack_id: await pack(ctx, 'vendor', 300000) }), /pack_unavailable/);
      await assert.rejects(() => call(ctx.as, buyer, "select public.buyer_initiate_plan_payment('credit_topup')"), /pack_required|permission denied/);

      const sup = await staff(ctx, 'admin_super');
      const id = await pack(ctx, 'buyer', 300000);
      await one(ctx, sup, "select public.admin_save_credit_pack($1, 'buyer', 300000, 20000, '₦3,000 credit', 3, true, false, 'bonus test') as r", [id]);
      const made = await invoice(ctx, buyer, { pack_id: id, amount_minor: 1, credits: 999999999 });
      const p = await paymentRow(ctx, made.payment_id);
      assert.deepEqual([p.net_minor, p.meta.pack_credits], [300000, 320000]);
      // Disabling the pack after checkout does not change what was bought.
      await one(ctx, sup, "select public.admin_save_credit_pack($1, 'buyer', 300000, 0, '₦3,000 credit', 3, false, false, 'withdrawn') as r", [id]);
      await assert.rejects(() => invoice(ctx, buyer, { pack_id: id }), /pack_unavailable/);

      await settle(ctx, made.payment_id, 4200);
      await ctx.admin.query('select public.service_confirm_plan_payment($1)', [made.payment_id]);
      const wallet = await ctx.admin.query('select mode, balance_minor from public.credit_wallets where user_id = $1 and balance_minor > 0', [buyer.userId]);
      assert.deepEqual(wallet.rows, [{ mode: 'buyer', balance_minor: 320000 }]);
      const fees = await ctx.admin.query('select kind, amount_minor, source, bearer from public.processor_fees where payment_id = $1', [made.payment_id]);
      assert.deepEqual(fees.rows, [{ kind: 'collection', amount_minor: 4200, source: 'flutterwave_response', bearer: 'platform' }]);
      const page = await one(ctx, sup, 'select public.admin_payment_page($1) as r', [made.payment_id]);
      assert.match(JSON.stringify(page), /credit_topup/);
      await flip(ctx, false);
    },
  },
  {
    name: 'only a super admin edits packs, with a reason, sensible amounts and a record of the change',
    async run(ctx) {
      const save = (who, price, reason) => one(ctx, who,
        "select public.admin_save_credit_pack(null, 'vendor', $1, 0, 'Trial pack', 9, false, false, $2) as r", [price, reason]);
      await assert.rejects(async () => save(await staff(ctx, 'admin_operations'), 70000, 'why not'), /super_admin_required/);
      const sup = await staff(ctx, 'admin_super');
      await assert.rejects(() => save(sup, 70050, 'half naira'), /invalid_amount/);
      await assert.rejects(() => save(sup, 100, 'too small'), /invalid_amount/);
      await assert.rejects(() => save(sup, 70000, ''), /reason_required/);
      const made = await save(sup, 70000, 'new pack');
      const audit = await ctx.admin.query("select actor from public.audit_log where action = 'credit_pack_saved' and record_id = $1", [made.id]);
      assert.deepEqual(audit.rows, [{ actor: sup.userId }]);
      await assert.rejects(() => call(ctx.as, sup, 'select * from public.credit_packs'), /permission denied/);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(sql(MIG, true));
      const buyer = await newBuyer(ctx.admin);
      assert.ok((await invoice(ctx, buyer, {})).payment_id);
      await ctx.admin.query(sql(MIG, false));
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.credit_packs')).rows[0].n, 8);
    },
  },
  cleanup,
];
