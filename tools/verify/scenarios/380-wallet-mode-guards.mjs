import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, newBuyer as newBuyerId } from '../p13x-fixtures.mjs';
import { cleanup, one } from '../p35-fixtures.mjs';

export const title = 'Feature switches, the locked sandbox purchase, wrong-mode spending and the wallet ledger';

const newBuyer = async (admin) => ({ userId: await newBuyerId(admin) });
const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const sql = (name, down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
const buy = (ctx, who) => call(ctx.as, who, "select public.sandbox_complete_plan_purchase('credit_pack', 'buyer')");
const balance = async (ctx, who) => (await ctx.admin.query("select coalesce(sum(balance_minor), 0)::int as n from public.credit_wallets where user_id = $1", [who.userId])).rows[0].n;

export const tests = [
  {
    name: 'nobody gets credits without paying unless the switch is on and the provider is in sandbox',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      await assert.rejects(() => buy(ctx, buyer), /sandbox_purchases_off/);
      await assert.rejects(() => call(ctx.as, buyer, "select public.sandbox_complete_plan_purchase_pre350('credit_pack', 'buyer')"), /permission denied/);
      const sup = await staff(ctx, 'admin_super');
      await ctx.admin.query("update public.payment_provider_settings set sandbox = false where id = 'default'");
      await one(ctx, sup, "select public.admin_set_feature_switch('sandbox_purchases', true, 'testing') as r", []);
      await assert.rejects(() => buy(ctx, buyer), /sandbox_purchases_off/);
      assert.equal(await balance(ctx, buyer), 0);
      await ctx.admin.query("update public.payment_provider_settings set sandbox = true where id = 'default'");
      await buy(ctx, buyer);
      assert.ok((await balance(ctx, buyer)) > 0);
      await one(ctx, sup, "select public.admin_set_feature_switch('sandbox_purchases', false, 'done testing') as r", []);
    },
  },
  {
    name: 'only a super admin changes a switch, with a reason, and it is recorded; screens see on or off',
    async run(ctx) {
      const set = (who, reason) => one(ctx, who, "select public.admin_set_feature_switch('credit_packs', true, $1) as r", [reason]);
      for (const role of ['admin_operations', 'admin_finance', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(() => set(who, 'trying it'), /super_admin_required/);
      }
      const sup = await staff(ctx, 'admin_super');
      await assert.rejects(() => set(sup, ''), /reason_required/);
      assert.equal((await set(sup, 'owner asked')).changed, true);
      const mine = await one(ctx, await newBuyer(ctx.admin), 'select public.my_feature_switches() as r', []);
      assert.equal(mine.credit_packs, true);
      assert.ok(!('sandbox_purchases' in mine));
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.my_feature_switches()')), /permission denied/);
      await assert.rejects(() => call(ctx.as, sup, 'select * from public.feature_switches'), /permission denied/);
      const audit = await ctx.admin.query("select payload->>'key' as key from public.audit_log where action = 'feature_switch_changed' and actor = $1", [sup.userId]);
      assert.deepEqual(audit.rows, [{ key: 'credit_packs' }]);
      await one(ctx, sup, "select public.admin_set_feature_switch('credit_packs', false, 'back off') as r", []);
    },
  },
  {
    name: 'an action of one mode cannot be charged in the other, and a stranger cannot charge at all',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const consume = (who, user, mode, action) => call(ctx.as, who, 'select public.consume_entitlement($1, $2, $3)', [user, mode, action]);
      await assert.rejects(() => consume(buyer, buyer.userId, 'vendor', 'create_request'), /action_wrong_mode/);
      await assert.rejects(() => consume(buyer, buyer.userId, 'buyer', 'whatsapp_lead_alert'), /action_wrong_mode/);
      await consume(buyer, buyer.userId, 'buyer', 'create_request');
      const other = await newBuyer(ctx.admin);
      await assert.rejects(() => consume(other, buyer.userId, 'vendor', 'create_request'), /forbidden/);
    },
  },
  {
    name: 'staff read one wallet and the read is recorded; finance and users cannot',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const support = await staff(ctx, 'admin_support');
      const read = (who) => one(ctx, who, "select public.admin_wallet_ledger($1, 'buyer') as r", [buyer.userId]);
      assert.deepEqual(await read(support), { balance_minor: 0, rows: [] });
      const audit = await ctx.admin.query("select 1 from public.audit_log where actor = $1 and action = 'staff_read' and record_id = $2", [support.userId, buyer.userId]);
      assert.equal(audit.rowCount, 1);
      for (const who of [await staff(ctx, 'admin_finance'), buyer]) await assert.rejects(() => read(who), /permission_denied/);
    },
  },
  {
    name: 'the migration rolls back without reopening the free purchase, and goes on again',
    async run(ctx) {
      await ctx.admin.query(sql('20261211000351_credit_packs', true));
      await ctx.admin.query(sql('20261211000350_feature_switches_and_wallet_guards', true));
      const buyer = await newBuyer(ctx.admin);
      await assert.rejects(() => buy(ctx, buyer), /permission denied/);
      await ctx.admin.query(sql('20261211000350_feature_switches_and_wallet_guards', false));
      await ctx.admin.query(sql('20261211000351_credit_packs', false));
      await assert.rejects(() => buy(ctx, buyer), /sandbox_purchases_off/);
    },
  },
  cleanup,
];
