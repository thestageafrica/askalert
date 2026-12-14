/**
 * Scenario 100: Prompt 130 booking state machine and stage plan.
 *
 * Real database, real functions. Covers: the three plan types, every legal
 * transition of the inspection-first and fixed-price journeys, illegal
 * transitions, stale state_version, double calls, real concurrency on two
 * connections, the timers (with time travel), event dedupe, who may call what,
 * and the defaults every new booking gets.
 *
 * Not covered here (cannot be reproduced in a fresh database): the one-off
 * backfill of bookings that existed before the migration, and the Iconberg
 * inspection booking. Those need the real data and are reported separately.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 130: booking state machine, stage plan, events and timers';

const FIXED_PLAN = ['request_sent', 'quotes', 'vendor_chosen', 'pay', 'service', 'done'];
const INSPECTION_PLAN = [
  'request_sent', 'quotes', 'vendor_chosen',
  'inspection_fee', 'visit', 'job_price', 'pay_balance',
  'service', 'done',
];
const ITEMS = { items: [{ serviceSlug: 'kitchen-leak', quantity: 1, attributes: {} }] };
const FEE = 500000; // ₦5,000 in kobo
const JOB = 4500000; // ₦45,000 in kobo
const BALANCE = JOB - FEE; // ₦40,000 in kobo

async function newBuyer(admin) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p130.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P130 Buyer', $2) on conflict (id) do nothing`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

/** A buyer, a vendor and a booking made through the real accept-offer path. */
async function newBooking({ admin, as }, totalMinor = JOB) {
  const buyer = await newBuyer(admin);
  const vendor = await createVendor(admin, as);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P130 Vendor', $2) on conflict (id) do nothing`,
    [vendor.userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  const created = (
    await as(signedIn(buyer), (c) =>
      c.query(`select public.buyer_create_request('home-care', 'lagos:lekki', $1::jsonb, null, null) as res`, [
        JSON.stringify({ structured: ITEMS }),
      ]),
    )
  ).rows[0].res;
  const offerId = (
    await admin.query(
      `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, message)
       values ($1, $2, $3, $4, 'P130 offer') returning id`,
      [created.mission_id, vendor.profileId, vendor.userId, totalMinor],
    )
  ).rows[0].id;
  const accepted = (
    await as(signedIn(buyer), (c) => c.query('select public.buyer_accept_offer($1) as res', [offerId]))
  ).rows[0].res;
  return { buyer, vendor, vendorUser: vendor.userId, bookingId: accepted.booking_id, missionId: created.mission_id };
}

/** A booking re-planned as inspection first, fee ₦5,000. Initialize is server-only, so it runs as postgres. */
async function newInspectionBooking(ctx, fee = FEE) {
  const b = await newBooking(ctx);
  await ctx.admin.query('select public.booking_initialize($1, $2, $3, $4, $5)', [
    b.bookingId, 'inspection_first', 'optional', null, fee,
  ]);
  // The visit can only be marked done after a check-in with the buyer's code; scenarios 108 and 133 cover that.
  await ctx.admin.query(
    `update public.bookings set arrived_at = timezone('utc', now()), arrival_proof = 'code' where id = $1`,
    [b.bookingId],
  );
  return b;
}

const plan = async ({ as }, userId, bookingId) =>
  (await as(signedIn(userId), (c) => c.query('select public.get_booking_plan($1) as p', [bookingId]))).rows[0].p;

const row = async ({ admin }, bookingId) =>
  (await admin.query(
    `select current_stage, state_version, status::text as status, quote_type, inspection_policy,
            stage_plan, inspection_fee_minor, credited_fee_minor, job_price_minor, balance_minor,
            vendor_marked_done_at, stage_timestamps
       from public.bookings where id = $1`,
    [bookingId],
  )).rows[0];

const eventKeys = async ({ admin }, bookingId) =>
  (await admin.query('select event_key from public.booking_events where booking_id = $1 order by created_at, id', [bookingId]))
    .rows.map((r) => r.event_key);

const countEvents = async ({ admin }, bookingId, key) =>
  (await admin.query('select count(*)::int as n from public.booking_events where booking_id = $1 and event_key = $2', [bookingId, key]))
    .rows[0].n;

const asUser = ({ as }, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));

const stageKeys = (p) => p.stages.map((s) => s.key);
const statusOf = (p, key) => p.stages.find((s) => s.key === key)?.status;

async function timeTravel({ admin }, bookingId, stageKey, hoursAgo) {
  await admin.query(
    `update public.bookings
        set stage_timestamps = stage_timestamps || jsonb_build_object($2::text, (timezone('utc', now()) - make_interval(hours => $3))::text)
      where id = $1`,
    [bookingId, stageKey, hoursAgo],
  );
}

const runTimers = ({ admin }) => admin.query('select public.process_booking_timers()');

async function openClient(admin) {
  const p = admin.connectionParameters;
  const c = new pg.Client({ host: p.host, port: p.port, user: p.user, password: p.password, database: p.database });
  await c.connect();
  return c;
}

async function asOnClient(client, role, sub, sql, params = []) {
  await client.query('begin');
  try {
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role, ...(sub ? { sub } : {}) })]);
    const result = await client.query(sql, params);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

export const tests = [
  // ---------------------------------------------------------------- plans
  {
    name: 'compute_stage_plan: fixed, inspection first and skipped give different stage lists',
    async run({ admin }) {
      const get = async (type, skipped) =>
        (await admin.query('select public.compute_stage_plan($1, $2) as p', [type, skipped])).rows[0].p;
      const fixed = await get('fixed', false);
      const inspection = await get('inspection_first', false);
      const skipped = await get('inspection_first', true);
      assert.deepEqual(fixed, FIXED_PLAN);
      assert.deepEqual(inspection, INSPECTION_PLAN);
      assert.deepEqual(skipped, FIXED_PLAN, 'a skipped inspection plan is the fixed-price plan');
      assert.notDeepEqual(fixed, inspection);
      assert.ok(!fixed.includes('inspection_fee') && !fixed.includes('visit'), 'fixed price has no inspection stage');
      assert.ok(inspection.includes('inspection_fee') && inspection.includes('visit'));
    },
  },
  {
    name: 'a new booking from the existing accept path is a valid fixed-price booking with one named event',
    async run(ctx) {
      const b = await newBooking(ctx);
      const r = await row(ctx, b.bookingId);
      assert.equal(r.quote_type, 'fixed');
      assert.equal(r.inspection_policy, 'none');
      assert.equal(r.current_stage, 'pay');
      assert.deepEqual(r.stage_plan, FIXED_PLAN);
      assert.equal(r.job_price_minor, JOB);
      assert.equal(r.status, 'awaiting_payment');

      const buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.deepEqual(stageKeys(buyerPlan), FIXED_PLAN);
      for (const k of ['request_sent', 'quotes', 'vendor_chosen']) assert.equal(statusOf(buyerPlan, k), 'done');
      assert.equal(statusOf(buyerPlan, 'pay'), 'current');
      assert.equal(statusOf(buyerPlan, 'service'), 'upcoming');
      assert.equal(buyerPlan.next_action.key, 'pay_service');
      assert.equal(buyerPlan.next_action.amount_minor, JOB);
      assert.equal((await plan(ctx, b.vendorUser, b.bookingId)).next_action.key, 'waiting_for_payment');
      assert.equal(await countEvents(ctx, b.bookingId, 'vendor_chosen'), 1);

      const { rows } = await ctx.admin.query(
        `select count(*)::int as n from public.bookings where stage_plan = '[]'::jsonb or current_stage is null or quote_type is null`,
      );
      assert.equal(rows[0].n, 0, 'no booking may be left without a plan');
    },
  },
  {
    name: 'the trigger maps a booking inserted as paid, completed or cancelled to service, done or cancelled',
    async run(ctx) {
      const b = await newBooking(ctx);
      const mapping = [['paid', 'service'], ['completed', 'done'], ['cancelled', 'cancelled']];
      for (const [status, stage] of mapping) {
        const offerId = (
          await ctx.admin.query(
            `insert into public.offers (mission_id, vendor_profile_id, vendor_user_id, amount_minor, message)
             values ($1, $2, $3, 100000, 'extra') returning id`,
            [b.missionId, b.vendor.profileId, b.vendorUser],
          )
        ).rows[0].id;
        const { rows } = await ctx.admin.query(
          `insert into public.bookings (mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id, status, total_minor)
           values ($1, $2, $3, $4, $5, $6::public.booking_status, 100000) returning current_stage, stage_plan`,
          [b.missionId, offerId, b.buyer, b.vendor.profileId, b.vendorUser, status],
        );
        assert.equal(rows[0].current_stage, stage, `status ${status}`);
        assert.deepEqual(rows[0].stage_plan, FIXED_PLAN);
      }
    },
  },
  {
    name: 'booking_initialize: inspection first starts at inspection_fee; same call twice applies once; other types and callers are refused',
    async run(ctx) {
      const b = await newBooking(ctx);
      const before = await row(ctx, b.bookingId);
      const first = (await ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5) as r', [
        b.bookingId, 'inspection_first', 'required', null, FEE,
      ])).rows[0].r;
      assert.equal(first.current_stage, 'inspection_fee');
      const after = await row(ctx, b.bookingId);
      assert.equal(after.quote_type, 'inspection_first');
      assert.equal(after.inspection_policy, 'required');
      assert.deepEqual(after.stage_plan, INSPECTION_PLAN);
      assert.equal(after.inspection_fee_minor, FEE);
      assert.equal(after.state_version, before.state_version + 1);

      const again = (await ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5) as r', [
        b.bookingId, 'inspection_first', 'required', null, FEE,
      ])).rows[0].r;
      assert.equal(again.idempotent, true);
      assert.equal((await row(ctx, b.bookingId)).state_version, after.state_version, 'no second version bump');
      assert.equal(await countEvents(ctx, b.bookingId, 'booking_initialized'), 1);

      await assert.rejects(
        () => ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5)', [b.bookingId, 'fixed', 'none', JOB, 0]),
        /already_initialized/,
      );
      const other = await newBooking(ctx);
      await assert.rejects(
        () => ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5)', [other.bookingId, 'barter', 'none', null, 0]),
        /invalid_quote_type/,
      );
      await assert.rejects(
        () => ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5)', [other.bookingId, 'fixed', 'sometimes', null, 0]),
        /invalid_inspection_policy/,
      );
      // A signed-in buyer or vendor must not be able to re-plan a booking, even their own.
      await assert.rejects(
        () => asUser(ctx, other.buyer, 'select public.booking_initialize($1,$2,$3,$4,$5)', [other.bookingId, 'inspection_first', 'required', null, 1]),
        /permission denied/,
      );
      await assert.rejects(
        () => asUser(ctx, other.vendorUser, 'select public.booking_initialize($1,$2,$3,$4,$5)', [other.bookingId, 'inspection_first', 'required', null, 1]),
        /permission denied/,
      );
    },
  },
  {
    name: 'booking_initialize refuses a booking that has already moved on',
    async run(ctx) {
      const b = await newBooking(ctx);
      const v = (await row(ctx, b.bookingId)).state_version;
      await ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'service_payment',$3)`, [b.bookingId, v, JOB]);
      await assert.rejects(
        () => ctx.admin.query('select public.booking_initialize($1,$2,$3,$4,$5)', [b.bookingId, 'inspection_first', 'required', null, FEE]),
        /already_progressed/,
      );
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'service');
    },
  },

  // ------------------------------------------------------ legal journeys
  {
    name: 'inspection first, every stage: ₦5,000 fee, ₦45,000 job, ₦40,000 balance, done; next action differs by side at each step',
    async run(ctx) {
      const b = await newInspectionBooking(ctx);
      let buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      let vendorPlan = await plan(ctx, b.vendorUser, b.bookingId);
      assert.deepEqual(stageKeys(buyerPlan), INSPECTION_PLAN);
      assert.equal(buyerPlan.current_stage, 'inspection_fee');
      assert.equal(buyerPlan.next_action.key, 'pay_inspection_fee');
      assert.equal(buyerPlan.next_action.amount_minor, FEE, 'the fee is never shown as the job price');
      assert.deepEqual(buyerPlan.next_action.secondary.map((a) => a.key), ['skip_inspection']);
      assert.equal(vendorPlan.next_action.key, 'waiting_for_inspection_fee');

      // Fee paid (server only).
      const paid = (await ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3) as r', [b.bookingId, buyerPlan.state_version, FEE])).rows[0].r;
      assert.equal(paid.current_stage, 'visit');
      let r = await row(ctx, b.bookingId);
      assert.equal(r.credited_fee_minor, FEE, 'the whole fee is credited to the job');
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      vendorPlan = await plan(ctx, b.vendorUser, b.bookingId);
      assert.equal(statusOf(buyerPlan, 'inspection_fee'), 'done');
      assert.equal(statusOf(buyerPlan, 'visit'), 'current');
      assert.equal(buyerPlan.next_action.key, 'waiting_for_visit');
      assert.equal(vendorPlan.next_action.key, 'set_visit_time');

      // The buyer cannot mark the visit done; the vendor can.
      await assert.rejects(
        () => asUser(ctx, b.buyer, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, vendorPlan.state_version]),
        /not_authorised/,
      );
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, vendorPlan.state_version]);
      vendorPlan = await plan(ctx, b.vendorUser, b.bookingId);
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(vendorPlan.current_stage, 'job_price');
      assert.equal(vendorPlan.next_action.key, 'send_job_price');
      assert.equal(buyerPlan.next_action.key, 'waiting_for_job_price');

      // Bad prices are refused; a good one sets the balance from the credited fee.
      for (const bad of [0, -100]) {
        await assert.rejects(
          () => asUser(ctx, b.vendorUser, 'select public.booking_vendor_send_job_price($1,$2,$3)', [b.bookingId, vendorPlan.state_version, bad]),
          /invalid_job_price/,
        );
      }
      await assert.rejects(
        () => asUser(ctx, b.buyer, 'select public.booking_vendor_send_job_price($1,$2,$3)', [b.bookingId, vendorPlan.state_version, JOB]),
        /not_authorised/,
      );
      const sent = (await asUser(ctx, b.vendorUser,
        'select public.booking_vendor_send_job_price($1,$2,$3,true,false,$4) as r',
        [b.bookingId, vendorPlan.state_version, JOB, 'Materials included'])).rows[0].r;
      assert.equal(sent.job_price_minor, JOB);
      assert.equal(sent.balance_minor, BALANCE);

      // Accept is refused until a price exists, then moves to pay_balance.
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(buyerPlan.next_action.key, 'respond_to_job_price');
      assert.equal(buyerPlan.next_action.amount_minor, BALANCE);
      assert.deepEqual(buyerPlan.next_action.secondary.map((a) => a.key), ['accept_job_price', 'negotiate_job_price', 'decline_job_price', 'request_quote_changes']);
      assert.equal((await plan(ctx, b.vendorUser, b.bookingId)).next_action.key, 'waiting_for_buyer_job_price_response');

      // The buyer was told, in plain words, with no leftover template tokens.
      const { rows: notes } = await ctx.admin.query(
        `select body, mode from public.notifications where user_id = $1 and event_type = 'booking_job_price_ready'`,
        [b.buyer],
      );
      assert.equal(notes.length, 1);
      assert.ok(notes[0].body.includes('₦45,000'), notes[0].body);
      assert.ok(!/\{\{|\}\}|_minor/.test(notes[0].body), 'no template tokens or column names in the text');
      assert.equal(notes[0].mode, 'buyer');

      await asUser(ctx, b.buyer, 'select public.booking_buyer_accept_job_price($1,$2)', [b.bookingId, buyerPlan.state_version]);
      r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'pay_balance');
      assert.equal(r.status, 'awaiting_payment');
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(buyerPlan.next_action.key, 'pay_balance');
      assert.equal(buyerPlan.next_action.amount_minor, BALANCE);

      // Balance paid (server only) moves to service.
      await ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'inspection_balance',$3)`, [b.bookingId, buyerPlan.state_version, BALANCE]);
      r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'service');
      assert.equal(r.status, 'paid');
      vendorPlan = await plan(ctx, b.vendorUser, b.bookingId);
      assert.equal(vendorPlan.next_action.key, 'vendor_in_service');
      assert.deepEqual(vendorPlan.next_action.secondary.map((a) => a.key), ['start_job', 'mark_job_done', 'raise_extra_work']);

      // The buyer cannot confirm before the vendor says it is done? Confirm is allowed from service only by the buyer.
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_job_done($1,$2)', [b.bookingId, vendorPlan.state_version]);
      assert.ok((await row(ctx, b.bookingId)).vendor_marked_done_at);
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(buyerPlan.next_action.key, 'confirm_or_dispute');
      assert.equal((await plan(ctx, b.vendorUser, b.bookingId)).next_action.key, 'waiting_for_buyer_confirmation');

      await assert.rejects(
        () => asUser(ctx, b.vendorUser, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, buyerPlan.state_version]),
        /not_authorised/,
      );
      await asUser(ctx, b.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, buyerPlan.state_version]);
      r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'done');
      assert.equal(r.status, 'completed');
      const stamped = await ctx.admin.query('select completed_at from public.bookings where id = $1', [b.bookingId]);
      assert.ok(stamped.rows[0].completed_at, 'the completion date is what the one-month rule counts from');
      buyerPlan = await plan(ctx, b.buyer, b.bookingId);
      assert.ok(buyerPlan.stages.every((s) => s.status === 'done' || s.key === 'done'));
      assert.equal(buyerPlan.next_action.key, 'rate_vendor');
      assert.equal((await plan(ctx, b.vendorUser, b.bookingId)).next_action.key, 'payout_status');

      // The rating: written once, seen by both sides, and the vendor is told.
      await asUser(ctx, b.buyer, 'select public.buyer_submit_review($1, $2, $3)', [b.bookingId, 4, 'Came on time.']);
      const rated = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(rated.next_action, null, 'nothing left to rate');
      assert.equal(rated.review.comment, 'Came on time.');
      assert.equal((await plan(ctx, b.vendorUser, b.bookingId)).review.rating, 4);
      const told = await ctx.admin.query(
        `select body from public.notifications where user_id = $1 and event_type = 'review_received'`,
        [b.vendorUser],
      );
      assert.equal(told.rows.length, 1);
      assert.match(told.rows[0].body, /4 out of 5/);
      await assert.rejects(
        () => asUser(ctx, b.buyer, 'select public.buyer_submit_review($1, $2, $3)', [b.bookingId, 5, '']),
        /review_exists/,
      );

      // The timeline is one named event per real event, in order, with amounts where money moved.
      const keys = await eventKeys(ctx, b.bookingId);
      const expected = [
        'vendor_chosen', 'booking_initialized', 'inspection_fee_paid', 'visit_done', 'job_price_sent',
        'job_price_accepted', 'balance_payment_applied', 'vendor_marked_done', 'job_confirmed_done',
      ];
      assert.deepEqual(keys, expected);
      const timeline = buyerPlan.timeline;
      assert.equal(timeline.find((e) => e.event_key === 'inspection_fee_paid').amount_minor, FEE);
      assert.equal(timeline.find((e) => e.event_key === 'job_price_sent').amount_minor, JOB);
      assert.equal(timeline.find((e) => e.event_key === 'balance_payment_applied').amount_minor, BALANCE);
      assert.equal(new Set(keys).size, keys.length, 'no duplicate events');
    },
  },
  {
    name: 'fixed price: pay, service, done, with the buyer and vendor each seeing one next action',
    async run(ctx) {
      const b = await newBooking(ctx);
      let p = await plan(ctx, b.buyer, b.bookingId);
      await ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'service_payment',$3)`, [b.bookingId, p.state_version, JOB]);
      p = await plan(ctx, b.buyer, b.bookingId);
      assert.equal(p.current_stage, 'service');
      assert.equal(p.next_action.key, 'waiting_for_service');
      const v = await plan(ctx, b.vendorUser, b.bookingId);
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_job_done($1,$2)', [b.bookingId, v.state_version]);
      p = await plan(ctx, b.buyer, b.bookingId);
      await asUser(ctx, b.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, p.state_version]);
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'done');
      assert.ok(!(await eventKeys(ctx, b.bookingId)).some((k) => k.includes('inspection')), 'no inspection events on a fixed booking');
    },
  },
  {
    name: 'buyer declines the job price after the visit: booking is cancelled and the event says the fee is kept',
    async run(ctx) {
      const b = await newInspectionBooking(ctx);
      let p = await plan(ctx, b.buyer, b.bookingId);
      await ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, p.state_version, FEE]);
      p = await plan(ctx, b.vendorUser, b.bookingId);
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, p.state_version]);
      p = await plan(ctx, b.vendorUser, b.bookingId);
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_send_job_price($1,$2,$3)', [b.bookingId, p.state_version, JOB]);
      p = await plan(ctx, b.buyer, b.bookingId);
      await asUser(ctx, b.buyer, 'select public.booking_buyer_decline_job_price($1,$2,$3)', [b.bookingId, p.state_version, 'Too high']);
      const r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'cancelled');
      assert.equal(r.status, 'cancelled');
      const ev = (await ctx.admin.query(
        `select actor_role, meta from public.booking_events where booking_id = $1 and event_key = 'job_price_declined'`,
        [b.bookingId],
      )).rows;
      assert.equal(ev.length, 1);
      assert.equal(ev[0].actor_role, 'buyer');
      assert.equal(ev[0].meta.fee_kept, true);
    },
  },
  {
    name: 'a cancelled or disputed booking is not shown as completed: the bar stops at the last stage reached and names the terminal state',
    async run(ctx) {
      const cancelled = await newInspectionBooking(ctx);
      let p = await plan(ctx, cancelled.buyer, cancelled.bookingId);
      await asUser(ctx, cancelled.buyer, 'select public.booking_cancel($1,$2,$3)', [cancelled.bookingId, p.state_version, 'Changed my mind']);
      p = await plan(ctx, cancelled.buyer, cancelled.bookingId);
      assert.equal(p.terminal, 'cancelled');
      assert.equal(p.next_action.key, 'booking_cancelled');
      assert.equal(statusOf(p, 'inspection_fee'), 'current');
      assert.equal(statusOf(p, 'visit'), 'upcoming');
      assert.ok(!p.stages.some((s) => s.key !== 'request_sent' && s.key !== 'quotes' && s.key !== 'vendor_chosen' && s.status === 'done'));

      const disputed = await newBooking(ctx);
      let d = await plan(ctx, disputed.buyer, disputed.bookingId);
      await ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'service_payment',$3)`, [disputed.bookingId, d.state_version, JOB]);
      d = await plan(ctx, disputed.buyer, disputed.bookingId);
      await asUser(ctx, disputed.buyer, 'select public.booking_dispute($1,$2,$3)', [disputed.bookingId, d.state_version, 'Not finished']);
      d = await plan(ctx, disputed.vendorUser, disputed.bookingId);
      assert.equal(d.terminal, 'disputed');
      assert.equal(statusOf(d, 'service'), 'current');
      assert.equal(statusOf(d, 'done'), 'upcoming');
      assert.equal(d.next_action.key, 'booking_disputed');
    },
  },

  // --------------------------------------------------- illegal and stale
  {
    name: 'illegal transitions are refused and change nothing',
    async run(ctx) {
      const b = await newBooking(ctx); // fixed price, stage pay
      const p = await plan(ctx, b.buyer, b.bookingId);
      const v = p.state_version;
      const eventsBefore = await eventKeys(ctx, b.bookingId);

      const attempts = [
        [() => ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, v, FEE]), /wrong_stage/],
        [() => asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, v]), /wrong_stage/],
        [() => asUser(ctx, b.vendorUser, 'select public.booking_vendor_send_job_price($1,$2,$3)', [b.bookingId, v, JOB]), /wrong_stage/],
        [() => asUser(ctx, b.buyer, 'select public.booking_buyer_accept_job_price($1,$2)', [b.bookingId, v]), /wrong_stage/],
        [() => asUser(ctx, b.buyer, 'select public.booking_buyer_decline_job_price($1,$2)', [b.bookingId, v]), /wrong_stage/],
        [() => asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_job_done($1,$2)', [b.bookingId, v]), /wrong_stage/],
        [() => asUser(ctx, b.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, v]), /wrong_stage/],
        // The balance cannot be paid before the fee, and a fixed booking has no balance stage.
        [() => ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'inspection_balance',$3)`, [b.bookingId, v, BALANCE]), /wrong_stage/],
        [() => ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'plan',$3)`, [b.bookingId, v, 1000]), /unsupported_purpose/],
        [() => ctx.admin.query(`select public.booking_advance_stage($1,'bogus','system',$2,'x')`, [b.bookingId, v]), /invalid_stage/],
        [() => ctx.admin.query(`select public.booking_advance_stage($1,'service','robot',$2,'x')`, [b.bookingId, v]), /invalid_actor_role/],
      ];
      for (const [call, pattern] of attempts) {
        await assert.rejects(call, pattern);
      }
      const after = await row(ctx, b.bookingId);
      assert.equal(after.current_stage, 'pay');
      assert.equal(after.state_version, v, 'no refused call may bump the version');
      assert.deepEqual(await eventKeys(ctx, b.bookingId), eventsBefore, 'no refused call may write an event');
    },
  },
  {
    name: 'the wrong person is refused: strangers, the other side, and signed-out callers',
    async run(ctx) {
      const b = await newBooking(ctx);
      const stranger = await newBuyer(ctx.admin);
      const v = (await row(ctx, b.bookingId)).state_version;
      await assert.rejects(() => plan(ctx, stranger, b.bookingId), /not_authorised/);
      await assert.rejects(() => asUser(ctx, stranger, 'select public.booking_cancel($1,$2)', [b.bookingId, v]), /not_authorised/);
      await assert.rejects(() => asUser(ctx, stranger, 'select public.booking_dispute($1,$2,$3)', [b.bookingId, v, 'x']), /not_authorised/);
      await assert.rejects(() => asUser(ctx, stranger, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, v]), /not_authorised/);
      await assert.rejects(() => asUser(ctx, b.vendorUser, 'select public.booking_buyer_confirm_job_done($1,$2)', [b.bookingId, v]), /not_authorised/);
      await assert.rejects(() => asUser(ctx, b.buyer, 'select public.booking_vendor_mark_job_done($1,$2)', [b.bookingId, v]), /not_authorised/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.get_booking_plan($1)', [b.bookingId])), /permission denied/);
      await assert.rejects(() => ctx.as({ role: 'authenticated' }, (c) => c.query('select public.booking_cancel($1,$2)', [b.bookingId, v])), /not_signed_in/);
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'pay');
    },
  },
  {
    name: 'a terminal booking cannot move again',
    async run(ctx) {
      const b = await newBooking(ctx);
      let v = (await row(ctx, b.bookingId)).state_version;
      await asUser(ctx, b.buyer, 'select public.booking_cancel($1,$2)', [b.bookingId, v]);
      v = (await row(ctx, b.bookingId)).state_version;
      await assert.rejects(() => asUser(ctx, b.vendorUser, 'select public.booking_cancel($1,$2)', [b.bookingId, v]), /terminal_stage/);
      await assert.rejects(() => asUser(ctx, b.buyer, 'select public.booking_dispute($1,$2,$3)', [b.bookingId, v, 'late']), /terminal_stage/);
      await assert.rejects(() => ctx.admin.query(`select public.booking_advance_stage($1,'service','system',$2,'x')`, [b.bookingId, v]), /terminal_stage/);
      await assert.rejects(
        () => ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'service_payment',$3)`, [b.bookingId, v, JOB]),
        /wrong_stage/,
        'a payment cannot revive a cancelled booking',
      );
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'cancelled');
    },
  },
  {
    name: 'a stale state_version is refused and nothing changes',
    async run(ctx) {
      const b = await newInspectionBooking(ctx);
      let p = await plan(ctx, b.buyer, b.bookingId);
      await ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, p.state_version, FEE]);
      const now = (await row(ctx, b.bookingId)).state_version;
      await assert.rejects(
        () => asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, now - 1]),
        /stale_state_version/,
      );
      await assert.rejects(
        () => ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, p.state_version, FEE]),
        /wrong_stage|stale_state_version/,
        'replaying the old fee call cannot apply the fee twice',
      );
      const r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'visit');
      assert.equal(r.state_version, now);
      assert.equal(await countEvents(ctx, b.bookingId, 'visit_done'), 0);
      assert.equal(await countEvents(ctx, b.bookingId, 'inspection_fee_paid'), 1);

      // The vendor's job price is also version-checked.
      await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, now]);
      const jp = (await row(ctx, b.bookingId)).state_version;
      await assert.rejects(
        () => asUser(ctx, b.vendorUser, 'select public.booking_vendor_send_job_price($1,$2,$3)', [b.bookingId, jp - 1, JOB]),
        /stale_state_version/,
      );
      assert.equal((await row(ctx, b.bookingId)).job_price_minor, null);
    },
  },
  {
    name: 'a double call applies once: second cancel is refused, same idempotency key returns the first result, event written once',
    async run(ctx) {
      const b = await newBooking(ctx);
      const v = (await row(ctx, b.bookingId)).state_version;
      await asUser(ctx, b.buyer, 'select public.booking_cancel($1,$2,$3)', [b.bookingId, v, 'once']);
      await assert.rejects(() => asUser(ctx, b.buyer, 'select public.booking_cancel($1,$2,$3)', [b.bookingId, v, 'twice']), /stale_state_version|terminal_stage/);
      assert.equal(await countEvents(ctx, b.bookingId, 'booking_cancelled'), 1);
      assert.equal((await row(ctx, b.bookingId)).state_version, v + 1);

      // The idempotent branch itself: same event and key, fresh version, no second change.
      const c = await newBooking(ctx);
      const cv = (await row(ctx, c.bookingId)).state_version;
      const call = (ver) => ctx.admin.query(
        `select public.booking_advance_stage($1,'service','system',$2,'probe_event',null,'{}','probe-key') as r`,
        [c.bookingId, ver],
      );
      const first = (await call(cv)).rows[0].r;
      assert.equal(first.current_stage, 'service');
      const second = (await call(cv + 1)).rows[0].r;
      assert.equal(second.idempotent, true);
      assert.equal((await row(ctx, c.bookingId)).state_version, cv + 1);
      assert.equal(await countEvents(ctx, c.bookingId, 'probe_event'), 1);

      // The event writer dedupes on its own too.
      const w = () => ctx.admin.query(`select public.booking_write_event($1,'dedupe_probe','system',null,'{}','k1') as ok`, [c.bookingId]);
      assert.equal((await w()).rows[0].ok, true);
      assert.equal((await w()).rows[0].ok, false);
      assert.equal(await countEvents(ctx, c.bookingId, 'dedupe_probe'), 1);
    },
  },
  {
    name: 'concurrent calls serialize: two cancels at once on two connections, one wins; five fee payments at once, one applies',
    async run(ctx) {
      const clients = [];
      try {
        const b = await newBooking(ctx);
        const v = (await row(ctx, b.bookingId)).state_version;
        const [c1, c2] = [await openClient(ctx.admin), await openClient(ctx.admin)];
        clients.push(c1, c2);
        const settled = await Promise.allSettled([
          asOnClient(c1, 'authenticated', b.buyer, 'select public.booking_cancel($1,$2,$3)', [b.bookingId, v, 'a']),
          asOnClient(c2, 'authenticated', b.vendorUser, 'select public.booking_cancel($1,$2,$3)', [b.bookingId, v, 'b']),
        ]);
        assert.equal(settled.filter((s) => s.status === 'fulfilled').length, 1, JSON.stringify(settled.map((s) => s.reason?.message)));
        const loser = settled.find((s) => s.status === 'rejected');
        assert.match(loser.reason.message, /stale_state_version|terminal_stage/);
        assert.equal(await countEvents(ctx, b.bookingId, 'booking_cancelled'), 1);
        assert.equal((await row(ctx, b.bookingId)).state_version, v + 1);

        const f = await newInspectionBooking(ctx);
        const fv = (await row(ctx, f.bookingId)).state_version;
        const pool = [];
        for (let i = 0; i < 5; i += 1) pool.push(await openClient(ctx.admin));
        clients.push(...pool);
        const fees = await Promise.allSettled(
          pool.map((c) => c.query('select public.booking_fee_paid_advance($1,$2,$3)', [f.bookingId, fv, FEE])),
        );
        assert.equal(fees.filter((s) => s.status === 'fulfilled').length, 1);
        assert.equal(await countEvents(ctx, f.bookingId, 'inspection_fee_paid'), 1);
        const r = await row(ctx, f.bookingId);
        assert.equal(r.state_version, fv + 1);
        assert.equal(r.credited_fee_minor, FEE);
      } finally {
        await Promise.all(clients.map((c) => c.end().catch(() => {})));
      }
    },
  },

  // --------------------------------------------------------------- timers
  {
    name: 'timer: unpaid inspection fee gets one reminder after 24h and expires after 48h; running twice changes nothing more',
    async run(ctx) {
      const fresh = await newInspectionBooking(ctx);
      await runTimers(ctx);
      assert.equal(await countEvents(ctx, fresh.bookingId, 'inspection_fee_reminder'), 0, 'nothing before 24 hours');

      const b = await newInspectionBooking(ctx);
      await timeTravel(ctx, b.bookingId, 'inspection_fee', 25);
      await runTimers(ctx);
      await runTimers(ctx);
      assert.equal(await countEvents(ctx, b.bookingId, 'inspection_fee_reminder'), 1);
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'inspection_fee');
      const { rows: reminders } = await ctx.admin.query(
        `select body from public.notifications where user_id = $1 and event_type = 'inspection_fee_reminder'`,
        [b.buyer],
      );
      assert.equal(reminders.length, 1);
      assert.ok(!/\{\{|\}\}/.test(reminders[0].body));

      await timeTravel(ctx, b.bookingId, 'inspection_fee', 49);
      await runTimers(ctx);
      const r = await row(ctx, b.bookingId);
      assert.equal(r.current_stage, 'expired');
      assert.equal(await countEvents(ctx, b.bookingId, 'inspection_fee_expired'), 1);
      const version = r.state_version;
      await runTimers(ctx);
      assert.equal((await row(ctx, b.bookingId)).state_version, version, 'a second run does nothing');
      assert.equal((await plan(ctx, b.buyer, b.bookingId)).terminal, 'expired');
      assert.equal((await row(ctx, fresh.bookingId)).current_stage, 'inspection_fee', 'a fresh booking is left alone');
    },
  },
  {
    name: 'timer: visit reminders at 24h and 2h before the visit, once each, and none for a visit days away',
    async run(ctx) {
      const make = async (interval) => {
        const b = await newInspectionBooking(ctx);
        const p = await plan(ctx, b.buyer, b.bookingId);
        await ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, p.state_version, FEE]);
        await ctx.admin.query(
          `update public.bookings set visit_scheduled_at = timezone('utc', now()) + $2::interval where id = $1`,
          [b.bookingId, interval],
        );
        return b;
      };
      const day = await make('23 hours 30 minutes');
      const two = await make('1 hour 50 minutes');
      const far = await make('5 days');
      await runTimers(ctx);
      await runTimers(ctx);
      assert.equal(await countEvents(ctx, day.bookingId, 'visit_reminder_24h'), 1);
      assert.equal(await countEvents(ctx, day.bookingId, 'visit_reminder_2h'), 0);
      assert.equal(await countEvents(ctx, two.bookingId, 'visit_reminder_2h'), 1);
      assert.equal(await countEvents(ctx, far.bookingId, 'visit_reminder_24h'), 0);
      assert.equal(await countEvents(ctx, far.bookingId, 'visit_reminder_2h'), 0);
    },
  },
  {
    name: 'timer: no job price within 3 days of the visit is recorded once for the refund path; a sent price or an early check is not',
    async run(ctx) {
      const toJobPrice = async () => {
        const b = await newInspectionBooking(ctx);
        let p = await plan(ctx, b.buyer, b.bookingId);
        await ctx.admin.query('select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, p.state_version, FEE]);
        p = await plan(ctx, b.vendorUser, b.bookingId);
        await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_visit_done($1,$2)', [b.bookingId, p.state_version]);
        return b;
      };
      const late = await toJobPrice();
      const early = await toJobPrice();
      const priced = await toJobPrice();
      const p = await plan(ctx, priced.vendorUser, priced.bookingId);
      await asUser(ctx, priced.vendorUser, 'select public.booking_vendor_send_job_price($1,$2,$3)', [priced.bookingId, p.state_version, JOB]);
      await timeTravel(ctx, late.bookingId, 'job_price', 73);
      await timeTravel(ctx, early.bookingId, 'job_price', 71);
      await timeTravel(ctx, priced.bookingId, 'job_price', 73);
      await runTimers(ctx);
      await runTimers(ctx);
      assert.equal(await countEvents(ctx, late.bookingId, 'no_job_price_timeout'), 1);
      assert.equal(await countEvents(ctx, early.bookingId, 'no_job_price_timeout'), 0);
      assert.equal(await countEvents(ctx, priced.bookingId, 'no_job_price_timeout'), 0);
    },
  },
  {
    name: 'timer: auto-confirm 48h after the vendor marks done, tells both sides, and skips a booking with an open claim or a dispute',
    async run(ctx) {
      const toDone = async () => {
        const b = await newBooking(ctx);
        let p = await plan(ctx, b.buyer, b.bookingId);
        await ctx.admin.query(`select public.booking_payment_applied_advance($1,$2,'service_payment',$3)`, [b.bookingId, p.state_version, JOB]);
        p = await plan(ctx, b.vendorUser, b.bookingId);
        await asUser(ctx, b.vendorUser, 'select public.booking_vendor_mark_job_done($1,$2)', [b.bookingId, p.state_version]);
        return b;
      };
      const backdate = (id, hours) => ctx.admin.query(
        `update public.bookings set vendor_marked_done_at = timezone('utc', now()) - make_interval(hours => $2) where id = $1`,
        [id, hours],
      );
      const due = await toDone();
      const soon = await toDone();
      const claimed = await toDone();
      const disputed = await toDone();
      await backdate(due.bookingId, 49);
      await backdate(soon.bookingId, 47);
      await backdate(claimed.bookingId, 49);
      await backdate(disputed.bookingId, 49);
      await ctx.admin.query(
        `insert into public.claims (booking_id, buyer_user_id, vendor_profile_id, kind, summary)
         values ($1, $2, $3, 'dispute', 'The work is not finished yet')`,
        [claimed.bookingId, claimed.buyer, claimed.vendor.profileId],
      );
      const dp = await plan(ctx, disputed.buyer, disputed.bookingId);
      await asUser(ctx, disputed.buyer, 'select public.booking_dispute($1,$2,$3)', [disputed.bookingId, dp.state_version, 'Report issue']);

      await runTimers(ctx);
      await runTimers(ctx);

      const r = await row(ctx, due.bookingId);
      assert.equal(r.current_stage, 'done');
      assert.equal(r.status, 'completed');
      const ev = (await ctx.admin.query(
        `select actor_role, meta from public.booking_events where booking_id = $1 and event_key = 'job_auto_confirmed'`,
        [due.bookingId],
      )).rows;
      assert.equal(ev.length, 1);
      assert.equal(ev[0].actor_role, 'system');
      assert.equal(ev[0].meta.auto_confirmed, true);
      assert.equal((await row(ctx, soon.bookingId)).current_stage, 'service', 'not before 48 hours');
      assert.equal((await row(ctx, claimed.bookingId)).current_stage, 'service', 'an open claim blocks auto-confirm');
      assert.equal((await row(ctx, disputed.bookingId)).current_stage, 'disputed', 'a dispute blocks auto-confirm');

      const note = async (userId, key) => (await ctx.admin.query(
        'select body, mode from public.notifications where user_id = $1 and event_type = $2', [userId, key])).rows;
      const buyerNotes = await note(due.buyer, 'booking_job_auto_confirmed');
      const vendorNotes = await note(due.vendorUser, 'booking_job_confirmed_done');
      assert.equal(buyerNotes.length, 1, 'the buyer is told the job was confirmed for them');
      assert.equal(buyerNotes[0].mode, 'buyer');
      assert.equal(vendorNotes.length, 1, 'the vendor is told too');
      assert.equal(vendorNotes[0].mode, 'vendor');
      assert.equal((await note(due.buyer, 'booking_job_confirmed_done')).length, 0, 'the buyer never gets the vendor wording');
    },
  },

  // -------------------------------------------------- access and records
  {
    name: 'who can read and call what: events are read-only to the two parties, internals are server-only',
    async run(ctx) {
      const b = await newBooking(ctx);
      const stranger = await newBuyer(ctx.admin);
      const count = async (userId) => (await asUser(ctx, userId,
        'select count(*)::int as n from public.booking_events where booking_id = $1', [b.bookingId])).rows[0].n;
      assert.ok((await count(b.buyer)) >= 1);
      assert.ok((await count(b.vendorUser)) >= 1);
      assert.equal(await count(stranger), 0);

      await assert.rejects(
        () => asUser(ctx, b.buyer, `insert into public.booking_events (booking_id, event_key, actor_role) values ($1, 'forged', 'buyer')`, [b.bookingId]),
        /permission denied|row-level security/,
      );
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select count(*) from public.booking_events')), /permission denied/);

      const v = (await row(ctx, b.bookingId)).state_version;
      const serverOnly = [
        ['select public.booking_advance_stage($1,$2,$3,$4,$5)', [b.bookingId, 'service', 'buyer', v, 'forged']],
        ['select public.booking_write_event($1,$2,$3)', [b.bookingId, 'forged', 'buyer']],
        ['select public.booking_fee_paid_advance($1,$2,$3)', [b.bookingId, v, FEE]],
        ["select public.booking_payment_applied_advance($1,$2,'service_payment',$3)", [b.bookingId, v, JOB]],
        ['select public.process_booking_timers()', []],
      ];
      for (const who of [b.buyer, b.vendorUser]) {
        for (const [sql, params] of serverOnly) {
          await assert.rejects(() => asUser(ctx, who, sql, params), /permission denied/, sql);
        }
      }
      assert.equal((await row(ctx, b.bookingId)).current_stage, 'pay', 'a buyer cannot pay themselves into service');

      const adminUser = await createAdmin(ctx.admin, 'admin_super');
      const adminPlan = await plan(ctx, adminUser.userId, b.bookingId);
      assert.equal(adminPlan.caller_role, 'admin');
      assert.equal(adminPlan.next_action, null, 'an admin sees the plan but is given no buyer or vendor action');
    },
  },
  {
    name: 'an admin can cancel a booking and the event records the admin as the actor',
    async run(ctx) {
      const b = await newBooking(ctx);
      const adminUser = await createAdmin(ctx.admin, 'admin_super');
      const v = (await row(ctx, b.bookingId)).state_version;
      await asUser(ctx, adminUser.userId, 'select public.booking_cancel($1,$2,$3)', [b.bookingId, v, 'Support request']);
      const { rows } = await ctx.admin.query(
        `select actor_role, meta from public.booking_events where booking_id = $1 and event_key = 'booking_cancelled'`,
        [b.bookingId],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].actor_role, 'admin');
      assert.equal(rows[0].meta.by_role, 'admin');
    },
  },
  {
    name: 'a legacy inspection booking with no booking row is left alone, not guessed into one',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      const vendor = await createVendor(ctx.admin, ctx.as);
      const before = (await ctx.admin.query('select count(*)::int as n from public.bookings')).rows[0].n;
      const { rows } = await ctx.admin.query(
        `insert into public.inspection_bookings (buyer_user_id, vendor_profile_id, service_slug, state, fee_minor)
         values ($1, $2, 'ac-servicing', 'INSPECTION_REQUESTED', $3) returning id, booking_id`,
        [buyer, vendor.profileId, FEE],
      );
      assert.equal(rows[0].booking_id, null);
      const after = (await ctx.admin.query('select count(*)::int as n from public.bookings')).rows[0].n;
      assert.equal(after, before, 'no booking is invented for it');
    },
  },
];
