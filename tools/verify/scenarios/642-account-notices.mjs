/** Scenario 642: account notices reach every bell a person uses, silent actions speak, and Appeals has a number (migration 557). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Account notices: both bells, WhatsApp number, club check, role changes, staff, and the Appeals number';
export const ownDatabase = true;

const told = async (ctx, user) => (await ctx.admin.query("select mode, title, body from public.notifications where user_id = $1 and event_type = 'account.notice' order by created_at, mode", [user])).rows;
const staffLines = async (ctx, user) => (await ctx.admin.query('select title from public.admin_notifications where audience_admin_id = $1 order by created_at', [user])).rows.map((r) => r.title);
const act = (ctx, who, user, action, days = null) => rpc(ctx, who, 'select public.admin_account_action($1, $2, $3, $4, $5) as r', [user, action, action === 'restore' ? 'resolved' : 'abuse', 'SECRET staff note', days]);
const appeals = async (ctx, who) => (await rpc(ctx, who, 'select public.admin_menu_counts() as r', [])).fresh['/appeals'];

export async function setup(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = true where key = 'account_enforcement'");
  return { boss: await createAdmin(ctx.admin, 'admin_super'), support: await createAdmin(ctx.admin, 'admin_support') };
}

export const tests = [
  {
    name: 'a buyer who also sells reads it in both bells; a buyer only in one; the staff note never leaves staff',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const vendor = (await createVendor(ctx.admin, ctx.as, { status: 'approved' })).userId;
      await act(ctx, ctx.boss, vendor, 'suspend', 3);
      assert.deepEqual((await told(ctx, vendor)).map((n) => n.mode).sort(), ['buyer', 'vendor']);
      await act(ctx, ctx.boss, buyer, 'suspend', 3);
      await act(ctx, ctx.boss, buyer, 'restore');
      const lines = await told(ctx, buyer);
      assert.deepEqual(lines.map((n) => [n.mode, n.title]), [['buyer', 'Your account is suspended'], ['buyer', 'Your account is back']]);
      assert.ok(lines.every((n) => !n.body.includes('SECRET')));
      await act(ctx, ctx.boss, vendor, 'restore');
    },
  },
  {
    name: 'an appeal: the number goes up for each member of staff until they open the page or someone answers; support, super admin, the person and the decider are told',
    async run(ctx) {
      const a = await newBuyer(ctx.admin);
      const b = await newBuyer(ctx.admin);
      for (const u of [a, b]) {
        const { case_id: id } = await act(ctx, ctx.boss, u, 'suspend', 3);
        await rpc(ctx, { userId: u }, 'select public.my_appeal_send($1, $2) as r', [id, 'I think this is a mistake, please look.']);
      }
      assert.equal(await appeals(ctx, ctx.support), 2);
      const roles = (await ctx.admin.query("select audience_role from public.admin_notifications where title = 'A new appeal' and dedupe_key like 'appeal:%' order by 1")).rows.map((r) => r.audience_role);
      assert.deepEqual(roles, ['admin_super', 'admin_super', 'admin_support', 'admin_support']);
      const first = await row(ctx, 'select id from public.account_appeals where user_id = $1', [a]);
      await rpc(ctx, ctx.boss, 'select public.admin_decide_appeal($1, true, $2) as r', [first.id, 'You are right. We are sorry about this.']);
      assert.equal(await appeals(ctx, ctx.support), 1);
      await rpc(ctx, ctx.support, 'select public.admin_page_opened($1) as r', ['/appeals']);
      assert.equal(await appeals(ctx, ctx.support), 0);
      assert.equal(await appeals(ctx, ctx.boss), 1, 'opening it clears the number only for that person');
      assert.deepEqual(await staffLines(ctx, ctx.boss.userId), ['You answered an appeal']);
      assert.ok((await told(ctx, a)).some((n) => n.title === 'We changed our decision'));
    },
  },
  {
    name: 'the actions that were silent: a role that waits, suspended twice in an hour, and a staff role',
    async run(ctx) {
      const a = await newBuyer(ctx.admin);
      const set = (status) => rpc(ctx, ctx.boss, "select public.admin_set_user_role_status($1, 'buyer', $2, 'A reason here') as r", [a, status]);
      await set('pending');
      assert.equal((await told(ctx, a))[0].title, 'Your buyer account is being checked');
      for (const s of ['suspended', 'active']) await set(s);
      await ctx.admin.query('select pg_sleep(1.1)');
      await set('suspended');
      assert.equal((await row(ctx, "select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'admin.suspend_user'", [a])).n, 2);
      await ctx.admin.query("select public.staff_note($1, 'Your staff role changed', 'You are now: operations.', '/', 'x1')", [ctx.support.userId]);
      assert.deepEqual(await staffLines(ctx, ctx.support.userId), ['Your staff role changed']);
      for (const fn of ["public.account_note(gen_random_uuid(), 'a', 'b', 'c')", "public.staff_note(gen_random_uuid(), 'a', 'b', '/', 'c')", 'public.account_bells(gen_random_uuid())']) await assert.rejects(rpc(ctx, ctx.boss, `select ${fn} as r`, []), /permission denied/);
    },
  },
  {
    name: 'the rollback puts the old functions back, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000557_account_notices${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      const { rows: before } = await ctx.admin.query("select proname, md5(prosrc) as m from pg_proc where proname in ('account_tell', 'staff_set_role', 'admin_menu_counts', 'admin_page_opened') order by 1");
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select to_regprocedure('public.account_note(uuid,text,text,text)') is null as gone", [])).gone, true);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.deepEqual((await ctx.admin.query("select proname, md5(prosrc) as m from pg_proc where proname in ('account_tell', 'staff_set_role', 'admin_menu_counts', 'admin_page_opened') order by 1")).rows, before);
    },
  },
];
