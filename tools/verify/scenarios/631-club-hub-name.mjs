/** Scenario 631: the city of the Ivy Club hub is a setting every text reads (migration 548). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Ivy Club: the hub name is a setting, and every text follows it';

const save = (ctx, who, name, reason = 'We moved the hub') => club.one(ctx, who, 'select public.admin_save_club_hub($1, $2) as r', [name, reason]);
const mine = (ctx, who, side = 'import') => club.one(ctx, who, 'select public.my_club($1) as r', [side]);

export const tests = [
  {
    name: 'it is Lagos until somebody changes it, and only a super admin can, with a reason',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const me = await club.buyer(ctx);
      assert.equal((await mine(ctx, me)).hub, 'Lagos');
      for (const role of club.STAFF_ROLES.filter((r) => r !== 'admin_super')) await assert.rejects(save(ctx, await club.staff(ctx, role), 'Abuja'), /permission_denied/);
      await assert.rejects(save(ctx, me, 'Abuja'), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_save_club_hub('Abuja', 'no reason at all')")), /permission denied/);
      await assert.rejects(club.one(ctx, me, 'select public.club_hub_name() as r', []), /permission denied/);
      const boss = await club.staff(ctx, 'admin_super');
      await assert.rejects(save(ctx, boss, 'Abuja', 'x'), /reason_required/);
      for (const bad of ['', 'A', 'https://x.test', 'Abuja 08012345678', 'x'.repeat(41)]) await assert.rejects(save(ctx, boss, bad), /hub_invalid/);
      assert.equal((await mine(ctx, me)).hub, 'Lagos');
    },
  },
  {
    name: 'a change shows on the club page, the shipment page, the staff page and the next notice, and is in the audit log',
    async run(ctx) {
      const boss = await club.staff(ctx, 'admin_super');
      try {
        await save(ctx, boss, " Port Harcourt ");
        const log = await ctx.admin.query("select payload from public.audit_log where actor = $1 and action = 'club_hub_changed'", [boss.userId]);
        assert.deepEqual(log.rows.map((r) => [r.payload.old, r.payload.new, r.payload.reason]), [['Lagos', 'Port Harcourt', 'We moved the hub']]);
        const { me, batchId } = await club.delivered(ctx, { collect: false, upTo: 'arrived_hub' });
        assert.equal((await mine(ctx, me)).hub, 'Port Harcourt');
        assert.equal((await club.one(ctx, me, 'select public.club_item($1) as r', [batchId])).hub, 'Port Harcourt');
        assert.equal((await club.one(ctx, boss, "select public.admin_club_overview('import') as r", [])).hub, 'Port Harcourt');
        const bodies = (await club.notices(ctx, me)).map((n) => n.body ?? '').join(' | ');
        assert.match(bodies, /arrived at the Port Harcourt hub/);
        assert.doesNotMatch(bodies, /Lagos hub/);
      } finally {
        await save(ctx, boss, 'Lagos');
      }
    },
  },
  {
    name: 'a vendor sees the day they sent their Export details',
    async run(ctx) {
      const seller = await club.vendor(ctx);
      await club.one(ctx, seller, "select public.club_export_interest_save('producer', array['cocoa'], 'medium', 'Ogun', '', 'I agree that AskAlert may contact me.') as r", []);
      const saved = (await mine(ctx, seller, 'export')).interest;
      assert.equal(saved.length, 1);
      assert.ok(Math.abs(Date.parse(`${saved[0].sent_at}`) - Date.now()) < 24 * 3600 * 1000);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
