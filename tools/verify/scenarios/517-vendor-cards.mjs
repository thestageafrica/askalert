/** Scenario 517: the vendor card and the request page (migration 443): what a buyer sees, and what nobody else can. */
import assert from 'node:assert/strict';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { addQuote, makeWorld, newBuyer, seedLead } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';

export const title = 'Vendor cards: honest badges and numbers, progress counts, shortlist and saved vendors, and nothing about budgets or other vendors';

const vendors = (ctx, who, requestId) => rpc(ctx, who, 'select public.buyer_request_vendors($1) as r', [requestId]);
const world = async (ctx, quotes = 2) => {
  const w = await makeWorld(ctx);
  const q = [];
  for (let i = 0; i < quotes; i += 1) q.push(await addQuote(ctx, w, { type: 'fixed', amount: 3000000 + i * 100000 }));
  return { w, q, id: w.created.request_id };
};

export const tests = [
  {
    name: 'the buyer sees how many were asked and answered, and one card for each vendor who quoted',
    async run(ctx) {
      const { w, q, id } = await world(ctx);
      const before = await vendors(ctx, w.buyer, id);
      const quiet = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const no = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await seedLead(ctx.admin, w.created, quiet.profileId);
      await ctx.admin.query("update public.vendor_leads set status = 'declined' where id = $1", [await seedLead(ctx.admin, w.created, no.profileId)]);
      const seen = await vendors(ctx, w.buyer, id);
      assert.deepEqual([seen.asked - before.asked, seen.answered - before.answered, seen.declined], [2, 1, 1]);
      assert.deepEqual(seen.cards.map((c) => c.vendor_id).sort(), q.map((x) => x.vendor.profileId).sort());
      const card = seen.cards[0];
      assert.deepEqual([card.checked.identity, card.rating.is_new, card.jobs_done, card.reply_minutes, card.work_photos, card.saved, card.shortlisted], [false, true, 0, null, 0, false, false]);
    },
  },
  {
    name: 'a card holds no price, budget, contact detail, other vendor or private vendor data',
    async run(ctx) {
      const { w, q, id } = await world(ctx);
      await ctx.admin.query("update public.vendor_profiles set business_description = 'Fast work. Call 08031234567 or @fix_it' where id = $1", [q[0].vendor.profileId]);
      const seen = await vendors(ctx, w.buyer, id);
      const text = JSON.stringify(seen);
      assert.doesNotMatch(text, /0803|fix_it|budget|amount|6000000|4000000|nin|bvn|home_address|Admiralty|legal/i);
      for (const c of seen.cards) assert.equal(q.filter((x) => JSON.stringify(c).includes(x.vendor.profileId)).length, 1);
      const src = (await row(ctx, "select string_agg(pg_get_functiondef(p.oid), ' ') as s from pg_proc p where p.proname in ('vendor_card', 'buyer_request_vendors', 'vendor_public_page')")).s;
      assert.doesNotMatch(src, /budget|ceiling|target_minor/i);
    },
  },
  {
    name: 'only the buyer who owns the request can ask; vendors, staff roles and strangers cannot',
    async run(ctx) {
      const { q, id } = await world(ctx, 1);
      for (const who of [q[0].vendor, await newBuyer(ctx.admin), await staff(ctx, 'admin_readonly')]) await assert.rejects(() => vendors(ctx, who, id), /not_authorised/);
      await assert.rejects(() => rpc(ctx, q[0].vendor, 'select public.vendor_card($1) as r', [q[0].vendor.profileId]), /permission denied/);
    },
  },
  {
    name: 'a vendor who takes a quote back leaves the cards and is counted as withdrawn',
    async run(ctx) {
      const { w, q, id } = await world(ctx);
      await ctx.admin.query("update public.quotes set status = 'withdrawn' where id = $1", [q[0].quoteId]);
      const seen = await vendors(ctx, w.buyer, id);
      assert.deepEqual([seen.withdrew, seen.cards.length], [1, 1]);
    },
  },
  {
    name: 'shortlist and saved vendors are the buyer’s own, and a blocked pair cannot find each other',
    async run(ctx) {
      const { w, q, id } = await world(ctx);
      const vendor = q[0].vendor;
      await rpc(ctx, w.buyer, 'select public.buyer_shortlist_vendor($1, $2, true) as r', [id, vendor.profileId]);
      await rpc(ctx, w.buyer, 'select public.buyer_save_vendor($1, true) as r', [vendor.profileId]);
      const card = (await vendors(ctx, w.buyer, id)).cards.find((c) => c.vendor_id === vendor.profileId);
      assert.deepEqual([card.shortlisted, card.saved], [true, true]);
      assert.equal(await ctx.as({ role: 'authenticated', sub: vendor.userId }, async (c) => (await c.query('select count(*)::int as n from public.buyer_shortlist')).rows[0].n), 0);
      assert.equal((await rpc(ctx, w.buyer, 'select public.buyer_saved_vendors() as r')).length, 1);
      const stranger = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await assert.rejects(() => rpc(ctx, w.buyer, 'select public.buyer_shortlist_vendor($1, $2, true) as r', [id, stranger.profileId]), /vendor_not_found/);
      const buyerId = w.buyer.userId ?? w.buyer;
      await ctx.admin.query("insert into public.chat_blocks (blocker_key, blocker_role, blocked_key, source) values ($1, 'buyer', $2, 'app')", [`u:${buyerId}`, `v:${vendor.profileId}`]);
      assert.deepEqual(await rpc(ctx, w.buyer, 'select public.buyer_saved_vendors() as r'), []);
      await assert.rejects(() => rpc(ctx, w.buyer, 'select public.vendor_public_page($1) as r', [vendor.profileId]), /vendor_not_found/);
      await rpc(ctx, w.buyer, 'select public.buyer_save_vendor($1, false) as r', [vendor.profileId]);
      await assert.rejects(() => rpc(ctx, w.buyer, 'select public.buyer_save_vendor($1, true) as r', [vendor.profileId]), /vendor_not_found/);
    },
  },
  {
    name: 'the vendor page is for approved vendors; a vendor sees their own card as buyers do',
    async run(ctx) {
      const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const buyer = await newBuyer(ctx.admin);
      const [theirs, own] = [await rpc(ctx, buyer, 'select public.vendor_public_page($1) as r', [v.profileId]), await rpc(ctx, v, 'select public.vendor_my_card() as r')];
      // Everything is the same but the button: nobody asks themselves.
      assert.deepEqual([theirs.can_ask, own.can_ask], [true, false]);
      assert.deepEqual({ ...own, can_ask: true }, theirs);
      const draft = await createVendor(ctx.admin, ctx.as);
      await assert.rejects(() => rpc(ctx, buyer, 'select public.vendor_public_page($1) as r', [draft.profileId]), /vendor_not_found/);
    },
  },
  {
    name: 'open today follows the Lagos day, the closing time and days off',
    async run(ctx) {
      const open = async (hours, off = []) => (await row(ctx, 'select public.vendor_open_today($1::jsonb, $2::date[]) as r', [JSON.stringify(hours), off])).r;
      const { day, today } = await row(ctx, "select lower(to_char(timezone('Africa/Lagos', now()), 'dy')) as day, timezone('Africa/Lagos', now())::date::text as today");
      assert.equal(await open([{ day, open: true, start: '00:00', end: '24:00' }]), true);
      assert.equal(await open([{ day, open: true, start: '00:00', end: '00:00' }]), false);
      assert.equal(await open([{ day, open: false, start: '00:00', end: '24:00' }]), false);
      assert.equal(await open([{ day, open: true, start: '00:00', end: '24:00' }], [today]), false);
      assert.equal(await open([{ day: 1, open: true }]), false);
    },
  },
];
