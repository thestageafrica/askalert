import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import * as j from '../p39-club-join.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: who sees a group link, and which one a new member gets';

const mine = (ctx, who, side = 'import') => club.one(ctx, who, 'select public.my_club_group($1) as r', [side]);

export const tests = [
  {
    name: 'only members and the staff who edit can read the whole link; others see it masked or not at all',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const ops = await club.staff(ctx, 'admin_operations');
      const { id } = await j.group(ctx, ops, { label: 'Readers', link: j.LINK('Readers1') });
      const member = await club.buyer(ctx);
      await j.join(ctx, member, 'import');
      assert.equal((await mine(ctx, member)).link, j.LINK('Readers1'));
      await assert.rejects(async () => mine(ctx, await club.buyer(ctx)), /not_a_member/);
      await assert.rejects(() => mine(ctx, member, 'export'), /not_a_vendor/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (x) => x.query("select public.my_club_group('import')")), /permission denied/);
      assert.equal(await club.one(ctx, ops, 'select public.admin_club_group_link($1) as r', [id]), j.LINK('Readers1'));
      for (const role of ['admin_support', 'admin_readonly']) {
        const who = await club.staff(ctx, role);
        const seen = await club.one(ctx, who, "select public.admin_club_groups('import') as r", []);
        assert.ok(seen.groups.some((g) => g.masked === 'chat.whatsapp.com/…ers1'));
        assert.doesNotMatch(JSON.stringify(seen), /Readers1/);
        await assert.rejects(() => club.one(ctx, who, 'select public.admin_club_group_link($1) as r', [id]), /permission_denied/);
        await assert.rejects(() => j.group(ctx, who, { link: j.LINK('Other1') }), /permission_denied/);
      }
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_finance'), "select public.admin_club_groups('import') as r", []), /permission_denied/);
      await assert.rejects(() => club.call(ctx.as, member, 'select * from public.club_groups'), /permission denied/);
    },
  },
  {
    name: 'only a chat.whatsapp.com invite is accepted, and the link stays out of the label and notes',
    async run(ctx) {
      const ops = await club.staff(ctx, 'admin_operations');
      for (const link of ['http://chat.whatsapp.com/Scenario1234', 'https://chat.whatsapp.com.evil.test/Scenario1234', 'https://wa.me/2348000000000', 'https://chat.whatsapp.com/', 'https://chat.whatsapp.com/Scenario1234?x=1', ' ']) {
        await assert.rejects(() => j.group(ctx, ops, { link }), /group_link_invalid/, link);
      }
      await assert.rejects(() => j.group(ctx, ops, { link: j.LINK('Fine1'), notes: `see ${j.LINK('Fine1')}` }), /group_invalid/);
      await assert.rejects(() => j.group(ctx, ops, { link: j.LINK('Fine1'), status: 'gone' }), /group_invalid/);
    },
  },
  {
    name: 'a full or retired link moves new members on; the audit names the change and never the link',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const older = await j.group(ctx, sup, { label: 'Older', link: j.LINK('Older1') });
      const newer = await j.group(ctx, sup, { label: 'Newer', link: j.LINK('Newer1') });
      const joiner = async () => { const who = await club.buyer(ctx); await j.join(ctx, who, 'import'); return { who, link: (await mine(ctx, who)).link }; };
      const first = await joiner();
      assert.equal(first.link, j.LINK('Newer1'));
      await j.group(ctx, sup, { id: newer.id, label: 'Newer', status: 'full' });
      assert.equal((await joiner()).link, j.LINK('Older1'));
      assert.equal((await mine(ctx, first.who)).link, j.LINK('Newer1'), 'already in it');
      await j.group(ctx, sup, { id: newer.id, label: 'Newer', status: 'retired' });
      assert.equal((await mine(ctx, first.who)).link, j.LINK('Older1'));
      const audit = (await ctx.admin.query("select payload from public.audit_log where action = 'club_group_saved' and record_id = $1 order by created_at", [newer.id])).rows;
      assert.deepEqual(audit.map((r) => [r.payload.old_status, r.payload.status, r.payload.link_changed]), [[null, 'active', true], ['active', 'full', false], ['full', 'retired', false]]);
      assert.equal((await ctx.admin.query("select count(*)::int as n from public.audit_log where payload::text like '%chat.whatsapp%'")).rows[0].n, 0);
      await j.group(ctx, sup, { id: older.id, label: 'Older', status: 'retired' });
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
