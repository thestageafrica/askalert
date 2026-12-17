/**
 * Scenario 130: a property viewing ends with the viewing (no job price), the share waits for review and
 * can have its own split, "did not happen" goes to admin, agents need the business level, chat payment
 * requests are flagged, and requests and leads have support IDs.
 */
import assert from 'node:assert/strict';
import { createAdmin, createVendor, setLocked } from '../helpers.mjs';
import { call, choose, newBuyer, pay, plan, seedLead } from '../p13x-fixtures.mjs';

export const title = 'Property viewing: visit-only flow, its own split, agent level, chat payment flags, support IDs';

const FEE = 1_000_000; // ₦10,000
const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const hours = (h) => new Date(Date.now() + h * 3600000).toISOString();

async function viewingWorld(ctx) {
  const buyer = await newBuyer(ctx.admin);
  const ops = await createAdmin(ctx.admin, 'admin_operations');
  const sup = await createAdmin(ctx.admin, 'admin_super');
  const request = (await call(ctx.as, buyer, 'select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as r', [
    'real-estate', 'lagos:lekki',
    JSON.stringify({ title: 'Flat viewing', involvement: 'assist', structured: { typeSlug: 'apartment', items: [{ serviceSlug: 'property-viewing', quantity: 1, attributes: {} }] } }),
    500000, 2000000,
  ])).rows[0].r;
  return { buyer, ops, sup, created: request };
}

async function agentOffer(ctx, w, { business = true, amount = FEE } = {}) {
  const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  await setLocked(ctx.admin,
    `update public.vendor_profiles set verification_tiers = $2::public.vendor_verification_tier[] where id = $1`,
    [vendor.profileId, business ? '{phone,id,business}' : '{phone,id}']);
  await call(ctx.as, w.ops, 'select public.admin_set_vendor_subaccount($1, $2)', [vendor.profileId, `RS_130_${vendor.profileId.slice(0, 6)}`]);
  const leadId = await seedLead(ctx.admin, w.created, vendor.profileId);
  const send = () => call(ctx.as, vendor,
    `select public.vendor_send_quote($1, 'inspection_offer', $2, '{"slotLabel":"Sat 9am"}'::jsonb, '', null, 48, 'app') as r`, [leadId, amount]);
  return { vendor, leadId, send };
}

/** A paid viewing whose time has come; with code = true the agent checked in with the buyer's code. */
async function paidViewing(ctx, { code = true } = {}) {
  const w = await viewingWorld(ctx);
  const agent = await agentOffer(ctx, w);
  const quoteId = (await agent.send()).rows[0].r.quote_id;
  const { bookingId } = await choose(ctx, w, { quoteId });
  const feePayment = await pay(ctx, w.buyer, bookingId, 'inspection_fee');
  await call(ctx.as, agent.vendor, 'select public.booking_set_visit_time($1, $2::timestamptz, $3)', [bookingId, hours(72), '']);
  await ctx.admin.query('update public.bookings set visit_scheduled_at = $2 where id = $1', [bookingId, hours(-0.1)]);
  if (code) {
    const secret = (await plan(ctx.as, w.buyer, bookingId)).arrival_code;
    await call(ctx.as, agent.vendor, 'select public.booking_vendor_arrive($1, $2)', [bookingId, secret]);
  }
  return { w, ...agent, buyer: w.buyer, bookingId, feePayment };
}
const version = async (ctx, id) => (await one(ctx, 'select state_version from public.bookings where id = $1', [id])).state_version;
const result = async (ctx, x, what) =>
  call(ctx.as, x.buyer, 'select public.booking_buyer_viewing_result($1, $2, $3)', [x.bookingId, await version(ctx, x.bookingId), what]);
const payout = (ctx, id) => one(ctx, "select * from public.payouts where booking_id = $1 and stage = 'inspection_fee'", [id]);
const count = async (ctx, sql, params) => (await one(ctx, sql, params)).n;

export const tests = [
  {
    name: 'an agent without the business level cannot offer; the fee has its own range; fixed prices are refused',
    async run(ctx) {
      const w = await viewingWorld(ctx);
      await assert.rejects((await agentOffer(ctx, w, { business: false })).send(), /vendor_tier_required/);
      await assert.rejects((await agentOffer(ctx, w, { amount: 2_500_000 })).send(), /inspection_fee_out_of_range/);
      const agent = await agentOffer(ctx, w);
      await assert.rejects(
        call(ctx.as, agent.vendor, `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, '', null, 48, 'app')`, [agent.leadId, 5_000_000]),
        /inspection_required|inspection_offer_required/,
      );
      const fridge = await one(ctx, "select inspection_fee_min_minor as lo, inspection_fee_max_minor as hi from public.catalog_service_rules where service_slug = 'refrigerator-freezer-repair'");
      assert.deepEqual([fridge.lo, fridge.hi], [500000, 1000000]);
    },
  },
  {
    name: 'the viewing completes without a job price: the agent needs the code, the buyer taps once, the share waits for review',
    async run(ctx) {
      const x = await paidViewing(ctx);
      const p = await plan(ctx.as, x.buyer, x.bookingId);
      assert.equal(p.viewing, true);
      assert.deepEqual(p.stages.map((s) => s.key), ['request_sent', 'quotes', 'vendor_chosen', 'inspection_fee', 'visit', 'done']);
      assert.equal(p.next_action.key, 'confirm_viewing');
      assert.equal(p.next_action.secondary[0].key, 'viewing_not_happened');
      assert.match(p.support_id, /^ASK-/);
      const agentPlan = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(agentPlan.next_action.key, 'mark_viewing_done');
      assert.match(agentPlan.support_id, /^LD-/);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_visit_done($1, $2)', [x.bookingId, await version(ctx, x.bookingId)]);
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'visit', 'no job price step');
      // The buyer's tap on WhatsApp does the same as the button in the app.
      const tapped = (await ctx.admin.query('select public.booking_wa_apply($1, $2, $3, $4, $5) as r',
        [x.buyer,x.bookingId, 'confirm_viewing', await version(ctx, x.bookingId), `t130-${x.bookingId}`])).rows[0].r;
      assert.equal(tapped.status, 'ok');
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'done');
      assert.equal(await count(ctx, 'select count(*)::int as n from public.job_price_cases where booking_id = $1', [x.bookingId]), 0);
      await ctx.admin.query('select public.process_booking_timers()');
      assert.equal(await count(ctx, 'select count(*)::int as n from public.job_price_cases where booking_id = $1', [x.bookingId]), 0);
      const po = await payout(ctx, x.bookingId);
      assert.equal(po.review_status, 'pending');
      assert.equal(po.eligible_at, null, 'not paid automatically');
      const list = (await call(ctx.as, x.w.ops, 'select public.admin_list_inspection_reviews() as r', [])).rows[0].r;
      assert.equal(list.payouts.find((r) => r.id === po.id).viewing, true);
      await call(ctx.as, x.w.ops, "select public.admin_decide_inspection_review($1, 'approve', '')", [po.id]);
      assert.ok((await payout(ctx, x.bookingId)).eligible_at);
    },
  },
  {
    name: 'review stays on for viewings even with conditional release off; a viewing nobody answers completes and still waits',
    async run(ctx) {
      await ctx.admin.query("update public.booking_policy_settings set conditional_payout_release = false where id = 'default'");
      try {
        const x = await paidViewing(ctx);
        await ctx.admin.query("update public.bookings set arrived_at = timezone('utc', now()) - interval '40 days' where id = $1", [x.bookingId]);
        await ctx.admin.query('select public.process_booking_timers()');
        assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'done');
        assert.equal((await payout(ctx, x.bookingId)).eligible_at, null);
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set conditional_payout_release = true where id = 'default'");
      }
    },
  },
  {
    name: '"the viewing did not happen" opens a case with the check-in record and pauses the payout',
    async run(ctx) {
      const x = await paidViewing(ctx);
      await result(ctx, x, 'not_happened');
      const c = await one(ctx, "select * from public.visit_cases where booking_id = $1 and status = 'open'", [x.bookingId]);
      assert.equal(c.reason, 'viewing_disputed');
      assert.equal(c.recommendation.clear, false);
      assert.equal(c.evidence.arrival_proof, 'code');
      assert.equal((await payout(ctx, x.bookingId)).frozen, true);
      await assert.rejects(result(ctx, x, 'viewed'), /already_reported/);
      assert.equal((await one(ctx, 'select current_stage from public.bookings where id = $1', [x.bookingId])).current_stage, 'visit');
      const listed = (await call(ctx.as, x.w.ops, 'select public.admin_list_visit_cases() as r', [])).rows[0].r;
      assert.match(JSON.stringify(listed), /The buyer says the viewing did not happen/);
      await assert.rejects(call(ctx.as, x.w.ops, 'select public.admin_accept_visit_recommendation($1, $2)', [c.id, 'Accepting without looking']), /no_clear_recommendation/);
      await call(ctx.as, x.w.ops, "select public.admin_resolve_visit_case($1, 'pay_vendor', null, $2)", [c.id, 'Agent showed the property, confirmed by phone']);
      const po = await payout(ctx, x.bookingId);
      assert.equal(po.frozen, false);
      assert.ok(po.eligible_at, 'the admin decision releases the share');
    },
  },
  {
    name: 'the share for viewings can be set apart from the general share, by a super admin only',
    async run(ctx) {
      const w = await viewingWorld(ctx);
      const set = (who, pct, min) => call(ctx.as, who, "select public.admin_set_viewing_rules('real-estate', 'property-viewing', true, $1, $2, 'business')", [pct, min]);
      await assert.rejects(set(w.ops, 35, 0), /permission_denied/);
      await set(w.sup, 35, 0);
      try {
        const x = await paidViewing(ctx);
        const row = await one(ctx, 'select commission_minor, vendor_amount_minor from public.payments where id = $1', [x.feePayment.payment_id]);
        assert.equal(row.commission_minor, 350_000);
        const general = (await one(ctx, "select public.split_payment($1, 'inspection_fee', row_to_json(s)::jsonb) as r from public.get_active_rate_settings() s", [FEE])).r;
        assert.equal(general.commission_minor, 200_000, 'other services keep the general share');
      } finally {
        await set(w.sup, null, null);
      }
    },
  },
  {
    name: 'a chat message asking for money is flagged to admins; ordinary chat is not',
    async run(ctx) {
      const flagged = async (text) => (await one(ctx, 'select public.looks_like_payment_request($1) as f', [text])).f;
      for (const text of ['Send deposit to hold it', 'pay the rent to my account', 'Account number: [number hidden]', 'GTBank [number hidden]']) {
        assert.equal(await flagged(text), true, text);
      }
      for (const text of ['I will be there at 9', 'You pay on AskAlert', 'Is the rent negotiable?']) {
        assert.equal(await flagged(text), false, text);
      }
      const x = await paidViewing(ctx, { code: false });
      const conv = (await call(ctx.as, x.buyer, 'select public.booking_open_chat($1) as r', [x.bookingId])).rows[0].r.conversation_id;
      // Asking for a deposit into a personal account is now refused outright by the moderator rules (migration 73/75): stronger than flagging.
      const refused = (await call(ctx.as, x.vendor, 'select public.conversation_send($1, $2) as r', [conv, 'Send deposit to my account 0123456789'])).rows[0].r;
      assert.equal(refused.ok, false);
      assert.equal(refused.error, 'moderator_blocked');
      assert.equal(await count(ctx, 'select count(*)::int as n from public.messages where conversation_id = $1 and body ilike $2', [conv, '%0123456789%']), 0, 'nothing was stored');
      // A message that is allowed but still mentions account details reaches the admin flag.
      await call(ctx.as, x.vendor, 'select public.conversation_send($1, $2)', [conv, 'Please confirm the account details on the invoice']);
      const list = (await call(ctx.as, x.w.ops, 'select public.admin_list_payment_flags() as r', [])).rows[0].r;
      assert.ok(list.length >= 1);
    },
  },
  {
    name: 'every request and lead has a short unique ID, and the lead page returns it',
    async run(ctx) {
      const w = await viewingWorld(ctx);
      const agent = await agentOffer(ctx, w);
      const lead = (await call(ctx.as, agent.vendor, 'select public.vendor_get_lead($1) as r', [agent.leadId])).rows[0].r;
      assert.match(lead.public_ref, /^LD-[0-9A-F]{8}$/);
      assert.match((await one(ctx, 'select request_ref from public.requests where id = $1', [w.created.request_id])).request_ref, /^ASK-[0-9A-F]{8}$/);
      const found = (await call(ctx.as, w.ops, 'select id from public.admin_list_requests(p_search => $1)', [lead.public_ref])).rows;
      assert.equal(found[0]?.id, w.created.request_id, 'support can find the request from the lead ID');
      assert.equal(await count(ctx, "select count(*)::int as n from public.vendor_leads where public_ref is null", []), 0);
    },
  },
];
