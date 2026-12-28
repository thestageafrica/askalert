import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, job, one, setSwitch } from '../p35-fixtures.mjs';

export const title = 'Second approver: audit, notifications, who sees it, and nothing new for the vendor';

const staff = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const settings = (ctx, who, enabled, threshold = 100000) =>
  one(ctx, who, 'select public.admin_set_payout_approval_settings($1, $2, 48, $3) as r', [enabled, threshold, 'owner asked']);
const noted = async (ctx, type) => (await ctx.admin.query(
  'select title, body, audience, audience_role, audience_admin_id from public.admin_notifications where entity_type = $1', [type])).rows;
const vendorSees = async (ctx, x) => ({
  earnings: await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', []),
  messages: (await ctx.admin.query('select event_type, body from public.notifications where user_id = $1 order by created_at, event_type', [x.vendor.userId])).rows,
});

export const tests = [
  {
    name: 'only a super admin changes the settings; each change is recorded and told to super admins, without amounts',
    async run(ctx) {
      for (const role of ['admin_finance', 'admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await staff(ctx, role);
        await assert.rejects(() => settings(ctx, who, true), /super_admin_required/);
      }
      const sup = await staff(ctx, 'admin_super');
      assert.equal((await settings(ctx, sup, true)).changed, true);
      assert.equal((await settings(ctx, sup, true)).changed, false);
      const audit = await ctx.admin.query("select actor from public.audit_log where action = 'payout_approval_settings_changed'");
      assert.deepEqual(audit.rows, [{ actor: sup.userId }]);
      const [n] = await noted(ctx, 'payout_approval_settings');
      assert.deepEqual([n.audience, n.audience_role], ['role', 'admin_super']);
      assert.doesNotMatch(`${n.title} ${n.body}`, /\d/);
    },
  },
  {
    name: 'one notification to each eligible approver, an audit entry per step with ids only, and the vendor sees nothing new',
    async run(ctx) {
      const [asker, finance, sup] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_super')];
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const before = await vendorSees(ctx, x);
      const asked = await one(ctx, asker, 'select public.admin_release_payout($1) as r', [x.payoutId]);
      assert.equal(asked.status, 'waiting_approval');
      assert.deepEqual(await vendorSees(ctx, x), before);

      const notes = await noted(ctx, 'payout');
      const to = notes.map((n) => n.audience_admin_id);
      assert.ok(to.includes(finance.userId) && to.includes(sup.userId) && !to.includes(asker.userId));
      assert.equal(new Set(to).size, to.length);
      const eligible = await ctx.admin.query(
        "select count(distinct user_id)::int as n from public.user_roles where role in ('admin_super', 'admin_finance') and status = 'active'");
      assert.equal(to.length, eligible.rows[0].n - 1);
      for (const n of notes) assert.doesNotMatch(`${n.title} ${n.body}`, /\d|P13x|Test/);
      const inbox = await one(ctx, finance, 'select public.admin_list_notifications() as r', []);
      assert.match(JSON.stringify(inbox), /second approval/);

      await one(ctx, finance, 'select public.admin_reject_payout_approval($1, $2) as r', [asked.approval_id, 'checking the account']);
      const { rows } = await ctx.admin.query("select action, payload from public.audit_log where record_id = $1 and action like 'payout_approval%' order by created_at, action", [x.payoutId]);
      assert.deepEqual(rows.map((r) => r.action).sort(), ['payout_approval_rejected', 'payout_approval_requested']);
      for (const r of rows) {
        assert.deepEqual(Object.keys(r.payload).sort(), ['approval_id', 'decided_by', 'requested_by']);
        assert.equal(r.payload.requested_by, asker.userId);
      }
    },
  },
  {
    name: 'those who see payouts see the trail; nobody else, and no browser touches the tables',
    async run(ctx) {
      const readonly = await staff(ctx, 'admin_readonly');
      const id = (await ctx.admin.query('select payout_id from public.payout_approvals limit 1')).rows[0].payout_id;
      const view = await one(ctx, readonly, 'select public.admin_payout_approvals($1) as r', [[id]]);
      const [r] = view.requests;
      assert.deepEqual([r.status, r.can_approve, r.can_cancel, r.reason], ['rejected', false, false, 'checking the account']);
      assert.match(r.vendor_code, /^VN-\d+$/);
      assert.equal(r.account_last4.length, 4);
      const vendor = (await ctx.admin.query('select v.user_id from public.vendor_profiles v join public.payouts o on o.vendor_profile_id = v.id where o.id = $1', [id])).rows[0];
      await assert.rejects(() => call(ctx.as, { userId: vendor.user_id }, 'select public.admin_payout_approvals()'), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_payout_approvals()')), /permission denied/);
      for (const sql of ['select * from public.payout_approvals', "update public.payout_approval_settings set enabled = false",
        "select set_config('askalert.release_trial', 'on', true) from public.payout_approvals"]) {
        await assert.rejects(() => ctx.as(signedIn(readonly.userId), (c) => c.query(sql)), /permission denied/);
      }
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000336_payout_second_approval${end}`, import.meta.url), 'utf8');
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await setSwitch(ctx, false);
      const x = await job(ctx);
      assert.equal((await one(ctx, x.world.ops, 'select public.admin_release_payout($1) as r', [x.payoutId])).status, 'processing');
      await ctx.admin.query(sql('migrations', '.sql'));
      const s = await ctx.admin.query('select enabled from public.payout_approval_settings');
      assert.deepEqual(s.rows, [{ enabled: false }]);
    },
  },
  cleanup,
];
