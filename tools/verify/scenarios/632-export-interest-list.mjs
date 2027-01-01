/** Scenario 632: who may see the people who asked about Export, and the one notice that it opened (migration 549). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Ivy Club Export: the staff list is for super admins and named people, and the notice goes out once';

const list = (ctx, who, page = 1, all = false) => club.one(ctx, who, 'select public.admin_export_interest($1, $2) as r', [page, all]);
const grant = (ctx, boss, user, on, reason = 'Calls the producers') => club.one(ctx, boss, 'select public.admin_set_export_interest_access($1, $2, $3) as r', [user, on, reason]);
const tell = (ctx, who, expected = null) => club.one(ctx, who, 'select public.admin_export_open_notice($1::integer) as r', [expected]);
const logged = async (ctx, who, action) => (await ctx.admin.query('select payload from public.audit_log where actor = $1 and action = $2 order by created_at', [who.userId, action])).rows.map((r) => r.payload);
const interested = async (ctx, roles = ['producer']) => {
  const who = await club.vendor(ctx);
  for (const role of roles) await club.one(ctx, who, "select public.club_export_interest_save($1, array['cocoa', 'cashew'], 'medium', 'Ogun', 'Scenario Farms', 'I agree that AskAlert may contact me.') as r", [role]);
  return who;
};

export const tests = [
  {
    name: 'only a super admin sees the list until one person is given it, and it stops when it is taken away or they stop being staff',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const seller = await interested(ctx);
      const boss = await club.staff(ctx, 'admin_super');
      const others = [];
      for (const role of club.STAFF_ROLES.filter((r) => r !== 'admin_super')) others.push(await club.staff(ctx, role));
      for (const who of [...others, seller, await club.buyer(ctx)]) await assert.rejects(list(ctx, who), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_export_interest()')), /permission denied/);

      const seen = (await list(ctx, boss)).rows.find((r) => r.user_id === seller.userId);
      assert.deepEqual([seen.role, seen.categories, seen.volume_band, seen.state, seen.business_name], ['producer', ['cocoa', 'cashew'], 'medium', 'Ogun', 'Scenario Farms']);
      const contact = (await ctx.admin.query('select p.phone_e164, u.email from public.profiles p join auth.users u on u.id = p.id where p.id = $1', [seller.userId])).rows[0];
      assert.deepEqual([seen.phone, seen.email], [contact.phone_e164, contact.email]);
      assert.ok(seen.consented_at && seen.vendor_id && seen.name);

      const [helper, other] = others;
      await grant(ctx, boss, helper.userId, true);
      assert.ok((await list(ctx, helper)).total >= 1);
      assert.equal((await club.one(ctx, helper, "select public.admin_club_overview('export') as r", [])).export_list, true);
      assert.equal((await club.one(ctx, other, "select public.admin_club_overview('export') as r", [])).export_list, false);
      await assert.rejects(list(ctx, other), /permission_denied/);
      await ctx.admin.query("update public.user_roles set status = 'suspended' where user_id = $1", [helper.userId]);
      await assert.rejects(list(ctx, helper), /permission_denied/);
      await ctx.admin.query("update public.user_roles set status = 'active' where user_id = $1", [helper.userId]);
      await grant(ctx, boss, helper.userId, false);
      await assert.rejects(list(ctx, helper), /permission_denied/);
    },
  },
  {
    name: 'every look and every file is recorded, without a name, a phone or an email',
    async run(ctx) {
      await interested(ctx);
      const boss = await club.staff(ctx, 'admin_super');
      await list(ctx, boss); await list(ctx, boss); await list(ctx, boss, 1, true);
      const opened = await logged(ctx, boss, 'export_interest_opened');
      const files = await logged(ctx, boss, 'export_interest_downloaded');
      assert.deepEqual([opened.length, files.length], [2, 1]);
      assert.deepEqual(Object.keys(opened[0]).sort(), ['page', 'rows']);
      assert.ok(files[0].rows >= 1);
    },
  },
  {
    name: 'only a super admin gives the permission, with a reason, and only to active staff',
    async run(ctx) {
      const boss = await club.staff(ctx, 'admin_super');
      const ops = await club.staff(ctx, 'admin_operations');
      await assert.rejects(grant(ctx, ops, ops.userId, true), /permission_denied/);
      await assert.rejects(grant(ctx, boss, ops.userId, true, 'x'), /reason_required/);
      await assert.rejects(grant(ctx, boss, (await club.buyer(ctx)).userId, true), /not_staff/);
      await assert.rejects(club.one(ctx, ops, 'select public.admin_export_interest_access() as r', []), /permission_denied/);
      await assert.rejects(club.one(ctx, ops, "insert into public.staff_permissions (user_id, permission) values ($1, 'view_export_interest') returning 1 as r", [ops.userId]), /permission denied/);
      await grant(ctx, boss, ops.userId, true);
      assert.equal((await club.one(ctx, boss, 'select public.admin_export_interest_access() as r', [])).find((s) => s.user_id === ops.userId).on, true);
      assert.deepEqual((await logged(ctx, boss, 'staff_permission_changed')).map((p) => [p.permission, p.on, p.reason]), [['view_export_interest', true, 'Calls the producers']]);
    },
  },
  {
    name: 'the notice: off by default, needs the exact number, goes once to each person who agreed, and only inside the app',
    async run(ctx) {
      const boss = await club.staff(ctx, 'admin_super');
      const both = await interested(ctx, ['producer', 'exporter']);
      const leaving = await interested(ctx);
      await ctx.admin.query('update public.profiles set deletion_requested_at = now() where id = $1', [leaving.userId]);
      const before = await tell(ctx, boss);
      assert.deepEqual([before.on, before.sent], [false, 0]);
      await assert.rejects(tell(ctx, boss, before.waiting), /export_notice_off/);
      assert.equal((await club.notices(ctx, both, 'Ivy Club Export is open')).length, 0);
      await assert.rejects(tell(ctx, await club.staff(ctx, 'admin_operations')), /permission_denied/);

      await club.flip(ctx, 'export_open_notice', true);
      await assert.rejects(tell(ctx, boss, before.waiting + 1), /count_changed/);
      const pushes = async () => (await ctx.admin.query('select count(*)::int as n from public.push_event_deliveries where user_id = $1', [both.userId])).rows[0].n;
      const pushed = await pushes();
      const sent = await tell(ctx, boss, before.waiting);
      assert.deepEqual([sent.sent, sent.failed, sent.waiting], [before.waiting, 0, 0]);
      const mine = await club.notices(ctx, both, 'Ivy Club Export is open');
      assert.equal(mine.length, 1);
      assert.equal(await pushes(), pushed);
      assert.equal((await club.notices(ctx, leaving, 'Ivy Club Export is open')).length, 0);
      await assert.rejects(tell(ctx, boss, 0), /count_changed/);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.club_export_notices where user_id = $1', [both.userId])).rows[0].n, 1);
      assert.deepEqual((await logged(ctx, boss, 'export_open_notice_sent')).map((p) => p.sent), [before.waiting]);
      await club.flip(ctx, 'export_open_notice', false);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
