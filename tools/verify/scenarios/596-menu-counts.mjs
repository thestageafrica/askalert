/** Scenario 596: the numbers beside the menu items, for staff and for a buyer (migration 509). */
import assert from 'node:assert/strict';
import { makeWorld } from '../p13x-fixtures.mjs';
import { dispute, paidJob, rpc, staff } from '../p44-fixtures.mjs';

export const title = 'Menu counts: what waits for staff, and which requests have news for the buyer';
const counts = (ctx, who) => rpc(ctx, who, 'select public.admin_menu_counts() as r');
const news = (ctx, who) => rpc(ctx, who, 'select public.my_request_news() as r');
const notice = (ctx, user, url, mode = 'buyer') =>
  ctx.admin.query("insert into public.notifications (user_id, event_type, title, body, url, mode) values ($1, 'quote_received', 'A quote', 'A vendor answered', $2, $3)", [user, url, mode]);

export const tests = [
  {
    name: 'Work that waits is counted, a dispute once, and the number falls when the work is done',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const before = await counts(ctx, ops);
      const x = await paidJob(ctx);
      await dispute(ctx, x);
      const after = await counts(ctx, ops);
      assert.equal(after.waiting['/disputes'], before.waiting['/disputes'] + 1);
      assert.equal(after.disputes.issues, before.disputes.issues + 1);
      await ctx.admin.query("update public.claims set status = 'closed' where booking_id = $1", [x.bookingId]);
      assert.equal((await counts(ctx, ops)).waiting['/disputes'], before.waiting['/disputes']);
      assert.ok(!/[a-z]{3,}@|\+234|kobo/.test(JSON.stringify(after)), 'numbers only');
    },
  },
  {
    name: 'New requests are counted until this person opens the page. Another person still sees them',
    async run(ctx) {
      const [a, b] = [await staff(ctx, 'admin_support'), await staff(ctx, 'admin_operations')];
      await makeWorld(ctx);
      const n = (await counts(ctx, a)).fresh['/requests'];
      assert.ok(n >= 1);
      await rpc(ctx, a, "select public.admin_page_opened('/requests') as r");
      assert.equal((await counts(ctx, a)).fresh['/requests'], 0);
      assert.equal((await counts(ctx, b)).fresh['/requests'], n);
      await assert.rejects(rpc(ctx, a, "select public.admin_page_opened('/payments') as r"), /invalid_page/);
    },
  },
  {
    name: 'Finance gets the money pages only. A buyer and a visitor get nothing',
    async run(ctx) {
      const finance = await staff(ctx, 'admin_finance');
      const seen = await counts(ctx, finance);
      assert.deepEqual(Object.keys(seen.waiting).sort(), ['/disputes', '/payments', '/payouts']);
      assert.deepEqual([seen.fresh, Object.keys(seen.disputes)], [{}, ['inbox']]);
      const w = await makeWorld(ctx);
      await assert.rejects(counts(ctx, w.buyer), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_menu_counts()')), /permission denied/);
    },
  },
  {
    name: 'A buyer sees which requests have news, once each, and opening the request reads them',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const other = await makeWorld(ctx);
      const id = w.created.request_id;
      const otherId = other.created.request_id;
      await ctx.admin.query('update public.notifications set read_at = now() where user_id = $1', [w.buyer]);
      assert.deepEqual(await news(ctx, w.buyer), []);
      await notice(ctx, w.buyer, `/app/request/open/?id=${id}`);
      await notice(ctx, w.buyer, `/app/request/open/?id=${id}&tab=quotes`);
      await notice(ctx, w.buyer, `/app/request/open/?id=${otherId}`);
      await notice(ctx, w.buyer, '/app/plan/');
      assert.deepEqual(await news(ctx, w.buyer), [id]);
      await rpc(ctx, w.buyer, 'select public.my_request_opened($1) as r', [id]);
      assert.deepEqual(await news(ctx, w.buyer), []);
      const left = (await ctx.admin.query('select count(*)::int as n from public.notifications where user_id = $1 and read_at is null', [w.buyer])).rows[0].n;
      assert.equal(left, 2, 'the plan notice and the notice about a request that is not theirs stay unread');
    },
  },
  {
    name: 'A notice that opens a buyer request is on the buyer side, even when its event is named after a vendor',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const modes = (await ctx.admin.query("select distinct mode from public.notifications where user_id = $1 and url like '/app/request/%'", [w.buyer])).rows.map((r) => r.mode);
      assert.deepEqual(modes, ['buyer']);
    },
  },
];
