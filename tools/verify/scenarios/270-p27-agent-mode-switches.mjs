import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asAnon, asUser, newUser, staffUser } from '../p24x-fixtures.mjs';

export const title = 'Pilot switches: only admin_super changes Assist and Autopilot; on needs a reason; one audit row per change';

const SETTERS = [
  ['ASSIST_ENABLED', 'admin_set_assist_enabled', 'assist_enabled'],
  ['AGENT_AUTOPILOT_ENABLED', 'admin_set_autopilot_enabled', 'autopilot_enabled'],
];
const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');

const value = async (admin, key) =>
  (await admin.query("select coalesce((value->>'enabled')::boolean, false) as e from public.app_settings where key = $1", [key])).rows[0]?.e ?? false;
const rows = async (admin, action) =>
  (await admin.query('select count(*)::int as n from public.audit_log where action = $1', [action])).rows[0].n;
const off = (admin) =>
  admin.query("update public.app_settings set value = '{\"enabled\": false}'::jsonb where key in ('ASSIST_ENABLED', 'AGENT_AUTOPILOT_ENABLED')");

export const tests = [
  {
    name: 'anon, a member and every other admin role cannot change either switch or read the screen',
    async run({ admin, as }) {
      await off(admin);
      const others = [await newUser(admin)];
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) others.push(await staffUser(admin, role));
      for (const [key, fn, action] of SETTERS) {
        const before = await rows(admin, action);
        const call = `select public.${fn}(true, 'pilot test change')`;
        await assert.rejects(asAnon(as, call), /permission denied/);
        for (const who of others) await assert.rejects(asUser(as, who, call), /permission_denied/);
        assert.equal(await value(admin, key), false);
        assert.equal(await rows(admin, action), before);
      }
      await assert.rejects(asAnon(as, 'select public.admin_get_agent_modes()'), /permission denied/);
      for (const who of others) await assert.rejects(asUser(as, who, 'select public.admin_get_agent_modes()'), /permission_denied/);
      await assert.rejects(asUser(as, others[1], "select public.agent_mode_write('ASSIST_ENABLED', 'x', true, 'pilot test')"), /permission denied/);
    },
  },
  {
    name: 'super admin turns each on with a reason and off with none; one audit row per change and none without one',
    async run({ admin, as }) {
      await off(admin);
      const boss = await staffUser(admin, 'admin_super');
      for (const [key, fn, action] of SETTERS) {
        const before = await rows(admin, action);
        await assert.rejects(asUser(as, boss, `select public.${fn}(true)`), /reason_required/);
        await assert.rejects(asUser(as, boss, `select public.${fn}(true, 'ok')`), /reason_length/);
        await assert.rejects(asUser(as, boss, `select public.${fn}(true, 'ask 08031234567 first')`), /reason_has_contact/);
        assert.equal(await rows(admin, action), before);
        await asUser(as, boss, `select public.${fn}(true, 'pilot test with staff')`);
        assert.equal(await value(admin, key), true);
        assert.equal(await rows(admin, action), before + 1);
        await asUser(as, boss, `select public.${fn}(true, 'pilot test again')`);
        assert.equal(await rows(admin, action), before + 1, 'no change, no row');
        const seen = (await asUser(as, boss, 'select public.admin_get_agent_modes() as r')).rows[0].r.find((m) => m.key === key);
        assert.equal(seen.enabled, true);
        assert.ok(seen.changed_by && seen.changed_at);
        assert.equal(seen.reason, 'pilot test with staff');
        await asUser(as, boss, `select public.${fn}(false)`);
        assert.equal(await value(admin, key), false);
        assert.equal(await rows(admin, action), before + 2);
      }
    },
  },
  {
    name: 'the rollback restores the one-argument Assist setter and removes the rest; the migration applies again',
    async run({ admin, as }) {
      const boss = await staffUser(admin, 'admin_super');
      const names = async () =>
        (await admin.query(
          `select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace
            and proname in ('admin_set_assist_enabled', 'admin_set_autopilot_enabled', 'admin_get_agent_modes') order by 1`,
        )).rows.map((r) => r.f);
      try {
        await admin.query(sqlFile('rollbacks', '20261211000212_agent_mode_switches.down.sql'));
        assert.deepEqual(await names(), ['admin_set_assist_enabled(boolean)']);
        await asUser(as, boss, 'select public.admin_set_assist_enabled(false)');
      } finally {
        await admin.query(sqlFile('migrations', '20261211000212_agent_mode_switches.sql'));
      }
      assert.deepEqual(await names(), [
        'admin_get_agent_modes()',
        'admin_set_assist_enabled(boolean,text)',
        'admin_set_autopilot_enabled(boolean,text)',
      ]);
    },
  },
];
