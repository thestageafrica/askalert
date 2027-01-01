/** Scenario 633: joining Export and showing products there needs a bought vendor plan, once Export is open (migration 550). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Ivy Club Export needs an active paid vendor plan, only once Export is open';

const noon = (days = 0) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + (days * 24 + 11) * 3600000);
const buy = async (ctx, who) => (await ctx.admin.query("select public.plan_apply($1, 'plan_vendor_pro', 1, '{\"term_minor\":500000,\"paid_minor\":500000}'::jsonb, null) as r", [who.userId])).rows[0].r.subscription_id;
const ends = (ctx, sub, at) => ctx.admin.query("update public.subscriptions set starts_at = $2::timestamptz - interval '30 days', ends_at = $2 where id = $1", [sub, at]);
const join = (ctx, who) => club.one(ctx, who, "select public.club_join('export') as r", []);
const mine = async (ctx, who) => (await club.one(ctx, who, "select public.my_club('export') as r", [])).plan;
const shown = async (ctx, who, id) => (await club.one(ctx, who, 'select public.club_export_list() as r', [])).some((p) => p.product_id === id);
const interest = (ctx, who) => club.one(ctx, who, "select public.club_export_interest_save('producer', array['cocoa'], 'medium', 'Ogun', '', 'I agree that AskAlert may contact me.') as r", []);
const product = async (ctx, who, published = true) => (await ctx.admin.query(
  "insert into public.club_products (name, description, category, side, published, vendor_user_id) values ('Scenario cocoa', '', 'Food', 'export', $2, $1) returning id", [who.userId, published])).rows[0].id;
const rule = async (ctx, requires, open) => { await club.flip(ctx, 'export_requires_plan', requires); await club.flip(ctx, 'export_open', open); };
const start = async (ctx) => { await club.flip(ctx, 'club_enabled', true); await club.flip(ctx, 'club_whatsapp_join', false); };

export const tests = [
  {
    name: 'nothing changes while the switch is off, or while Export is not open',
    async run(ctx) {
      await start(ctx);
      for (const [requires, open] of [[false, false], [true, false], [false, true]]) {
        await rule(ctx, requires, open);
        const free = await club.vendor(ctx);
        await interest(ctx, free);
        await join(ctx, free);
        const id = await product(ctx, free);
        assert.equal(await shown(ctx, free, id), true);
        const plan = await mine(ctx, free);
        assert.deepEqual([plan.active, plan.hidden, plan.needed], [false, 0, !(open && !requires)]);
      }
    },
  },
  {
    name: 'with the rule on: a bought plan can join and list; no plan, the free plan and a plan given by staff cannot; interest always works',
    async run(ctx) {
      await start(ctx);
      await rule(ctx, true, true);
      const paid = await club.vendor(ctx);
      await buy(ctx, paid);
      await join(ctx, paid);
      assert.equal(await shown(ctx, paid, await product(ctx, paid)), true);
      assert.deepEqual(await mine(ctx, paid), { name: 'Vendor Pro', active: true, needed: true, hidden: 0 });

      const none = await club.vendor(ctx);
      const given = await club.vendor(ctx);
      await ctx.admin.query("select public.ensure_plan_assignment($1, 'vendor')", [none.userId]);
      await club.one(ctx, await club.staff(ctx, 'admin_super'), "select public.admin_grant_plan($1, 'vendor', 'vendor_pro', 30, 'scenario gift') as r", [given.userId]);
      for (const who of [none, given]) {
        await interest(ctx, who);
        await assert.rejects(join(ctx, who), /plan_required/);
        await assert.rejects(product(ctx, who), /plan_required/);
        const draft = await product(ctx, who, false);
        await assert.rejects(ctx.admin.query('update public.club_products set published = true where id = $1', [draft]), /plan_required/);
      }
      assert.deepEqual([(await mine(ctx, none)).name, (await mine(ctx, given)).name, (await mine(ctx, given)).active], [null, 'Vendor Pro', false]);

      // The WhatsApp way of joining asks the same question.
      await club.flip(ctx, 'club_whatsapp_join', true);
      await assert.rejects(club.one(ctx, none, "select public.club_join_code_start('export', 'club_group_v1', 'scenario-device') as r", []), /plan_required/);
      // A buyer plan, and the import side, have nothing to do with it.
      assert.ok((await club.one(ctx, none, "select public.club_join_code_start('import', 'club_group_v1', 'scenario-device') as r", [])).code);
    },
  },
  {
    name: 'a plan that ends hides the products without changing them, and a renewal shows them again at once',
    async run(ctx) {
      await start(ctx);
      await rule(ctx, true, true);
      const seller = await club.vendor(ctx);
      const other = await club.vendor(ctx);
      const sub = await buy(ctx, seller);
      const id = await product(ctx, seller);
      const before = (await ctx.admin.query('select * from public.club_products where id = $1', [id])).rows[0];
      assert.equal(await shown(ctx, other, id), true);

      await ends(ctx, sub, new Date(Date.now() - 60000));
      for (const who of [seller, other]) assert.equal(await shown(ctx, who, id), false);
      await assert.rejects(club.one(ctx, other, 'select public.club_item($1) as r', [id]), /item_not_found/);
      const plan = await mine(ctx, seller);
      assert.deepEqual([plan.active, plan.hidden], [false, 1]);
      assert.deepEqual((await ctx.admin.query('select * from public.club_products where id = $1', [id])).rows[0], before);

      await buy(ctx, seller);
      assert.equal(await shown(ctx, other, id), true);
      assert.equal((await mine(ctx, seller)).hidden, 0);
    },
  },
  {
    name: 'the usual plan-ending notices say it 3 days before and when the plan ends, once each, and only to a vendor with products there',
    async run(ctx) {
      await start(ctx);
      await rule(ctx, true, true);
      const seller = await club.vendor(ctx);
      const plain = await club.vendor(ctx);
      const subs = [await buy(ctx, seller), await buy(ctx, plain)];
      await product(ctx, seller);
      const run = () => ctx.admin.query('select public.plan_run_reminders($1)', [noon()]);
      const told = async (who) => (await ctx.admin.query("select body from public.plan_notices where user_id = $1 and dedupe_key like 'plan-end:%' order by created_at", [who.userId])).rows.map((r) => r.body);
      for (const sub of subs) await ends(ctx, sub, new Date(noon(3).getTime() + 3600000));
      await run(); await run();
      assert.match((await told(seller)).join('|'), /^[^|]*Your Export products are hidden when it ends\.$/);
      for (const sub of subs) await ends(ctx, sub, new Date(noon(0).getTime() - 3600000));
      await run(); await run();
      const all = await told(seller);
      assert.equal(all.length, 2);
      assert.match(all[1], /Renew to show your Export products again\.$/);
      assert.doesNotMatch((await told(plain)).join(' '), /Export/);
    },
  },
  {
    name: 'staff see who has such a plan now, and can filter; only a super admin turns the switches, and it is recorded',
    async run(ctx) {
      await start(ctx);
      const paid = await club.vendor(ctx);
      const none = await club.vendor(ctx);
      await buy(ctx, paid);
      for (const who of [paid, none]) await interest(ctx, who);
      const boss = await club.staff(ctx, 'admin_super');
      const list = async (plan) => (await club.one(ctx, boss, 'select public.admin_export_interest(1, true, $1::boolean) as r', [plan])).rows;
      const flag = (rows, who) => rows.find((r) => r.user_id === who.userId)?.plan_active;
      assert.deepEqual([flag(await list(null), paid), flag(await list(null), none)], [true, false]);
      assert.deepEqual([flag(await list(true), paid), flag(await list(true), none)], [true, undefined]);
      assert.deepEqual([flag(await list(false), paid), flag(await list(false), none)], [undefined, false]);
      await assert.rejects(club.one(ctx, await club.staff(ctx, 'admin_operations'), "select public.admin_set_feature_switch('export_requires_plan', true, 'scenario') as r", []), /super_admin_required/);
      await rule(ctx, true, false);
      const log = await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'feature_switch_changed' and payload ->> 'key' = 'export_requires_plan'");
      assert.ok(log.rows[0].n >= 1);
      await assert.rejects(club.one(ctx, paid, 'select public.export_plan_active($1) as r', [none.userId]), /permission denied/);
      await rule(ctx, false, false);
      await club.flip(ctx, 'club_whatsapp_join', true);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
