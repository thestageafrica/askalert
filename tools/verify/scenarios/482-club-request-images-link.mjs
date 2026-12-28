import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club product request: up to three pictures and a link that only staff can read';

const LINK = 'https://www.shop.example.com/lamp?ref=77';
const ask = (ctx, who, link = LINK, name = 'Standing fan') =>
  club.one(ctx, who, 'select public.club_request_product($1, $2, 4, 900000, $3) as r', [name, 'White, three speeds', link]);

export const tests = [
  {
    name: 'the member sees the domain, staff see the link, and nobody else sees either or the budget',
    async run(ctx) {
      await club.scannerOn(ctx);
      await club.flip(ctx, 'club_enabled', true);
      const me = await club.buyer(ctx);
      const other = await club.buyer(ctx);
      const made = await ask(ctx, me);
      const mine = await club.one(ctx, me, 'select public.club_my_requests() as r', []);
      assert.deepEqual([mine[0].link_domain, mine[0].budget_minor, 'link_url' in mine[0]], ['shop.example.com', 900000, false]);
      assert.ok(!JSON.stringify(mine).includes('ref=77'));
      assert.deepEqual(await club.one(ctx, other, 'select public.club_my_requests() as r', []), []);
      const vendor = await club.vendor(ctx);
      for (const who of [other, vendor]) {
        assert.doesNotMatch(JSON.stringify(await club.one(ctx, who, 'select public.club_list_open() as r', [])), /shop\.example|Standing fan/);
        await assert.rejects(() => club.one(ctx, who, 'select public.admin_club_requests() as r', []), /permission_denied/);
        await assert.rejects(() => club.call(ctx.as, who, 'select link_url from public.club_product_requests'), /permission denied/);
      }
      for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) {
        const row = (await club.one(ctx, await club.staff(ctx, role), 'select public.admin_club_requests() as r', [])).find((r) => r.id === made.request_id);
        assert.equal(row.link_url, LINK, role);
        assert.equal('budget_minor' in row, false, role);
      }
      assert.match(await club.refusedFor(ctx, await club.staff(ctx, 'admin_finance'), 'select public.admin_club_requests() as r'), /permission_denied/);
    },
  },
  {
    name: 'only an https link to a named site is taken',
    async run(ctx) {
      const me = await club.buyer(ctx);
      for (const bad of ['http://shop.example.com', 'javascript:alert(1)', 'https://user:pw@shop.example.com', 'https://localhost/x', 'shop.example.com', 'https://shop.example.com/<b>']) {
        await assert.rejects(() => ask(ctx, me, bad), /link_invalid|request_invalid/, bad);
      }
      assert.equal((await ask(ctx, me, '  ')).ok, true);
      await assert.rejects(() => ask(ctx, me, null, 'x'), /request_invalid/);
    },
  },
  {
    name: 'three pictures, not four; they belong to the sender and staff',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const other = await club.buyer(ctx);
      const { request_id: id } = await ask(ctx, me);
      const first = await club.picture(ctx, me, 'request', id);
      await club.picture(ctx, me, 'request', id, { status: null });
      const third = await club.picture(ctx, me, 'request', id);
      await assert.rejects(() => club.picture(ctx, me, 'request', id), /photo_limit/);
      await assert.rejects(() => club.picture(ctx, other, 'request', id), /not_authorised/);
      assert.deepEqual([await club.opens(ctx, me, first.path), await club.opens(ctx, other, first.path), await club.opens(ctx, await club.staff(ctx, 'admin_support'), first.path)], [true, false, true]);
      const mine = (await club.one(ctx, me, 'select public.club_my_requests() as r', [])).find((r) => r.id === id);
      assert.deepEqual(mine.images.map((i) => i.status), ['clean', 'scanning', 'clean']);
      await assert.rejects(() => club.one(ctx, other, 'select public.club_image_remove($1) as r', [third.id]), /not_authorised/);
      await club.one(ctx, me, 'select public.club_image_remove($1) as r', [first.id]);
      assert.equal(await club.opens(ctx, me, first.path), false);
      await club.picture(ctx, me, 'request', id);
    },
  },
  {
    name: 'a status change is recorded and tells the member once',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const { request_id: id } = await ask(ctx, me);
      const ops = await club.staff(ctx, 'admin_operations');
      for (let i = 0; i < 2; i += 1) await club.one(ctx, ops, "select public.admin_club_requests($1, 'planned') as r", [id]);
      const told = await ctx.admin.query("select count(*)::int as n from public.notifications where user_id = $1 and title = 'Your product request'", [me.userId]);
      assert.equal(told.rows[0].n, 1);
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_support'), "select public.admin_club_requests($1, 'declined') as r", [id]), /permission_denied/);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
