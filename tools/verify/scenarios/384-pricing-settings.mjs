import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { makeWorld, newBuyer, seedLead } from '../p13x-fixtures.mjs';
import { createVendor, setLocked } from '../helpers.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Pricing settings: who may change a price, bounds, history, lead price by category, welcome credit';

const save = (ctx, who, key, value, reason = 'agreed with the owner') =>
  club.one(ctx, who, 'select public.admin_save_price($1, $2, $3) as r', [key, value, reason]);
const price = async (ctx, key) => (await ctx.admin.query('select value_minor from public.price_settings where key = $1', [key])).rows[0].value_minor;
const spends = async (ctx, userId, action) => (await ctx.admin.query(
  "select amount_credits from public.credit_ledger where user_id = $1 and entry_type = 'spend' and meta->>'action' = $2 order by created_at", [userId, action])).rows.map((r) => r.amount_credits);
const grant = (ctx, userId, mode, amount, key) =>
  ctx.admin.query("select public.credit_ledger_apply($1, $2, 'grant', $3, 'scenario', $4)", [userId, mode, amount, key]);
const balance = async (ctx, userId) => (await ctx.admin.query("select balance_minor from public.credit_wallets where user_id = $1 and mode = 'vendor'", [userId])).rows[0]?.balance_minor ?? 0;

export const tests = [
  {
    name: 'only a super admin changes a price, with a reason and inside its bounds; the change is recorded without amounts in the notice',
    async run(ctx) {
      assert.deepEqual([await price(ctx, 'buyer_extra_request'), await price(ctx, 'lead_everyday'), await price(ctx, 'lead_home_trades'), await price(ctx, 'lead_larger_jobs'), await price(ctx, 'welcome_credit')],
        [20000, 20000, 50000, 100000, 100000]);
      for (const role of ['admin_finance', 'admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await club.staff(ctx, role);
        await assert.rejects(() => save(ctx, who, 'lead_everyday', 30000), /permission_denied/);
        assert.ok((await club.one(ctx, who, 'select public.admin_get_pricing() as r', [])).fields.length >= 7);
      }
      await assert.rejects(async () => club.call(ctx.as, await club.buyer(ctx), 'select public.admin_get_pricing()'), /permission_denied/);
      const sup = await club.staff(ctx, 'admin_super');
      await assert.rejects(() => save(ctx, sup, 'lead_everyday', 30000, 'short'), /reason_required/);
      for (const bad of [-100, 1000100, 50050]) await assert.rejects(() => save(ctx, sup, 'lead_everyday', bad), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'buyer_starter_requests', 0), /out_of_bounds/);
      await save(ctx, sup, 'lead_everyday', 30000);
      const view = await club.one(ctx, sup, 'select public.admin_get_pricing() as r', []);
      assert.deepEqual([view.history[0].key, view.history[0].old, view.history[0].new, view.history[0].reason], ['lead_everyday', '20000', '30000', 'agreed with the owner']);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where actor = $1 and action = 'price_changed'", [sup.userId])).rows[0].n, 1);
      const notes = await ctx.admin.query("select title, body from public.admin_notifications where entity_type = 'price'");
      assert.ok(notes.rows.length && !/\d{3}|₦/.test(JSON.stringify(notes.rows)));
      await save(ctx, sup, 'lead_everyday', 20000);
    },
  },
  {
    name: 'allowances keep today’s values; a change is a new plan version and running periods keep theirs',
    async run(ctx) {
      const before = await club.one(ctx, { userId: (await club.buyer(ctx)).userId }, 'select public.public_prices() as r', []);
      assert.deepEqual([before.buyer_free_requests, before.buyer_starter_requests, before.buyer_extra_request_minor], [2, 6, 20000]);
      const running = await club.buyer(ctx);
      await ctx.admin.query("select public.ensure_plan_assignment($1, 'buyer')", [running.userId]);
      await save(ctx, await club.staff(ctx, 'admin_super'), 'buyer_free_requests', 3);
      const limit = async (id) => (await ctx.admin.query("select (public.plan_limits_for_subscription(public.ensure_plan_assignment($1, 'buyer'))->>'requestsPerMonth')::int as n", [id])).rows[0].n;
      assert.deepEqual([await limit(running.userId), await limit((await club.buyer(ctx)).userId)], [2, 3]);
      await save(ctx, await club.staff(ctx, 'admin_super'), 'buyer_free_requests', 2);
    },
  },
  {
    name: 'an extra request costs the set price; the earlier charge keeps the old price',
    async run(ctx) {
      const me = await club.buyer(ctx);
      await grant(ctx, me.userId, 'buyer', 500000, `scn:${me.userId}`);
      const use = (n) => ctx.admin.query("select public.consume_entitlement($1, 'buyer', 'create_request', '{}', $2)", [me.userId, `scn:${me.userId}:${n}`]);
      for (const n of [1, 2, 3]) await use(n);
      const sup = await club.staff(ctx, 'admin_super');
      await save(ctx, sup, 'buyer_extra_request', 25000);
      await use(4);
      await use(4);
      assert.deepEqual(await spends(ctx, me.userId, 'create_request'), [20000, 25000]);
      await save(ctx, sup, 'buyer_extra_request', 20000);
    },
  },
  {
    name: 'a lead costs the category price whatever the budget, once, only with the switch on and only when the vendor quotes',
    async run(ctx) {
      const world = await makeWorld(ctx);
      // A second request in the same category, with a budget a hundred times larger.
      const rich = (await club.call(ctx.as, { userId: await newBuyer(ctx.admin) }, 'select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res', [
        world.cat, 'lagos:lekki', JSON.stringify({ title: 'AC servicing', involvement: 'relay', structured: { typeSlug: 't1', items: [{ serviceSlug: world.svc, quantity: 1, attributes: {} }] } }),
        400000000, 600000000])).rows[0].res;
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const vendorId = vendor.userId;
      const quote = (leadId, channel = 'app') => ctx.admin.query(
        "select public.vendor_send_quote_internal($1, 'custom', 1500000, '{}', '', null, 48, $2, $3)", [leadId, channel, channel === 'system' ? null : vendorId]);
      const free = await seedLead(ctx.admin, world.created, vendor.profileId);
      await quote(free);
      assert.deepEqual(await spends(ctx, vendorId, 'lead'), []);
      await club.flip(ctx, 'lead_pricing', true);

      const paying = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const as = async (created) => {
        const leadId = await seedLead(ctx.admin, created, paying.profileId);
        assert.equal(await club.one(ctx, paying, 'select public.my_lead_price($1) as r', [leadId]), 50000);
        await ctx.admin.query("select public.vendor_send_quote_internal($1, 'custom', 1500000, '{}', '', null, 48, 'app', $2)", [leadId, paying.userId]);
        assert.equal(await club.one(ctx, paying, 'select public.my_lead_price($1) as r', [leadId]), null);
      };
      await as(world.created);
      await as(rich);
      assert.deepEqual(await spends(ctx, paying.userId, 'lead'), [50000, 50000]);

      const system = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const unasked = await seedLead(ctx.admin, world.created, system.profileId);
      await ctx.admin.query("select public.vendor_send_quote_internal($1, 'instant', 1500000, '{}', '', null, 48, 'system', null)", [unasked]);
      assert.deepEqual(await spends(ctx, system.userId, 'lead'), []);

      const broke = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await ctx.admin.query("update public.credit_wallets set balance_minor = 0 where user_id = $1 and mode = 'vendor'", [broke.userId]);
      const unpaid = await seedLead(ctx.admin, world.created, broke.profileId);
      await assert.rejects(() => ctx.admin.query("select public.vendor_send_quote_internal($1, 'custom', 1500000, '{}', '', null, 48, 'app', $2)", [unpaid, broke.userId]), /insufficient_credits/);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.quotes where lead_id = $1', [unpaid])).rows[0].n, 0);
      await club.flip(ctx, 'lead_pricing', false);
    },
  },
  {
    name: 'the category table is a super admin’s, every category has a group and a new one is Home trades',
    async run(ctx) {
      const missing = await ctx.admin.query('select slug from public.categories where slug not in (select category_slug from public.category_price_groups)');
      assert.deepEqual(missing.rows, []);
      await ctx.admin.query("insert into public.categories (slug, name, icon) values ('scenario-new', 'Scenario new', 'x')");
      assert.equal((await ctx.admin.query("select public.lead_price_group('scenario-new') as g")).rows[0].g, 'home_trades');
      const move = (who) => club.one(ctx, who, "select public.admin_save_category_group('scenario-new', 'everyday', 'agreed with the owner') as r", []);
      await assert.rejects(async () => move(await club.staff(ctx, 'admin_finance')), /permission_denied/);
      await move(await club.staff(ctx, 'admin_super'));
      assert.equal((await ctx.admin.query("select public.lead_price_group('scenario-new') as g")).rows[0].g, 'everyday');
      await ctx.admin.query("delete from public.categories where slug = 'scenario-new'");
    },
  },
  {
    name: 'welcome credit is given once on approval, and not at all at 0',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      assert.equal(await balance(ctx, vendor.userId), 100000);
      const turn = (status) => setLocked(ctx.admin, 'update public.vendor_profiles set status = $2::public.vendor_profile_status where user_id = $1', [vendor.userId, status]);
      await turn('suspended');
      await turn('approved');
      assert.equal(await balance(ctx, vendor.userId), 100000);
      const rows = await ctx.admin.query("select reason, amount_credits from public.credit_ledger where user_id = $1", [vendor.userId]);
      assert.deepEqual(rows.rows, [{ reason: 'Welcome credit', amount_credits: 100000 }]);
      const sup = await club.staff(ctx, 'admin_super');
      await save(ctx, sup, 'welcome_credit', 0);
      assert.equal(await balance(ctx, (await createVendor(ctx.admin, ctx.as, { status: 'approved' })).userId), 0);
      await save(ctx, sup, 'welcome_credit', 100000);
    },
  },
  {
    name: 'each pricing migration rolls back, newest first, and goes on again',
    async run(ctx) {
      const chain = ['20261211000354_price_settings', '20261211000355_lead_prices', '20261211000356_welcome_credit'];
      for (const name of [...chain].reverse()) await ctx.admin.query(club.migration(name, true));
      assert.equal((await ctx.admin.query("select public.entitlement_credit_cost('create_request') as c, to_regclass('public.price_settings') as t")).rows[0].t, null);
      for (const name of chain) await ctx.admin.query(club.migration(name, false));
      assert.equal(await price(ctx, 'buyer_extra_request'), 20000);
    },
  },
  cleanup,
];
