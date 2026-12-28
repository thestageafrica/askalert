import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club reviews: only the member who received the order, after delivery, with hiding and masking';

const save = (ctx, who, orderId, rating, text) => club.one(ctx, who, 'select public.club_save_review($1, $2, $3) as r', [orderId, rating, text]);
const read = (ctx, who, productId) => club.one(ctx, who, 'select public.club_product_reviews($1) as r', [productId]);

export const tests = [
  {
    name: 'not before delivery, not by another member, and once per order',
    async run(ctx) {
      const waiting = await club.delivered(ctx, { collect: false });
      await assert.rejects(() => save(ctx, waiting.me, waiting.order.order_id, 5, 'Lovely'), /review_closed/);
      const { me, order, productId } = await club.delivered(ctx);
      await assert.rejects(() => save(ctx, waiting.me, order.order_id, 5, 'Lovely'), /review_closed/);
      await assert.rejects(() => save(ctx, me, order.order_id, 6, 'Lovely'), /review_invalid/);
      await save(ctx, me, order.order_id, 5, 'Lovely');
      await save(ctx, me, order.order_id, 4, 'Good lamp');
      const seen = await read(ctx, waiting.me, productId);
      assert.deepEqual([seen.count, seen.average_tenths, seen.reviews[0].text, seen.reviews[0].mine], [1, 40, 'Good lamp', false]);
      assert.ok(!JSON.stringify(seen).includes(me.userId));
      await ctx.admin.query("update public.club_pickups set collected_at = now() - interval '91 days' where order_id = $1", [order.order_id]);
      await assert.rejects(() => save(ctx, me, order.order_id, 1, 'Late'), /review_closed/);
    },
  },
  {
    name: 'contact details are hidden before the review is stored',
    async run(ctx) {
      const { me, order } = await club.delivered(ctx);
      const made = await save(ctx, me, order.order_id, 5, 'Good. Call 0803 123 4567 or see https://shop.example.com/x');
      assert.equal(made.filtered, true);
      assert.doesNotMatch((await club.row(ctx, 'club_reviews', made.review_id)).body, /0803|4567|example/);
    },
  },
  {
    name: 'hiding takes a review and its pictures from members, needs a reason, and the writer sees it is being checked',
    async run(ctx) {
      await club.scannerOn(ctx);
      const { me, order, productId, sup } = await club.delivered(ctx);
      const other = await club.buyer(ctx);
      const { review_id: id } = await save(ctx, me, order.order_id, 5, 'Good');
      const pic = await club.picture(ctx, me, 'review', id);
      const qr = await club.picture(ctx, me, 'review', id, { qr: true });
      assert.deepEqual([await club.opens(ctx, other, pic.path), await club.opens(ctx, other, qr.path)], [true, false]);
      await club.one(ctx, sup, "select public.admin_club_image_decide($1, 'approve') as r", [qr.id]);
      assert.equal(await club.opens(ctx, other, qr.path), true);
      await assert.rejects(() => club.one(ctx, sup, 'select public.admin_club_reviews($1, true) as r', [id]), /reason_required/);
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_support'), "select public.admin_club_reviews($1, true, 'rude words') as r", [id]), /permission_denied/);
      await club.one(ctx, sup, "select public.admin_club_reviews($1, true, 'rude words') as r", [id]);
      const seen = await read(ctx, other, productId);
      assert.deepEqual([seen.count, seen.reviews], [0, []]);
      assert.equal(await club.opens(ctx, other, pic.path), false);
      assert.deepEqual((await read(ctx, me, productId)).reviews.map((r) => r.being_checked), [true]);
      await assert.rejects(() => club.picture(ctx, me, 'review', id), /not_authorised/);
      await club.one(ctx, sup, "select public.admin_club_reviews($1, false, 'looked again') as r", [id]);
      assert.equal((await read(ctx, other, productId)).count, 1);
    },
  },
  {
    name: 'a claim says which problem it is and can carry pictures that only the member and staff open',
    async run(ctx) {
      const { me, order, sup } = await club.delivered(ctx);
      await assert.rejects(() => club.one(ctx, me, "select public.club_open_claim($1, 'late', 'It came late to me') as r", [order.order_id]), /claim_invalid/);
      const { claim_id: id } = await club.one(ctx, me, "select public.club_open_claim($1, 'missing', 'One part is missing') as r", [order.order_id]);
      const pic = await club.picture(ctx, me, 'claim', id);
      const claim = (await club.one(ctx, sup, 'select public.admin_club_claims() as r', [])).find((c) => c.id === id);
      assert.deepEqual([claim.kind, claim.images.length], ['missing', 1]);
      assert.equal(await club.opens(ctx, await club.buyer(ctx), pic.path), false);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
