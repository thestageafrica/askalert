/**
 * Scenario 102: Prompt 131. Quote types, inspection policy, skip agreement, job
 * price (with one counter round) and change requests.
 *
 * Real database, real functions. Payments are made with create_booking_payment
 * and confirmed with service_confirm_payment_verified, the function the webhook
 * and the return-page verify both end in.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';
import {
  BALANCE, FEE, FIXED_PLAN, INSPECTION_PLAN, JOB,
  acceptJobPrice, addQuote, booking, call, choose, eventKeys, fixedBookingInService,
  inspectionBookingWithFeePaid, makeWorld, newBuyer, notificationsFor, pay, plan, sendJobPrice,
  setPolicy, visitDone,
} from '../p13x-fixtures.mjs';

export const title = 'Prompt 131: quote types, inspection policy, skip agreement, job price and change requests';

const BANNED_COPY = /escrow|\bhold\b|\bheld\b|protected funds|release funds|safekeeping|paystack/i;
const secondaryKeys = (p) => (p.next_action?.secondary ?? []).map((a) => a.key);

export const tests = [
  // ------------------------------------------------------------------ policy
  {
    name: 'each inspection policy with each quote type: required refuses fixed, none refuses inspection, optional allows both',
    async run(ctx) {
      const required = await makeWorld(ctx, { policy: 'required' });
      await assert.rejects(() => addQuote(ctx, required, { type: 'fixed', amount: JOB }), /inspection_required/);
      const q1 = await addQuote(ctx, required, { type: 'inspection', amount: FEE });
      assert.ok(q1.quoteId, 'an inspection quote is allowed when inspection is required');

      const none = await makeWorld(ctx, { policy: 'none' });
      await assert.rejects(() => addQuote(ctx, none, { type: 'inspection', amount: FEE }), /inspection_not_allowed/);
      assert.ok((await addQuote(ctx, none, { type: 'fixed', amount: JOB })).quoteId);

      const optional = await makeWorld(ctx, { policy: 'optional' });
      assert.ok((await addQuote(ctx, optional, { type: 'fixed', amount: JOB })).quoteId);
      assert.ok((await addQuote(ctx, optional, { type: 'inspection', amount: FEE })).quoteId);
    },
  },
  {
    name: 'inspection fee limits: below the minimum and above the maximum are refused, in range is accepted',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional', min: 200000, max: 1000000 });
      await assert.rejects(() => addQuote(ctx, w, { type: 'inspection', amount: 100000 }), /inspection_fee_out_of_range/);
      await assert.rejects(() => addQuote(ctx, w, { type: 'inspection', amount: 2000000 }), /inspection_fee_out_of_range/);
      assert.ok((await addQuote(ctx, w, { type: 'inspection', amount: FEE })).quoteId);
    },
  },
  {
    name: 'only an admin can set the policy; a buyer is refused; bad limits are refused',
    async run(ctx) {
      const w = await makeWorld(ctx);
      await assert.rejects(
        () => call(ctx.as, w.buyer, 'select public.admin_set_inspection_policy($1,$2,$3)', [w.cat, w.svc, 'required']),
        /permission_denied/,
      );
      await assert.rejects(() => setPolicy(ctx, w, 'required', { min: 900000, max: 100000 }), /inspection_fee_limits_invalid/);
      await assert.rejects(() => setPolicy(ctx, w, 'sometimes'), /invalid_inspection_policy/);
    },
  },

  // ------------------------------------------------------------ quote contract
  {
    name: 'quote cards: an inspection fee is never the price; fixed shows the price; button text follows the type',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const insp = await addQuote(ctx, w, { type: 'inspection', amount: FEE, breakdown: { earliestAvailability: 'Tomorrow 10am', conditions: 'Access needed' } });
      const fixed = await addQuote(ctx, w, { type: 'fixed', amount: JOB, breakdown: { includesMaterials: true, includesTransport: false } });

      const a = (await call(ctx.as, w.buyer, 'select public.get_quote_card($1) as c', [insp.quoteId])).rows[0].c;
      assert.equal(a.quote_type, 'inspection_first');
      assert.equal(a.type_tag, 'Inspection first');
      assert.equal(a.price_minor, null, 'the fee is not returned as the price');
      assert.equal(a.price_text, null);
      assert.equal(a.inspection_fee_minor, FEE);
      assert.equal(a.inspection_text, 'Inspection ₦5,000, credited to the job');
      assert.equal(a.job_price_text, 'Job price after the visit');
      assert.equal(a.button_text, 'Book inspection ₦5,000');
      assert.equal(a.earliest_availability, 'Tomorrow 10am');
      assert.equal(a.conditions, 'Access needed');
      assert.doesNotMatch(JSON.stringify(a), /"price_text":"₦5,000"/);

      const b = (await call(ctx.as, w.buyer, 'select public.get_quote_card($1) as c', [fixed.quoteId])).rows[0].c;
      assert.equal(b.quote_type, 'fixed');
      assert.equal(b.type_tag, 'Fixed price');
      assert.equal(b.price_minor, JOB);
      assert.equal(b.price_text, 'Fixed price ₦45,000');
      assert.equal(b.button_text, 'Book for ₦45,000');
      assert.equal(b.includes_materials, true);
      assert.equal(b.includes_transport, false);
      assert.equal(b.inspection_fee_minor, null);

      const stranger = await newBuyer(ctx.admin);
      await assert.rejects(() => call(ctx.as, stranger, 'select public.get_quote_card($1)', [fixed.quoteId]), /not_authorised/);
      // The vendor who sent it can read it.
      const v = (await call(ctx.as, fixed.vendor, 'select public.get_quote_card($1) as c', [fixed.quoteId])).rows[0].c;
      assert.equal(v.quote_id, fixed.quoteId);
    },
  },

  // ---------------------------------------------------------- choosing a quote
  {
    name: 'choosing a quote creates the booking with the right plan and policy snapshot, and marks nothing paid',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional' });
      const q = await addQuote(ctx, w, { type: 'fixed', amount: JOB });
      const c = await choose(ctx, w, q);
      const b = await booking(ctx.admin, c.bookingId);
      assert.equal(b.quote_type, 'fixed');
      assert.equal(b.inspection_policy, 'optional', 'the catalog policy is copied onto the booking');
      assert.equal(b.current_stage, 'pay');
      assert.deepEqual(b.stage_plan, FIXED_PLAN);
      assert.equal(b.status_text, 'awaiting_payment');
      const paid = await ctx.admin.query(`select count(*)::int as n from public.payments where booking_id = $1 and status = 'paid'`, [b.id]);
      assert.equal(paid.rows[0].n, 0, 'nothing is paid by choosing');

      const w2 = await makeWorld(ctx, { policy: 'required' });
      const q2 = await addQuote(ctx, w2, { type: 'inspection', amount: FEE });
      const c2 = await choose(ctx, w2, q2);
      const b2 = await booking(ctx.admin, c2.bookingId);
      assert.equal(b2.quote_type, 'inspection_first');
      assert.equal(b2.inspection_policy, 'required');
      assert.equal(b2.current_stage, 'inspection_fee');
      assert.deepEqual(b2.stage_plan, INSPECTION_PLAN);
      assert.equal(b2.status_text, 'awaiting_payment');
      assert.equal(b2.inspection_fee_minor, FEE);
      assert.equal(b2.job_price_minor, null, 'the fee is not the price of the job');
    },
  },

  // ---------------------------------------------------------- skip agreement
  {
    name: 'skip started by the buyer: the buyer alone cannot skip; it completes only after the vendor sends a fixed price and the buyer accepts',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional' });
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);

      // Wrong role claimed.
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.request_skip_inspection($1, $2)', [bookingId, 'vendor']), /not_authorised/);

      const r = (await call(ctx.as, w.buyer, 'select public.request_skip_inspection($1, $2) as r', [bookingId, 'buyer'])).rows[0].r;
      assert.equal(r.skip_status, 'requested');
      let b = await booking(ctx.admin, bookingId);
      assert.equal(b.current_stage, 'inspection_fee', 'a request alone changes no stage');
      assert.equal(b.inspection_skipped, false);

      // The vendor is told; the buyer cannot answer their own request or accept a price that does not exist.
      assert.equal((await notificationsFor(ctx.admin, q.vendor.userId, 'booking_skip_requested')).length, 1);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.respond_skip_inspection($1, true)', [bookingId]), /cannot_answer_own_request/);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1)', [bookingId]), /no_fixed_price/);
      // Asking twice changes nothing.
      const again = (await call(ctx.as, w.buyer, 'select public.request_skip_inspection($1, $2) as r', [bookingId, 'buyer'])).rows[0].r;
      assert.equal(again.idempotent, true);

      const vp = await plan(ctx.as, q.vendor, bookingId);
      assert.equal(vp.next_action.key, 'respond_skip_request');
      assert.deepEqual(secondaryKeys(vp), ['send_fixed_price', 'keep_inspection']);

      await call(ctx.as, q.vendor, 'select public.vendor_send_fixed_price($1, $2, $3::jsonb)', [bookingId, JOB, JSON.stringify({ includes_materials: true })]);
      b = await booking(ctx.admin, bookingId);
      assert.equal(b.skip_status, 'price_sent');
      assert.equal(b.current_stage, 'inspection_fee', 'still in inspection until the buyer accepts');
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_skip_price_ready')).length, 1);

      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(bp.next_action.key, 'respond_fixed_price');
      assert.equal(bp.next_action.amount_minor, JOB);

      const done = (await call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1) as r', [bookingId])).rows[0].r;
      assert.equal(done.current_stage, 'pay');
      b = await booking(ctx.admin, bookingId);
      assert.equal(b.inspection_skipped, true);
      assert.equal(b.inspection_skipped_by, 'buyer');
      assert.equal(b.job_price_minor, JOB);
      assert.equal(b.balance_minor, JOB);
      assert.equal(b.credited_fee_minor, 0, 'no fee was paid, so none is credited');
      assert.deepEqual(b.stage_plan, FIXED_PLAN);
      const keys = await eventKeys(ctx.admin, bookingId);
      for (const k of ['skip_inspection_requested', 'skip_fixed_price_sent', 'inspection_skipped', 'fixed_price_accepted']) {
        assert.ok(keys.includes(k), `timeline has ${k}`);
      }
      // Accepting again changes nothing.
      const twice = (await call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1) as r', [bookingId])).rows[0].r;
      assert.equal(twice.idempotent, true);
    },
  },
  {
    name: 'skip started by the vendor: the vendor cannot send a price until the buyer agrees; keep inspection stops it; it can be asked again',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional' });
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);

      await call(ctx.as, q.vendor, 'select public.request_skip_inspection($1, $2)', [bookingId, 'vendor']);
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_skip_requested')).length, 1);
      await assert.rejects(
        () => call(ctx.as, q.vendor, 'select public.vendor_send_fixed_price($1, $2)', [bookingId, JOB]),
        /skip_not_agreed/,
      );
      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(bp.next_action.key, 'respond_skip_request');
      assert.deepEqual(secondaryKeys(bp), ['agree_skip_inspection', 'keep_inspection']);

      // Keep inspection: nothing changes and the vendor hears about it.
      await call(ctx.as, w.buyer, 'select public.respond_skip_inspection($1, false)', [bookingId]);
      assert.equal((await booking(ctx.admin, bookingId)).skip_status, 'declined');
      assert.equal((await notificationsFor(ctx.admin, q.vendor.userId, 'booking_skip_declined')).length, 1);
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'inspection_fee');

      // Asked again, agreed, price, accept.
      await call(ctx.as, q.vendor, 'select public.request_skip_inspection($1, $2)', [bookingId, 'vendor']);
      await call(ctx.as, w.buyer, 'select public.respond_skip_inspection($1, true)', [bookingId]);
      assert.equal((await booking(ctx.admin, bookingId)).skip_status, 'agreed');
      await call(ctx.as, q.vendor, 'select public.vendor_send_fixed_price($1, $2)', [bookingId, JOB]);
      // The buyer can still say no to the price, and the inspection stays.
      await call(ctx.as, w.buyer, 'select public.buyer_decline_fixed_price($1)', [bookingId]);
      assert.equal((await booking(ctx.admin, bookingId)).skip_status, 'declined');
      assert.equal((await booking(ctx.admin, bookingId)).inspection_skipped, false);
    },
  },
  {
    name: 'skip after the fee is paid credits the whole fee; a price below the fee needs no further payment',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional' });
      const { vendor, bookingId } = await inspectionBookingWithFeePaid(ctx, w);
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'visit');

      await call(ctx.as, w.buyer, 'select public.request_skip_inspection($1, $2)', [bookingId, 'buyer']);
      await call(ctx.as, vendor, 'select public.vendor_send_fixed_price($1, $2)', [bookingId, JOB]);
      await call(ctx.as, w.buyer, 'select public.buyer_accept_fixed_price($1)', [bookingId]);
      const b = await booking(ctx.admin, bookingId);
      assert.equal(b.current_stage, 'pay');
      assert.equal(b.credited_fee_minor, FEE, 'the whole fee is credited');
      assert.equal(b.balance_minor, BALANCE, 'the buyer pays ₦40,000');
      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(bp.next_action.key, 'pay_service');
      assert.equal(bp.next_action.purpose, 'inspection_balance');
      assert.equal(bp.next_action.amount_minor, BALANCE);

      // A second world: fixed price below the fee goes straight to service.
      const w2 = await makeWorld(ctx, { policy: 'optional' });
      const x = await inspectionBookingWithFeePaid(ctx, w2);
      await call(ctx.as, x.vendor, 'select public.request_skip_inspection($1, $2)', [x.bookingId, 'vendor']);
      await call(ctx.as, w2.buyer, 'select public.respond_skip_inspection($1, true)', [x.bookingId]);
      await call(ctx.as, x.vendor, 'select public.vendor_send_fixed_price($1, $2)', [x.bookingId, 300000]);
      await call(ctx.as, w2.buyer, 'select public.buyer_accept_fixed_price($1)', [x.bookingId]);
      const b2 = await booking(ctx.admin, x.bookingId);
      assert.equal(b2.credited_fee_minor, 300000, 'credit never exceeds the price');
      assert.equal(b2.balance_minor, 0);
      assert.equal(b2.current_stage, 'service');
    },
  },
  {
    name: 'a skip cannot start once the visit has happened',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'optional' });
      const { vendor, bookingId } = await inspectionBookingWithFeePaid(ctx, w);
      await visitDone(ctx, vendor, bookingId);
      assert.equal((await booking(ctx.admin, bookingId)).current_stage, 'job_price');
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.request_skip_inspection($1,$2)', [bookingId, 'buyer']), /visit_already_happened/);
      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.ok(!secondaryKeys(bp).includes('skip_inspection'));
    },
  },
  {
    name: 'a required policy refuses the skip and shows no skip button; only an admin override with a reason opens it',
    async run(ctx) {
      const w = await makeWorld(ctx, { policy: 'required' });
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);

      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.request_skip_inspection($1,$2)', [bookingId, 'buyer']), /skip_not_allowed/);
      await assert.rejects(() => call(ctx.as, q.vendor, 'select public.request_skip_inspection($1,$2)', [bookingId, 'vendor']), /skip_not_allowed/);
      const bp = await plan(ctx.as, w.buyer, bookingId);
      assert.equal(bp.next_action.key, 'pay_inspection_fee');
      assert.ok(!secondaryKeys(bp).includes('skip_inspection'), 'no skip button for a required service');
      const vp = await plan(ctx.as, q.vendor, bookingId);
      assert.ok(!secondaryKeys(vp).includes('no_inspection_needed'));

      // Override: admin only, and with a reason.
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_override_skip_inspection($1,$2)', [bookingId, 'please let me']), /permission_denied/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_override_skip_inspection($1,$2)', [bookingId, 'no']), /reason_required/);
      await call(ctx.as, w.ops, 'select public.admin_override_skip_inspection($1,$2)', [bookingId, 'Buyer sent photos of the fault']);
      assert.ok((await eventKeys(ctx.admin, bookingId)).includes('skip_inspection_override'));
      await call(ctx.as, w.buyer, 'select public.request_skip_inspection($1,$2)', [bookingId, 'buyer']);
      assert.equal((await booking(ctx.admin, bookingId)).skip_status, 'requested');
    },
  },

  // ---------------------------------------------------------------- job price
  {
    name: 'job price: only after the visit; below, equal to and above the fee credit it correctly',
    async run(ctx) {
      // Before the visit.
      const w0 = await makeWorld(ctx);
      const x0 = await inspectionBookingWithFeePaid(ctx, w0);
      await assert.rejects(() => sendJobPrice(ctx, x0.vendor, x0.bookingId, JOB), /wrong_stage/);

      const cases = [
        { price: 300000, credited: 300000, balance: 0, accepted: 'service' },
        { price: FEE, credited: FEE, balance: 0, accepted: 'service' },
        { price: JOB, credited: FEE, balance: BALANCE, accepted: 'pay_balance' },
      ];
      for (const c of cases) {
        const w = await makeWorld(ctx);
        const x = await inspectionBookingWithFeePaid(ctx, w);
        await visitDone(ctx, x.vendor, x.bookingId);
        const sent = await sendJobPrice(ctx, x.vendor, x.bookingId, c.price);
        assert.equal(sent.credited_fee_minor, c.credited);
        assert.equal(sent.balance_minor, c.balance);
        assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_job_price_ready')).length, 1);
        await acceptJobPrice(ctx, w.buyer, x.bookingId);
        assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, c.accepted, `price ${c.price}`);
      }
    },
  },
  {
    name: 'job price counter: one round, below the vendor price and within the ceiling; the vendor accepts or keeps their price',
    async run(ctx) {
      const w = await makeWorld(ctx, { budgetMax: 6000000 });
      const x = await inspectionBookingWithFeePaid(ctx, w);
      await visitDone(ctx, x.vendor, x.bookingId);
      await sendJobPrice(ctx, x.vendor, x.bookingId, 7000000);

      let b = await booking(ctx.admin, x.bookingId);
      const counter = (amount) =>
        call(ctx.as, w.buyer, 'select public.booking_buyer_counter_job_price($1, $2, $3) as r', [x.bookingId, b.state_version, amount]);
      await assert.rejects(() => counter(7000000), /counter_not_lower/);
      await assert.rejects(() => counter(6500000), /above_ceiling/);
      // A stale call changes nothing.
      await assert.rejects(
        () => call(ctx.as, w.buyer, 'select public.booking_buyer_counter_job_price($1, $2, $3)', [x.bookingId, b.state_version - 1, 5500000]),
        /stale_state_version/,
      );
      await counter(5500000);
      b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.job_counter_status, 'proposed');
      assert.equal(b.job_counter_minor, 5500000);
      assert.equal((await notificationsFor(ctx.admin, x.vendor.userId, 'booking_job_counter_proposed')).length, 1);
      await assert.rejects(() => counter(5000000), /counter_round_used/);
      const vp = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(vp.next_action.key, 'respond_to_job_counter');

      // The vendor accepts: the buyer's number is the price and payment is next.
      await call(ctx.as, x.vendor, 'select public.booking_vendor_respond_job_counter($1, $2, true)', [x.bookingId, b.state_version]);
      b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.current_stage, 'pay_balance');
      assert.equal(b.job_price_minor, 5500000);
      assert.equal(b.balance_minor, 5500000 - FEE);

      // Second world: the vendor keeps their price; the negotiate button is then disabled with a reason.
      const w2 = await makeWorld(ctx, { budgetMax: 6000000 });
      const y = await inspectionBookingWithFeePaid(ctx, w2);
      await visitDone(ctx, y.vendor, y.bookingId);
      await sendJobPrice(ctx, y.vendor, y.bookingId, JOB);
      let b2 = await booking(ctx.admin, y.bookingId);
      await call(ctx.as, w2.buyer, 'select public.booking_buyer_counter_job_price($1,$2,$3)', [y.bookingId, b2.state_version, 4000000]);
      b2 = await booking(ctx.admin, y.bookingId);
      await call(ctx.as, y.vendor, 'select public.booking_vendor_respond_job_counter($1,$2,false)', [y.bookingId, b2.state_version]);
      b2 = await booking(ctx.admin, y.bookingId);
      assert.equal(b2.job_counter_status, 'declined');
      assert.equal(b2.job_price_minor, JOB, 'the original price stands');
      assert.equal(b2.current_stage, 'job_price');
      const bp = await plan(ctx.as, w2.buyer, y.bookingId);
      const neg = bp.next_action.secondary.find((a) => a.key === 'negotiate_job_price');
      assert.equal(neg.disabled, true);
      assert.equal(neg.disabled_reason, 'counter_round_used');
    },
  },
  {
    name: 'declining the job price keeps the fee and cancels the booking',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, w);
      await visitDone(ctx, x.vendor, x.bookingId);
      await sendJobPrice(ctx, x.vendor, x.bookingId, JOB);
      const b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, w.buyer, 'select public.booking_buyer_decline_job_price($1,$2,$3)', [x.bookingId, b.state_version, 'too much']);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'cancelled');
      const ev = await ctx.admin.query(`select meta from public.booking_events where booking_id = $1 and event_key = 'job_price_declined'`, [x.bookingId]);
      assert.equal(ev.rows[0].meta.fee_kept, true);
    },
  },

  // ----------------------------------------------------------- change requests
  {
    name: 'extra work: not possible before the job is paid; cannot be paid or started before approval; blocks done while unresolved',
    async run(ctx) {
      // Before the job is paid.
      const w0 = await makeWorld(ctx);
      const q0 = await addQuote(ctx, w0, { type: 'fixed', amount: JOB });
      const c0 = await choose(ctx, w0, q0);
      await assert.rejects(
        () => call(ctx.as, q0.vendor, 'select public.vendor_request_change($1,$2,$3)', [c0.bookingId, 500000, 'Pipe replacement needed']),
        /job_not_paid/,
      );

      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w);
      assert.equal((await booking(ctx.admin, x.bookingId)).current_stage, 'service');

      const r = (await call(ctx.as, x.vendor, 'select public.vendor_request_change($1,$2,$3,$4) as r', [x.bookingId, 800000, 'Found a second leaking pipe', 'photos/p13x.jpg'])).rows[0].r;
      assert.equal(r.status, 'requested');
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_change_requested')).length, 1);
      // One open request at a time.
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.vendor_request_change($1,$2,$3)', [x.bookingId, 100000, 'Another extra item']), /change_request_open/);

      // Not payable and not startable yet; the vendor cannot close the job.
      await assert.rejects(() => pay(ctx, w.buyer, x.bookingId, 'change_order'), /no_approved_change/);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.vendor_start_change_work($1)', [r.change_id]), /extra_work_not_paid/);
      let b = await booking(ctx.admin, x.bookingId);
      await assert.rejects(
        () => call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]),
        /extra_work_unresolved/,
      );
      const vp = await plan(ctx.as, x.vendor, x.bookingId);
      assert.equal(vp.next_action.key, 'extra_work_pending');
      const markDone = vp.next_action.secondary.find((a) => a.key === 'mark_job_done');
      assert.equal(markDone.disabled, true);
      assert.equal(markDone.disabled_reason, 'extra_work_unresolved');
      const bp = await plan(ctx.as, w.buyer, x.bookingId);
      assert.equal(bp.next_action.key, 'respond_change_request');

      // The vendor can never answer for the buyer.
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.buyer_respond_change_request($1, true)', [r.change_id]), /not_authorised/);
      await call(ctx.as, w.buyer, 'select public.buyer_respond_change_request($1, true)', [r.change_id]);
      // Approved but unpaid still blocks done and start.
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.vendor_start_change_work($1)', [r.change_id]), /extra_work_not_paid/);
      b = await booking(ctx.admin, x.bookingId);
      await assert.rejects(
        () => call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]),
        /extra_work_unresolved/,
      );
      assert.equal((await plan(ctx.as, w.buyer, x.bookingId)).next_action.key, 'pay_change_order');

      // Pay it: only now can the vendor start and finish.
      const p = await pay(ctx, w.buyer, x.bookingId, 'change_order');
      assert.equal(p.amount_minor, 800000);
      assert.equal(p.label, 'Extra work');
      b = await booking(ctx.admin, x.bookingId);
      assert.equal(b.extra_total_minor, 800000);
      await call(ctx.as, x.vendor, 'select public.vendor_start_change_work($1)', [r.change_id]);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
      assert.ok(b.extra_total_minor > 0);
    },
  },
  {
    name: 'extra work above the admin cap is reviewed by an admin first; the buyer cannot answer until then',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const x = await fixedBookingInService(ctx, w);
      // Cap is 25 percent of ₦45,000 = ₦11,250; ask for ₦20,000.
      const r = (await call(ctx.as, x.vendor, 'select public.vendor_request_change($1,$2,$3) as r', [x.bookingId, 2000000, 'Whole wall needs redoing'])).rows[0].r;
      assert.equal(r.status, 'pending_admin');
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_change_requested')).length, 0, 'the buyer is not asked yet');
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.buyer_respond_change_request($1, true)', [r.change_id]), /awaiting_admin_review/);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_decide_change_request($1, true, $2)', [r.change_id, 'ok ok ok']), /permission_denied/);
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_decide_change_request($1, true, $2)', [r.change_id, 'x']), /reason_required/);
      await call(ctx.as, w.ops, 'select public.admin_decide_change_request($1, true, $2)', [r.change_id, 'Photos confirm the damage']);
      assert.equal((await notificationsFor(ctx.admin, w.buyer, 'booking_change_requested')).length, 1);
      await call(ctx.as, w.buyer, 'select public.buyer_respond_change_request($1, false)', [r.change_id]);
      const row = (await ctx.admin.query('select status from public.booking_extra_work where id = $1', [r.change_id])).rows[0];
      assert.equal(row.status, 'declined');
      // A declined request frees the vendor to finish.
      const b = await booking(ctx.admin, x.bookingId);
      await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
    },
  },
  {
    name: 'booking rules (cap, refund timing, release mode) are editable by admin_super only, audited, and read back as plain sentences',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(() => call(ctx.as, w.ops, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ change_cap_pct: 40 })]), /only admin_super/);
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.admin_update_booking_policy($1::jsonb)', [JSON.stringify({ change_cap_pct: 40 })]), /only admin_super/);

      // No screen calls this function, so the lockdown (migration 189) left it to the service role. A screen that is to
      // show the rules needs its own grant, with its own test.
      await assert.rejects(() => call(ctx.as, w.buyer, 'select public.get_booking_refund_rules()'), /permission denied/);
      const rules = async () =>
        (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.get_booking_refund_rules() as r'))).rows[0].r;

      const before = await rules();
      assert.equal(before.cancel_free_hours, 24);
      assert.equal(before.no_job_price_days, 3);
      for (const line of before.rules) assert.doesNotMatch(line, BANNED_COPY, `copy-lint: ${line}`);
      assert.match(before.rules.join(' '), /not refunded/);
      assert.match(before.rules.join(' '), /credited/);

      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ cancel_free_hours: 48, no_job_price_days: 5 }), 'p13x test']);
      const after = await rules();
      assert.equal(after.cancel_free_hours, 48);
      assert.match(after.rules[1], /48 hours/);
      assert.match(after.rules[0], /5 days/);
      const audit = await ctx.admin.query(`select count(*)::int as n from public.audit_log where action = 'booking_policy_updated'`);
      assert.ok(audit.rows[0].n >= 1);
      // Put the defaults back for the scenarios that follow.
      await call(ctx.as, sup, 'select public.admin_update_booking_policy($1::jsonb, $2)', [JSON.stringify({ cancel_free_hours: 24, no_job_price_days: 3 }), 'p13x reset']);
    },
  },

  // -------------------------------------------------------------------- proof
  {
    name: 'proof: get_booking_plan for a fixed price, an inspection-first and a skipped booking differ',
    async run(ctx) {
      const lines = [];
      const keysOf = (p) => p.stages.map((s) => `${s.key}:${s.status}`).join(' ');

      const wf = await makeWorld(ctx);
      const qf = await addQuote(ctx, wf, { type: 'fixed', amount: JOB });
      const cf = await choose(ctx, wf, qf);
      const fixed = await plan(ctx.as, wf.buyer, cf.bookingId);

      const wi = await makeWorld(ctx);
      const qi = await addQuote(ctx, wi, { type: 'inspection', amount: FEE });
      const ci = await choose(ctx, wi, qi);
      const insp = await plan(ctx.as, wi.buyer, ci.bookingId);

      const ws = await makeWorld(ctx);
      const x = await inspectionBookingWithFeePaid(ctx, ws);
      await call(ctx.as, ws.buyer, 'select public.request_skip_inspection($1,$2)', [x.bookingId, 'buyer']);
      await call(ctx.as, x.vendor, 'select public.vendor_send_fixed_price($1,$2)', [x.bookingId, JOB]);
      await call(ctx.as, ws.buyer, 'select public.buyer_accept_fixed_price($1)', [x.bookingId]);
      const skipped = await plan(ctx.as, ws.buyer, x.bookingId);

      for (const [label, p] of [['fixed price', fixed], ['inspection first', insp], ['inspection skipped', skipped]]) {
        lines.push(`  ${label}: ${keysOf(p)}`);
        lines.push(`    next action (buyer): ${JSON.stringify(p.next_action)}`);
      }
      process.stdout.write(`${lines.join('\n')}\n`);

      assert.deepEqual(fixed.stages.map((s) => s.key), FIXED_PLAN);
      assert.deepEqual(insp.stages.map((s) => s.key), INSPECTION_PLAN);
      assert.deepEqual(skipped.stages.map((s) => s.key), FIXED_PLAN);
      assert.equal(skipped.inspection_skipped, true);
      assert.ok((skipped.timeline.map((t) => t.event_key)).includes('inspection_skipped'));
      assert.equal(insp.next_action.key, 'pay_inspection_fee');
      assert.equal(fixed.next_action.key, 'pay_service');
      // keep randomUUID/signedIn imports used
      assert.ok(randomUUID && signedIn);
    },
  },
];
