import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club shell: off by default, testers, joining, export interest, admin';

export const tests = [
  {
    name: 'closed to everyone until switched on, except a tester',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const see = () => club.one(ctx, who, "select public.my_club('import') as r", []);
      await assert.rejects(see, /club_off/);
      assert.deepEqual(await club.one(ctx, who, 'select public.my_club_access() as r', []), { import: false, export: false });
      const sup = await club.staff(ctx, 'admin_super');
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_operations'), "select public.admin_set_club_tester($1, true, 'trial run') as r", [who.userId]), /permission_denied/);
      await club.one(ctx, sup, "select public.admin_set_club_tester($1, true, 'trial run') as r", [who.userId]);
      assert.equal((await see()).joined, false);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.my_club('import')")), /permission denied/);
      await assert.rejects(() => club.call(ctx.as, who, 'select * from public.club_members'), /permission denied/);
    },
  },
  {
    name: 'export interest: consent, one entry per person and role, rate limited, counted without names',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const v = await club.vendor(ctx);
      const save = (consent = 'I agree that AskAlert may contact me') => club.one(ctx, v,
        "select public.club_export_interest_save('producer', array['cocoa'], 'small', 'Lagos', null, $1) as r", [consent]);
      await assert.rejects(() => save(''), /consent_required/);
      for (let i = 0; i < 6; i += 1) await save();
      await assert.rejects(() => save(), /rate_limited/);
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.club_export_interest where user_id = $1', [v.userId])).rows[0].n, 1);
      const view = await club.one(ctx, await club.staff(ctx, 'admin_support'), "select public.admin_club_overview('export') as r", []);
      assert.deepEqual(view.export_interest, [{ role: 'producer', category: 'cocoa', state: 'Lagos', people: 1 }]);
    },
  },
  {
    name: 'settings are a super admin’s, with a reason, and recorded',
    async run(ctx) {
      const save = (who, reason) => club.one(ctx, who, "select public.admin_save_club_settings('import', 'Group imports for members', 'A longer description of the import club.', 0, $1) as r", [reason]);
      await assert.rejects(async () => save(await club.staff(ctx, 'admin_finance'), 'new words'), /permission_denied/);
      const sup = await club.staff(ctx, 'admin_super');
      await assert.rejects(() => save(sup, ''), /reason_required/);
      await save(sup, 'new words');
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'club_settings_changed' and actor = $1", [sup.userId])).rows[0].n, 1);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
