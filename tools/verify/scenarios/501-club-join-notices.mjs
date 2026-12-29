import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import * as j from '../p39-club-join.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: what a new member is told, and a link that is set later';

const link = (ctx, identity, side) => j.service(ctx, 'select public.club_group_link_for_send($1, $2) as r', [identity, side]);

export const tests = [
  {
    name: 'no link yet: soon, a staff flag, and a link set later goes on WhatsApp only inside the 24 hours',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const ops = await club.staff(ctx, 'admin_operations');
      const [near, far] = [await club.buyer(ctx), await club.buyer(ctx)];
      const a = await j.join(ctx, near, 'import');
      const b = await j.join(ctx, far, 'import', { hoursAgo: 30 });
      assert.deepEqual([a.outcome, a.link, b.link], ['joined', false, false]);
      assert.deepEqual(await club.one(ctx, near, "select public.my_club_group('import') as r", []), { link: null, status: 'waiting' });
      assert.match((await j.notices(ctx, near)).at(-1).body, /arrive soon/);
      const flag = await club.one(ctx, ops, "select public.admin_club_overview('import') as r", []);
      assert.ok(flag.waiting_for_link >= 2);
      assert.equal(await link(ctx, a.identity, 'import'), null);

      const saved = await j.group(ctx, ops, { label: 'First', link: j.LINK('First1') });
      assert.ok(saved.told >= 2 && saved.whatsapp >= 1 && saved.whatsapp < saved.told);
      const [sent, none] = [await j.outbox(ctx, a.identity), await j.outbox(ctx, b.identity)];
      assert.equal(sent.length, 1);
      assert.deepEqual([sent[0].payload.clubGroupLink, sent[0].payload.serviceWindowOnly, sent[0].payload.body.includes('[group link]')], ['import', true, true]);
      assert.equal(none.length, 0);
      assert.match((await j.notices(ctx, far)).at(-1).body, /in the app only/);
      assert.equal((await club.one(ctx, ops, "select public.admin_club_overview('import') as r", [])).waiting_for_link, 0);
      assert.equal((await club.one(ctx, far, "select public.my_club_group('import') as r", [])).link, j.LINK('First1'));
      // Saving it again sends nothing again.
      assert.deepEqual([(await j.group(ctx, ops, { id: saved.id, label: 'First' })).told, (await j.outbox(ctx, a.identity)).length], [0, 1]);
    },
  },
  {
    name: 'each side gives its own link, for the send and in the app',
    async run(ctx) {
      const ops = await club.staff(ctx, 'admin_operations');
      await j.group(ctx, ops, { side: 'export', label: 'Exporters', link: j.LINK('Export1') });
      const me = await club.vendor(ctx);
      const x = await j.join(ctx, me, 'export');
      assert.deepEqual([x.outcome, x.side, x.link], ['joined', 'export', true]);
      assert.equal(await link(ctx, x.identity, 'export'), j.LINK('Export1'));
      assert.equal(await link(ctx, x.identity, 'import'), null, 'not a member of that side');
      const { code } = await j.start(ctx, me, 'import');
      assert.equal((await j.send(ctx, x.number, code, { identity: x.identity })).side, 'import');
      assert.equal(await link(ctx, x.identity, 'import'), j.LINK('First1'));
      const notice = (await j.notices(ctx, me)).at(-1);
      assert.match(notice.body, /club page/);
      assert.doesNotMatch(JSON.stringify(notice), /chat\.whatsapp/);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
