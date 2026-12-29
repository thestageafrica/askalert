/** Scenario 515: ratings (migration 441): who may rate, tags, the edit window, one reply, hiding, and what buyers are shown. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dispute, paidJob, row, rpc, staff, withSetting } from '../p44-fixtures.mjs';
import { notificationsFor } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

export const title = 'Vendor ratings: only after a completed job, one each, editable for a while, one reply, hidden ones left out, and no misleading average';

const rate = (ctx, x, stars = 5, text = 'Neat work', tags = ['on_time']) => rpc(ctx, x.buyer, 'select public.buyer_submit_review($1, $2, $3, null, $4) as r', [x.bookingId, stars, text, tags]);
const summary = async (ctx, vendor) => (await row(ctx, 'select public.vendor_rating($1) as r', [vendor])).r;

export const tests = [
  {
    name: 'a buyer rates a completed job once; an unfinished job, another buyer, a bad tag or a long text is refused',
    async run(ctx) {
      const open = await paidJob(ctx);
      await assert.rejects(() => rate(ctx, open), /booking_not_completed/);
      const x = await paidJob(ctx, { done: true });
      await assert.rejects(() => rpc(ctx, open.buyer, 'select public.buyer_submit_review($1, 5) as r', [x.bookingId]), /not_authorised/);
      await assert.rejects(() => rate(ctx, x, 6), /invalid_rating/);
      await assert.rejects(() => rate(ctx, x, 5, '', ['cheapest_in_town']), /invalid_tags/);
      await assert.rejects(() => rate(ctx, x, 5, 'a'.repeat(601)), /comment_too_long/);
      await rate(ctx, x, 4, 'Good. Call 08031234567 or @fixer_ng');
      await assert.rejects(() => rate(ctx, x), /review_exists/);
      const mine = await rpc(ctx, x.buyer, 'select public.buyer_booking_review($1) as r', [x.bookingId]);
      assert.deepEqual([mine.rating, mine.tags], [4, ['on_time']]);
      assert.doesNotMatch(mine.comment, /0803|fixer_ng/);
      assert.equal(await rpc(ctx, x.vendor, 'select public.buyer_booking_review($1) as r', [x.bookingId]), null);
    },
  },
  {
    name: 'the buyer can change it until the window closes; nobody else can',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const { review_id: id } = await rate(ctx, x);
      const edit = (who) => rpc(ctx, who, "select public.buyer_edit_review($1, 2, 'It broke again', array['poor_work']) as r", [id]);
      await assert.rejects(() => edit(x.vendor), /not_authorised/);
      await edit(x.buyer);
      assert.deepEqual(await row(ctx, 'select rating, tags, edited_at is not null as edited from public.reviews where id = $1', [id]), { rating: 2, tags: ['poor_work'], edited: true });
      await ctx.admin.query("update public.reviews set created_at = created_at - interval '8 days' where id = $1", [id]);
      await assert.rejects(() => edit(x.buyer), /edit_closed/);
      assert.equal((await rpc(ctx, x.buyer, 'select public.buyer_booking_review($1) as r', [x.bookingId])).edit_until, null);
    },
  },
  {
    name: 'the vendor answers once, with contact details masked, and the buyer is told; another vendor cannot',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const { review_id: id } = await rate(ctx, x);
      const other = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const reply = (who, text = 'Thank you. My number is 08031234567') => rpc(ctx, who, 'select public.vendor_reply_review($1, $2) as r', [id, text]);
      await assert.rejects(() => reply(other), /not_authorised/);
      await reply(x.vendor);
      await assert.rejects(() => reply(x.vendor, 'And another thing'), /already_replied/);
      assert.doesNotMatch((await row(ctx, 'select vendor_reply from public.reviews where id = $1', [id])).vendor_reply, /0803/);
      const buyerId = x.buyer.userId ?? x.buyer;
      assert.equal((await notificationsFor(ctx.admin, buyerId, 'review_reply')).length, 1);
    },
  },
  {
    name: 'under the least number of ratings no average is claimed, and the setting moves the line',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      await rate(ctx, x, 5);
      const vendor = x.vendor.profileId;
      assert.deepEqual(await summary(ctx, vendor), { count: 1, stars: 5, is_new: true, average: null });
      await withSetting(ctx, 'rating_min_count', 1, async () => assert.deepEqual(await summary(ctx, vendor), { count: 1, stars: 5, is_new: false, average: 5 }));
      const none = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      assert.deepEqual(await summary(ctx, none.profileId), { count: 0, stars: null, is_new: true, average: null });
    },
  },
  {
    name: 'staff hide a rating with a reason: it leaves the average and every list, the change is audited, and it can come back',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const { review_id: id } = await rate(ctx, x, 1, 'Rude words');
      const act = (who, action, reason = null) => rpc(ctx, who, 'select public.admin_moderate_review($1, $2, $3) as r', [id, action, reason]);
      for (const role of ['admin_readonly', 'admin_finance']) await assert.rejects(async () => act(await staff(ctx, role), 'hide', 'Abusive words'), /permission_denied/, role);
      const support = await staff(ctx, 'admin_support');
      await assert.rejects(() => act(support, 'hide'), /reason_required/);
      await act(support, 'hide', 'Abusive words');
      await assert.rejects(() => act(support, 'hide', 'Abusive words'), /already_done/);
      assert.equal((await summary(ctx, x.vendor.profileId)).count, 0);
      const seen = await rpc(ctx, x.vendor, 'select public.vendor_my_reviews() as r');
      assert.deepEqual(seen.reviews, []);
      await assert.rejects(() => rpc(ctx, x.buyer, 'select public.buyer_edit_review($1, 5) as r', [id]), /review_hidden/);
      await act(support, 'show', 'Allowed after another look');
      assert.equal((await summary(ctx, x.vendor.profileId)).count, 1);
      const log = (await ctx.admin.query("select action from public.audit_log where record_id = $1 and action like 'review_%' order by created_at", [id])).rows.map((r) => r.action);
      assert.deepEqual(log, ['review_hide', 'review_show']);
    },
  },
  {
    name: 'a rating on a job that had a dispute is flagged for staff, stays public, and leaves the list once somebody looked',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      const { review_id: id } = await rate(ctx, x);
      const support = await staff(ctx, 'admin_support');
      const flagged = async () => (await rpc(ctx, support, "select public.admin_list_reviews('flagged') as r")).map((r) => r.id);
      assert.ok(!(await flagged()).includes(id));
      await dispute(ctx, x);
      assert.ok((await flagged()).includes(id));
      assert.equal((await summary(ctx, x.vendor.profileId)).count, 1);
      await rpc(ctx, support, "select public.admin_moderate_review($1, 'keep') as r", [id]);
      assert.ok(!(await flagged()).includes(id));
    },
  },
  {
    name: 'nobody reads the table for others’ ratings, and the public list never says who wrote one',
    async run(ctx) {
      const x = await paidJob(ctx, { done: true });
      await rate(ctx, x);
      const vendorRows = await ctx.as({ role: 'authenticated', sub: x.vendor.userId }, async (c) => (await c.query('select count(*)::int as n from public.reviews')).rows[0].n);
      assert.equal(vendorRows, 0);
      const mine = await rpc(ctx, x.vendor, 'select public.vendor_my_reviews() as r');
      assert.equal(mine.reviews[0].by, 'Verified buyer');
      assert.doesNotMatch(JSON.stringify(mine), new RegExp(`${x.buyer.userId ?? x.buyer}|P13x Buyer|${x.bookingId}|budget|amount`));
    },
  },
  {
    name: 'the rollbacks of 443, 442 and 441 put the older functions back, and all three apply again',
    async run(ctx) {
      const root = new URL('../../../supabase/', import.meta.url);
      const names = ['441_vendor_ratings', '442_vendor_portfolio', '443_vendor_cards'];
      const read = (dir, n, ext) => readFile(new URL(`${dir}/20261211000${n}.${ext}`, root), 'utf8');
      await ctx.admin.query('begin');
      try {
        for (const n of [...names].reverse()) await ctx.admin.query(await read('rollbacks', n, 'down.sql'));
        assert.equal((await row(ctx, "select to_regprocedure('public.buyer_submit_review(uuid,integer,text,uuid)') is not null and to_regclass('public.vendor_portfolio') is null as ok")).ok, true);
        for (const n of names) await ctx.admin.query(await read('migrations', n, 'sql'));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
