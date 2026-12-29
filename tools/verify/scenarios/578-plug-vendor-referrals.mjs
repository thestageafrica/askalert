/** Scenario 578: a friend who joins as a vendor, and "Book me on AskAlert". */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { finishWork, row, rpc, withSetting } from '../p44-fixtures.mjs';
import { choose, fixedBookingInService, makeWorld, newBuyer, pay } from '../p13x-fixtures.mjs';
import { createVendor } from '../helpers.mjs';
import { attach, brief, check, pastWarranty, plugOff, plugOn, referralOf, referrer, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: vendors as friends, and booking one vendor by link';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };

const admin = (ctx, sql, args) => ctx.admin.query(sql, args);
/** An approved vendor in this category, who can be matched. */
async function vendorIn(ctx, cat, areas = ['lagos:lekki']) {
  const v = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  await admin(ctx, "select set_config('askalert.vendor_internal', 'on', false)");
  await admin(ctx, 'update public.vendor_profiles set category_slugs = array[$2], area_slugs = $3 where id = $1', [v.profileId, cat, areas]);
  await admin(ctx, "select set_config('askalert.vendor_internal', '', false)");
  return v;
}
const ask = (ctx, w, buyer, vendorId, title = 'AC servicing') =>
  rpc(ctx, buyer, "select public.buyer_create_request($1, 'lagos:lekki', $2::jsonb, 4000000, 6000000) as r", [w.cat, JSON.stringify({
    title, involvement: 'relay', structured: { typeSlug: 't1', items: [{ serviceSlug: w.svc, quantity: 1, attributes: {} }], ...(vendorId ? { forVendor: vendorId } : {}) } })]);
const matched = async (ctx, requestId) => (await admin(ctx, 'select vendor_profile_id as v from public.request_matches where request_id = $1 order by rank', [requestId])).rows.map((r) => r.v);
const direct = (ctx, requestId) => row(ctx, 'select * from public.request_direct_vendors where request_id = $1', [requestId]);
const block = (ctx, from, to) => admin(ctx, "insert into public.chat_blocks (blocker_key, blocker_role, blocked_key, source) values ($1, 'buyer', $2, 'app')", [`u:${from}`, `u:${to}`]);
const split = async (ctx, bookingId, pct = 10) => (await row(ctx, "select public.booking_split_settings(jsonb_build_object('commission_pct', $2::numeric), $1) ->> 'commission_pct' as r", [bookingId, pct])).r;

export const tests = [
  {
    name: 'a friend who joins as a vendor counts only once approved, and clears only after a paid job they did themselves',
    async run(ctx) {
      const a = await referrer(ctx);
      const w = await makeWorld(ctx);
      const job = await fixedBookingInService(ctx, w);
      const v = { userId: job.vendor.userId };
      const x = { ...job, w, buyer: w.buyer, ops: w.ops, requestId: w.created.request_id };
      // The referral is placed as a vendor sign-up; the job came after it.
      await verify(ctx, v);
      await admin(ctx, `insert into public.plug_referrals (referrer_user_id, referrer_mode, invitee_user_id, code_id, source, mode_of_signup, status, joined_at, verified_at)
        select $1, 'buyer', $2, id, 'LINK', 'vendor', 'VERIFIED', now() - interval '9 days', now() - interval '9 days' from public.plug_codes where user_id = $1`, [a.userId, v.userId]);
      const status = (s) => admin(ctx, "select set_config('askalert.vendor_internal', 'on', false)").then(() => admin(ctx, 'update public.vendor_profiles set status = $2 where user_id = $1', [v.userId, s]))
        .then(() => admin(ctx, "select set_config('askalert.vendor_internal', '', false)"));
      await status('submitted').catch(() => status('draft'));
      assert.equal(await check(ctx, v), 'VERIFIED', 'not approved, so not active');
      await status('approved');
      assert.equal(await check(ctx, v), 'FIRST_JOB_PAID');
      await finishWork(ctx, x);
      assert.equal(await check(ctx, v), 'FIRST_JOB_PAID', 'the warranty time still runs');
      await pastWarranty(ctx, { x });
      assert.equal(await check(ctx, v), 'CLEARED');
      const given = (await admin(ctx, 'select mode, kind, status from public.plug_rewards where user_id = $1', [a.userId])).rows;
      assert.ok(given.length >= 3 && given.every((r) => r.mode === 'buyer'), 'credit and plan perks on the buyer track, never cash');
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT VESTED'));
      assert.equal((await referralOf(ctx, v)).review_flag, false);
    },
  },
  {
    name: 'a job a vendor friend only bought does not count for them',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const a = await referrer(ctx);
      const v = { userId: w.buyer };
      assert.equal(await attach(ctx, v, a.code), 'applied');
      await admin(ctx, "update public.plug_referrals set mode_of_signup = 'vendor' where invitee_user_id = $1", [v.userId]);
      await fixedBookingInService(ctx, w);
      assert.equal((await row(ctx, 'select state from public.plug_job($1, null)', [v.userId])).state, 'none');
      await admin(ctx, "update public.plug_referrals set mode_of_signup = 'buyer' where invitee_user_id = $1", [v.userId]);
      assert.equal((await row(ctx, 'select state from public.plug_job($1, null)', [v.userId])).state, 'waiting');
    },
  },
  {
    name: 'a request by link goes to that vendor only, outside their areas too, and brings no Plug friend',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const mine = await vendorIn(ctx, w.cat, ['lagos:ikorodu']);
      const others = [await vendorIn(ctx, w.cat), await vendorIn(ctx, w.cat)];
      const buyer = await newBuyer(ctx.admin);
      const info = await rpc(ctx, buyer, 'select public.my_direct_vendor($1) as r', [mine.profileId]);
      assert.deepEqual([info.open, info.categories, typeof info.name], [true, [w.cat], 'string']);
      assert.equal((await rpc(ctx, mine, 'select public.my_book_me() as r')).vendor_id, mine.profileId);
      const made = await ask(ctx, w, buyer, mine.profileId);
      assert.deepEqual(await matched(ctx, made.request_id), [mine.profileId]);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.plug_referrals where invitee_user_id = $1', [buyer])).n, 0);
      // The same words to nobody in particular are a new request, not a repeat.
      const open = await ask(ctx, w, buyer, null);
      assert.notEqual(open.request_id, made.request_id);
      const all = await matched(ctx, open.request_id);
      assert.ok(others.every((o) => all.includes(o.profileId)) && !all.includes(mine.profileId));
      // A wider search does not bring others in. The buyer asking for more does.
      await admin(ctx, "select public.request_widen_search($1, 'test')", [made.request_id]);
      assert.deepEqual(await matched(ctx, made.request_id), [mine.profileId]);
      await rpc(ctx, buyer, 'select public.buyer_request_more_vendors($1) as r', [made.request_id]);
      assert.ok((await matched(ctx, made.request_id)).length > 1);
      assert.ok((await direct(ctx, made.request_id)).opened_at);
    },
  },
  {
    name: 'a blocked pair never matches, and a block looks like any other closed link',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const v = await vendorIn(ctx, w.cat);
      const buyer = await newBuyer(ctx.admin);
      await block(ctx, v.userId, buyer);
      const shut = { open: false };
      assert.deepEqual(await rpc(ctx, buyer, 'select public.my_direct_vendor($1) as r', [v.profileId]), shut);
      assert.deepEqual(await rpc(ctx, buyer, 'select public.my_direct_vendor($1) as r', [randomUUID()]), shut);
      assert.deepEqual(await rpc(ctx, v, 'select public.my_direct_vendor($1) as r', [v.profileId]), shut, 'not your own');
      await assert.rejects(ask(ctx, w, buyer, v.profileId), /vendor_not_open/);
      await assert.rejects(ask(ctx, w, buyer, 'not-an-id'), /vendor_not_open/);
      assert.equal((await row(ctx, 'select count(*)::int as n from public.requests where buyer_user_id = $1', [buyer])).n, 0);
      // Blocked after the request was sent: a new matching run leaves the vendor out.
      const later = await newBuyer(ctx.admin);
      const made = await ask(ctx, w, later, v.profileId);
      await admin(ctx, 'delete from public.request_matches where request_id = $1', [made.request_id]);
      await block(ctx, later, v.userId);
      await admin(ctx, 'select public.request_run_matching($1)', [made.request_id]);
      assert.deepEqual(await matched(ctx, made.request_id), []);
    },
  },
  {
    name: 'the own-customer commission is fixed when the request is sent, never above the ordinary one, and only for a customer AskAlert did not bring',
    async run(ctx) {
      const start = await row(ctx, "select value_minor as v, (select ceil(commission_pct)::int from public.rate_settings order by effective_from desc limit 1) as now from public.price_settings where key = 'plug_own_customer_commission'");
      assert.equal(start.v, start.now, 'nothing changes until it is lowered');
      const w = await makeWorld(ctx);
      const v = await vendorIn(ctx, w.cat);
      const buyer = await newBuyer(ctx.admin);
      let made;
      await withSetting(ctx, 'plug_own_customer_commission', 4, async () => { made = await ask(ctx, w, buyer, v.profileId); });
      assert.equal(Number((await direct(ctx, made.request_id)).commission_pct), 4);
      await rpc(ctx, w.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [v.profileId, `RS_${randomUUID().slice(0, 6)}`]);
      let lead = (await row(ctx, 'select id from public.vendor_leads where request_id = $1', [made.request_id]))?.id;
      lead ??= (await row(ctx, "insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, lead_ref, status, payload, expires_at) values ((select id from public.missions where request_id = $1), $1, $2, $3, 'sent', '{}', now() + interval '1 day') returning id", [made.request_id, v.profileId, `lead:${randomUUID().slice(0, 8)}`])).id;
      const quote = await rpc(ctx, v, "select public.vendor_send_quote($1, 'custom', 4500000, '{}'::jsonb, 'Job', null, 48, 'app') as r", [lead]);
      const job = await choose(ctx, { ...w, buyer }, { quoteId: quote.quote_id });
      assert.equal(Number(await split(ctx, job.bookingId)), 4);
      assert.equal(Number(await split(ctx, job.bookingId, 3)), 3, 'a lower ordinary commission wins');
      const paid = await pay(ctx, buyer, job.bookingId, 'service_payment');
      const p = await row(ctx, 'select commission_minor, commission_pct_snapshot::float as pct from public.payments where id = $1', [paid.payment_id]);
      assert.deepEqual([p.commission_minor, p.pct], [180000, 4]);

      // AskAlert already brought this buyer to the vendor once.
      const known = await newBuyer(ctx.admin);
      const first = await ask(ctx, w, known, null);
      await admin(ctx, "insert into public.vendor_leads (mission_id, request_id, vendor_profile_id, lead_ref, status, payload) select m.id, $1, $2, $3, 'sent', '{}' from public.missions m where m.request_id = $1 on conflict do nothing", [first.request_id, v.profileId, `lead:${randomUUID().slice(0, 8)}`]);
      const second = await withSetting(ctx, 'plug_own_customer_commission', 4, async () => { made = await ask(ctx, w, known, v.profileId, 'Another job'); }).then(() => made);
      assert.equal((await direct(ctx, second.request_id)).commission_pct, null);
    },
  },
  {
    name: 'with Plug off the link is closed, and no answer shows a commission',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const v = await vendorIn(ctx, w.cat);
      const buyer = await newBuyer(ctx.admin);
      assert.ok(!JSON.stringify([await rpc(ctx, buyer, 'select public.my_direct_vendor($1) as r', [v.profileId]), await ask(ctx, w, buyer, v.profileId)]).includes('commission'));
      await plugOff(ctx);
      assert.deepEqual(await rpc(ctx, buyer, 'select public.my_direct_vendor($1) as r', [v.profileId]), { open: false });
      assert.equal((await rpc(ctx, v, 'select public.my_book_me() as r')).vendor_id, null);
      await assert.rejects(ask(ctx, w, await newBuyer(ctx.admin), v.profileId), /vendor_not_open/);
      await assert.rejects(ctx.as({ role: 'anon' }, (x) => x.query('select public.my_direct_vendor($1)', [v.profileId])), /permission denied/);
    },
  },
];
