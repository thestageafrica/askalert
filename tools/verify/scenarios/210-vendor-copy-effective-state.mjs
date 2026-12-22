/**
 * Scenario 210: the effective state of a vendor copy of a WhatsApp template (migration 160).
 * A copy is used only when the super admin's switch is on AND the registry status (Meta approval, or Disable) is 'approved'.
 * Every other combination keeps the original template. The admin page reads the switches, who changed them and when.
 * All values are made up.
 */
import assert from 'node:assert/strict';
import { createAdmin, run as runAs } from '../helpers.mjs';

export const title = 'Vendor copy effective state: used only when the switch is on and Meta shows approved; Disable and any other status stop it; admin read shows who and when';

const COPY = 'askalert_job_price_ready_vendor';
const setStatus = (admin, status) => admin.query('update public.whatsapp_templates set status = $2 where name = $1', [COPY, status]);
const flag = async (ctx) => (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.wa_vendor_template_flags() as f'))).rows[0].f[COPY];
const setSwitch = (ctx, who, on) => runAs(ctx.as, who, 'select public.set_wa_vendor_template_approved($1, $2)', [COPY, on]);

export const tests = [
  {
    name: 'every combination of switch and status: only switch on + approved is used (draft, submitted, rejected, paused, disabled all stop it)',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      try {
        for (const status of ['draft', 'submitted', 'approved', 'rejected', 'paused', 'disabled']) {
          await setStatus(ctx.admin, status);
          await setSwitch(ctx, sup, false);
          assert.equal(await flag(ctx), false, `switch off + ${status}`);
          await setSwitch(ctx, sup, true);
          assert.equal(await flag(ctx), status === 'approved', `switch on + ${status}`);
        }
      } finally {
        await setSwitch(ctx, sup, false);
        await setStatus(ctx.admin, 'draft');
      }
    },
  },
  {
    name: 'Disable (status disabled) stops a copy whose switch is on, and moving it back to approved restores it without touching the switch',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      try {
        await setStatus(ctx.admin, 'approved');
        await setSwitch(ctx, sup, true);
        assert.equal(await flag(ctx), true);
        await setStatus(ctx.admin, 'disabled');
        assert.equal(await flag(ctx), false);
        const raw = (await ctx.admin.query("select value from public.app_settings where key = $1", ['wa_vendor_template_' + COPY])).rows[0].value;
        assert.equal(raw, true, 'the switch itself is unchanged');
        await setStatus(ctx.admin, 'approved');
        assert.equal(await flag(ctx), true);
      } finally {
        await setSwitch(ctx, sup, false);
        await setStatus(ctx.admin, 'draft');
      }
    },
  },
  {
    name: 'the admin read: any admin can read the four switches with status, who changed it last and when; non-admins and anon cannot; a never-changed switch has no author',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const reader = await createAdmin(ctx.admin, 'admin_readonly');
      const read = async (who) => (await runAs(ctx.as, who, 'select public.admin_vendor_template_switches() as r')).rows[0].r;
      const before = (await read(reader)).find((r) => r.name === 'askalert_plug_reward_earned_vendor');
      assert.equal(before.enabled, false);
      assert.equal(before.changed_at, null);
      assert.equal(before.changed_by, null);
      try {
        await setSwitch(ctx, sup, true);
        const list = await read(reader);
        assert.equal(list.length, 4);
        const row = list.find((r) => r.name === COPY);
        assert.equal(row.enabled, true);
        assert.equal(row.status, 'draft', 'the raw status is shown, so the page can say why it is not used');
        assert.ok(row.changed_by, 'who');
        assert.ok(row.changed_at, 'when');
        assert.deepEqual(Object.keys(row).sort(), ['changed_at', 'changed_by', 'enabled', 'name', 'status'], 'no body text, no ids');
        await assert.rejects(ctx.as({ role: 'authenticated', sub: '00000000-0000-4000-8000-0000000000aa' }, (c) => c.query('select public.admin_vendor_template_switches()')), /not_authorised/);
        await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_vendor_template_switches()')), /not_authorised|permission denied/);
      } finally { await setSwitch(ctx, sup, false); }
    },
  },
  {
    name: 'a switch can still be changed only by a super admin through the setter; the table cannot be written directly by an admin',
    async run(ctx) {
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      await assert.rejects(setSwitch(ctx, ops, true), /not_authorised/);
      await runAs(ctx.as, ops, "update public.app_settings set value = 'true'::jsonb where key = $1", ['wa_vendor_template_' + COPY]).catch(() => null);
      const raw = (await ctx.admin.query('select value from public.app_settings where key = $1', ['wa_vendor_template_' + COPY])).rows[0].value;
      assert.equal(raw, false, 'a direct write by an admin does not turn the switch on');
    },
  },
];
