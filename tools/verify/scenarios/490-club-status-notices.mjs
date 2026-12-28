import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: every change of status tells the members it matters to, once';

const move = (ctx, who, id, to) => club.one(ctx, who, 'select public.admin_move_club_batch($1, $2) as r', [id, to]);

export const tests = [
  {
    name: 'a new shipment tells the people who asked, with a link to it',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx);
      const [follows, wished, neither] = [await club.buyer(ctx), await club.buyer(ctx), await club.buyer(ctx)];
      await club.one(ctx, follows, 'select public.club_watch(true) as r', []);
      await club.one(ctx, wished, 'select public.club_wish($1, true) as r', [made.productId]);
      const next = await club.one(ctx, made.sup, "select public.admin_duplicate_club('batch', $1) as r", [made.batchId]);
      await club.one(ctx, made.sup, 'select public.admin_publish_club_batch($1, true) as r', [next]);
      for (const who of [follows, wished]) {
        const rows = await club.notices(ctx, who, 'A new shipment is open');
        assert.equal(rows.length, 1);
        assert.ok(JSON.stringify(rows[0]).includes(`/app/club/item/?id=${next}`));
      }
      assert.equal((await club.notices(ctx, neither)).length, 0);
      await club.one(ctx, follows, 'select public.club_watch(false) as r', []);
    },
  },
  {
    name: 'full, ordered, on its way, arrived, ready and closed: one notice each, and steps between them one each',
    async run(ctx) {
      const { me } = await club.delivered(ctx);
      const bodies = (await club.notices(ctx, me)).map((n) => n.body ?? '');
      for (const words of [/is full/, /was ordered/, /At the supplier warehouse/, /Packed with/, /on its way/, /In customs/, /arrived at the Lagos hub/, /ready for pickup/i, /Everyone has collected/]) {
        assert.equal(bodies.filter((b) => words.test(b)).length, 1, `${words}: ${bodies.join(' | ')}`);
      }
    },
  },
  {
    name: 'a cancelled shipment tells people who only showed interest, too',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const me = await club.buyer(ctx);
      await club.interest(ctx, me, made.batchId);
      await move(ctx, made.sup, made.batchId, 'CANCELLED');
      assert.equal((await club.notices(ctx, me, 'Shipment cancelled')).length, 1);
    },
  },
  {
    name: 'a shipment cannot jump to ready without its steps, so nobody is left without a pickup code',
    async run(ctx) {
      const { sup, batchId } = await club.delivered(ctx, { collect: false, upTo: 'arrived_hub' });
      await assert.rejects(() => move(ctx, sup, batchId, 'READY'), /transition_refused/);
      await club.step(ctx, sup, batchId, 'ready_for_pickup');
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.club_pickups k join public.club_orders o on o.id = k.order_id where o.batch_id = $1', [batchId])).rows[0].n, 1);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
