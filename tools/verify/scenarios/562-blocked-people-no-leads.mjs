import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assignHighRequestPlan, createVendor } from '../helpers.mjs';
import { JOB, addQuote, booking, call, choose, clearTestCatalog, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';
import { one, refused } from '../p41-fixtures.mjs';
import { phone } from '../p40-fixtures.mjs';
export const title = 'After a block, no match, lead, quote or notice passes between the two, either way; bookings go on (migration 480)';

const OTHER = { buyer: 'vendor', vendor: 'buyer' };

/** A buyer and an approved vendor who have met on one request, both with WhatsApp, with leads live. */
async function met(ctx) {
  const w = await makeWorld(ctx);
  await assignHighRequestPlan(ctx.admin, w.buyer);
  const quote = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
  const p = { w, quote, vendor: quote.vendor, first: w.created.request_id };
  await ctx.admin.query("update public.vendor_profiles set category_slugs = array[$2], area_slugs = array['lagos:lekki'] where id = $1", [p.vendor.profileId, w.cat]);
  await ctx.admin.query(`insert into public.app_settings (key, value) values ('requests.leads_live', '{"enabled": true}')
    on conflict (key) do update set value = excluded.value`);
  await phone(ctx, w.buyer);
  const vendorPhone = await phone(ctx, p.vendor.userId);
  await ctx.admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now())', [p.vendor.profileId, vendorPhone]);
  p.who = { buyer: w.buyer, vendor: p.vendor.userId };
  p.chat = (await one(call(ctx.as, w.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [p.first, p.vendor.profileId]))).conversation_id;
  p.block = (side, on = true) => call(ctx.as, p.who[side], 'select public.chat_block_set($1, $2)', [p.chat, on]);
  return p;
}

const ask = async (ctx, p) => {
  await ctx.admin.query("update public.requests set created_at = created_at - interval '2 days' where buyer_user_id = $1", [p.w.buyer]);
  return one(call(ctx.as, p.w.buyer, 'select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as r', [p.w.cat, 'lagos:lekki',
    JSON.stringify({ title: 'A second job', involvement: 'relay', structured: { typeSlug: 't1', items: [{ serviceSlug: p.w.svc, quantity: 1, attributes: {} }] } }), 4000000, 6000000]));
};
const n = async (ctx, sql, params) => Number((await ctx.admin.query(sql, params)).rows[0].n);

/** Everything a request could put in front of this vendor. */
const reachedVendor = async (ctx, p, requestId) => ({
  matches: await n(ctx, 'select count(*) as n from public.request_matches where request_id = $1 and vendor_profile_id = $2', [requestId, p.vendor.profileId]),
  candidates: await n(ctx, 'select count(*) as n from public.mission_candidates c join public.missions m on m.id = c.mission_id where m.request_id = $1 and c.vendor_profile_id = $2', [requestId, p.vendor.profileId]),
  leads: await n(ctx, 'select count(*) as n from public.vendor_leads where request_id = $1 and vendor_profile_id = $2', [requestId, p.vendor.profileId]),
  notices: await n(ctx, "select count(*) as n from public.notifications where user_id = $1 and data->>'request_id' = $2", [p.vendor.userId, requestId]),
  whatsapp: await n(ctx, "select count(*) as n from public.whatsapp_outbox o join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text where l.request_id = $1", [requestId]),
  push: await n(ctx, 'select count(*) as n from pgmq.q where message::text like $1 and message::text like $2', [`%${p.vendor.userId}%`, `%${requestId}%`]),
});
const NONE = { matches: 0, candidates: 0, leads: 0, notices: 0, whatsapp: 0, push: 0 };

async function rematch(ctx, requestId) {
  await ctx.admin.query('select public.request_run_matching($1)', [requestId]);
  await ctx.admin.query('select public.request_outreach_wave($1, 1)', [requestId]);
}

export const tests = [
  {
    name: 'without a block the same vendor does get the new request: match, lead, notice and WhatsApp',
    async run(ctx) {
      const p = await met(ctx);
      const r = await ask(ctx, p);
      await rematch(ctx, r.request_id);
      const got = await reachedVendor(ctx, p, r.request_id);
      assert.deepEqual([got.matches, got.candidates, got.leads, got.notices > 0, got.whatsapp], [1, 1, 1, true, 1]);
    },
  },
  ...['buyer', 'vendor'].map((side) => ({
    name: `the ${side} blocks: a new request never reaches the vendor, another vendor still gets it, and lifting the block opens it again`,
    async run(ctx) {
      const p = await met(ctx);
      const other = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      await ctx.admin.query("update public.vendor_profiles set category_slugs = array[$2], area_slugs = array['lagos:lekki'] where id = $1", [other.profileId, p.w.cat]);
      await p.block(side);
      const before = await n(ctx, 'select count(*) as n from public.notifications where user_id = $1', [p.who[OTHER[side]]]);
      const r = await ask(ctx, p);
      await rematch(ctx, r.request_id);
      assert.deepEqual(await reachedVendor(ctx, p, r.request_id), NONE);
      assert.equal((await reachedVendor(ctx, { ...p, vendor: other }, r.request_id)).leads, 1);
      assert.equal(await n(ctx, 'select count(*) as n from public.notifications where user_id = $1', [p.who[OTHER[side]]]) - before,
        side === 'vendor' ? await n(ctx, "select count(*) as n from public.notifications where user_id = $1 and data->>'request_id' = $2", [p.w.buyer, r.request_id]) : 0,
        'the blocked side is told nothing about the block');
      assert.equal(await n(ctx, "select count(*) as n from public.notifications where title || body ~* 'block'", []), 0);

      await p.block(side, false);
      await rematch(ctx, r.request_id);
      assert.equal((await reachedVendor(ctx, p, r.request_id)).leads, 1);
    },
  })),
  {
    name: 'a block made between the match and the sending stops the lead; one still waiting for WhatsApp is not sent',
    async run(ctx) {
      const p = await met(ctx);
      const a = await ask(ctx, p);
      // Put the first request back to the moment between matching and sending.
      await ctx.admin.query('delete from public.notifications where user_id = $1', [p.vendor.userId]);
      await ctx.admin.query('delete from pgmq.q');
      await ctx.admin.query('delete from public.vendor_leads where request_id = $1', [a.request_id]);
      await ctx.admin.query("update public.request_matches set status = 'selected', wave = 1 where request_id = $1", [a.request_id]);
      await ctx.admin.query("update public.mission_candidates c set status = 'selected' from public.missions m where m.id = c.mission_id and m.request_id = $1", [a.request_id]);
      const b = await ask(ctx, p);
      await rematch(ctx, b.request_id);
      await p.block('buyer');
      await ctx.admin.query('select public.request_outreach_wave($1, 1)', [a.request_id]);
      assert.deepEqual(await reachedVendor(ctx, p, a.request_id), NONE);
      const row = (await ctx.admin.query("select o.status, o.error_code as why from public.whatsapp_outbox o join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text where l.request_id = $1", [b.request_id])).rows;
      assert.deepEqual(row, [{ status: 'skipped', why: 'chat_blocked' }]);
    },
  },
  ...['buyer', 'vendor'].map((side) => ({
    name: `the ${side} blocks: the open lead and quote close with ordinary answers, and no closing notice crosses`,
    async run(ctx) {
      const p = await met(ctx);
      const asVendor = (sql, params = []) => call(ctx.as, p.vendor.userId, sql, params);
      const asBuyer = (sql, params = []) => call(ctx.as, p.w.buyer, sql, params);
      const leads = async () => (await one(asVendor('select public.vendor_list_leads() as r'))).length;
      const second = await ask(ctx, p);
      await rematch(ctx, second.request_id);
      const lead = (await ctx.admin.query('select id from public.vendor_leads where request_id = $1', [second.request_id])).rows[0].id;
      const shown = await leads();
      assert.ok(shown >= 2);
      await p.block(side);
      assert.equal(await leads(), 0);
      assert.equal((await one(asVendor('select public.vendor_dashboard_stats() as r'))).open_leads, 0);
      await refused(asVendor('select public.vendor_get_lead($1)', [lead]), 'lead_not_found');
      await refused(asVendor("select public.vendor_send_quote($1, 'custom', 4000000, '{}'::jsonb, 'Hi', null, 48, 'app')", [lead]), 'lead_not_open');
      await refused(asVendor("select public.vendor_revise_quote($1, 4100000, '{}'::jsonb, 'Hi', 'app')", [p.quote.quoteId]), 'quote_not_editable');
      await refused(asBuyer('select public.buyer_accept_quote($1)', [p.quote.quoteId]), 'quote_not_acceptable');
      const counter = await one(asBuyer("select public.negotiation_propose_counter($1, $2, 3900000, 'A fair price?', false) as r", [p.first, p.vendor.profileId]));
      assert.deepEqual([counter.ok, counter.code], [false, 'closed']);
      const add = call(ctx.as, p.w.ops, "select public.admin_add_request_vendor($1, $2, 'asked by the buyer')", [second.request_id, p.vendor.profileId]);
      await refused(add, 'people_blocked');

      const quiet = async () => n(ctx, 'select count(*) as n from public.notifications where user_id = $1', [p.vendor.userId]);
      const was = await quiet();
      await asBuyer("select public.buyer_cancel_request($1, 'changed my mind')", [p.first]);
      assert.equal(await quiet(), was);
      await p.block(side, false);
      assert.equal(await leads() > 0, true, 'the open lead is back');
    },
  })),
  {
    name: 'choosing another quote tells the other vendors, but not one across a block',
    async run(ctx) {
      const p = await met(ctx);
      const third = await addQuote(ctx, p.w, { type: 'fixed', amount: JOB });
      const chosen = await addQuote(ctx, p.w, { type: 'fixed', amount: JOB });
      await p.block('vendor');
      await choose(ctx, p.w, chosen);
      const closed = (user) => n(ctx, "select count(*) as n from public.notifications where user_id = $1 and event_type = 'quote_closed'", [user]);
      assert.deepEqual([await closed(third.vendor.userId), await closed(p.vendor.userId)], [1, 0]);
    },
  },
  {
    name: 'a paid booking goes on after a block: the lead still opens, the booking and its payment are the same',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w);
      const b = await booking(ctx.admin, x.bookingId);
      const pays = async () => (await ctx.admin.query('select id, status, amount_minor from public.payments where booking_id = $1 order by id', [x.bookingId])).rows;
      const paid = await pays();
      const chat = (await one(call(ctx.as, w.buyer, 'select public.conversation_ensure_buyer_vendor($1, $2) as r', [w.created.request_id, b.vendor_profile_id]))).conversation_id;
      for (const who of [w.buyer, b.vendor_user_id]) await call(ctx.as, who, 'select public.chat_block_set($1, true)', [chat]);
      assert.deepEqual(await booking(ctx.admin, x.bookingId), b);
      assert.ok(paid.length > 0);
      assert.deepEqual(await pays(), paid);
      assert.equal((await one(call(ctx.as, b.vendor_user_id, 'select public.vendor_list_leads() as r'))).length, 1);
    },
  },
  {
    name: 'the rollback takes the rule away and leaves the blocks; applying it again works; nobody outside can ask who is blocked',
    async run(ctx) {
      const { admin } = ctx;
      const read = (kind, end) => readFileSync(join(import.meta.dirname, '..', '..', '..', `supabase/${kind}/20261211000480_blocked_people_no_leads${end}`), 'utf8');
      const uses = async () => n(ctx, "select count(*) as n from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'request_people_(blocked|closed)' and proname not in ('request_set_direct_vendor', 'supply_hard_stops')", []);
      assert.equal(await uses(), 14);
      for (const role of ['anon', 'authenticated']) {
        assert.equal((await admin.query("select has_function_privilege($1, 'public.request_people_blocked(uuid, uuid)', 'execute') as y", [role])).rows[0].y, false);
      }
      const blocks = await n(ctx, 'select count(*) as n from public.chat_blocks', []);
      await admin.query(read('rollbacks', '.down.sql'));
      assert.equal(await uses(), 0);
      assert.equal(await n(ctx, 'select count(*) as n from public.chat_blocks', []), blocks);
      await admin.query(read('migrations', '.sql'));
      assert.equal(await uses(), 14);
    },
  },
];

export async function cleanup({ admin }) {
  await clearTestCatalog(admin);
}
