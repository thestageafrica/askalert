/**
 * Scenario 101: Prompt 130 part 2. Inspection bookings are linked to the booking
 * state machine: an accepted inspection quote gets a booking row at the inspection
 * fee stage, the old inspection functions keep it in step, and bookings that
 * existed before are inferred from real data (and reported when they cannot be).
 *
 * The old sandbox payment confirmation is not used here: it fails for an
 * unrelated reason (scenario 81). The fee and job payments are simulated by the
 * same state change that confirmation makes.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 130 part 2: inspection bookings linked to the stage plan, backfill and report';

const FEE = 500000;
const JOB = 4500000;
const BALANCE = JOB - FEE;
const INSPECTION_PLAN = [
  'request_sent', 'quotes', 'vendor_chosen',
  'inspection_fee', 'visit', 'job_price', 'pay_balance',
  'service', 'done',
];

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

async function newBuyer(admin) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p130b.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P130B Buyer', $2) on conflict (id) do nothing`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

async function seedRequest(admin, as, buyer) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p130b-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify({
      category_slug: slug,
      category_name: `Category ${slug}`,
      type_label: 'Type',
      status: 'live',
      types: [{ slug: 't1', name: 'Type one' }],
      services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
    }),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p130b') as r");
  const created = (
    await call(as, buyer, `select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
      slug,
      'lagos:lekki',
      JSON.stringify({
        title: 'AC servicing',
        involvement: 'assist',
        structured: { typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }] },
      }),
      4000000,
      6000000,
    ])
  ).rows[0].res;
  return { ...created, ops };
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const { rows } = await admin.query(
    `insert into public.vendor_leads
       (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"P130B"}'::jsonb, timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, `lead:p130b:${randomUUID().slice(0, 8)}`],
  );
  return rows[0].id;
}

/** A vendor with an inspection quote on this request. Returns the vendor and the quote. */
async function seedInspectionQuote({ admin, as }, created, fee = FEE) {
  const vendor = await createVendor(admin, as, { status: 'approved' });
  await call(as, created.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
    vendor.profileId,
    `RS_p130b_${randomUUID().slice(0, 6)}`,
  ]);
  const leadId = await seedLead(admin, {
    missionId: created.mission_id,
    requestId: created.request_id,
    vendorProfileId: vendor.profileId,
  });
  const quote = (
    await call(
      as,
      vendor,
      `select public.vendor_send_quote($1, 'inspection_offer', $2, '{"slotLabel":"Sat 9am"}'::jsonb, 'Visit', null, 48, 'app') as r`,
      [leadId, fee],
    )
  ).rows[0].r;
  return { vendor, quoteId: quote.quote_id };
}

const bookingFor = async (admin, inspectionId) =>
  (await admin.query(
    `select b.*, b.status::text as status_text from public.bookings b where b.inspection_booking_id = $1`,
    [inspectionId],
  )).rows[0];

const keys = async (admin, bookingId) =>
  (await admin.query('select event_key from public.booking_events where booking_id = $1 order by created_at, id', [bookingId]))
    .rows.map((r) => r.event_key);

const plan = async (as, userId, bookingId) =>
  (await call(as, userId, 'select public.get_booking_plan($1) as p', [bookingId])).rows[0].p;

const reportReasons = async (admin, inspectionId) =>
  (await admin.query('select reason from public.booking_migration_report where inspection_booking_id = $1', [inspectionId]))
    .rows.map((r) => r.reason);

export const tests = [
  {
    name: 'accepting an inspection quote creates a booking at the inspection fee stage; the fee is the fee, never the price',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const created = await seedRequest(admin, as, buyer);
      const { vendor, quoteId } = await seedInspectionQuote({ admin, as }, created);

      const checkout = (await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quoteId, `p130b:${quoteId}`])).rows[0].r;
      assert.ok(checkout.inspection_booking_id);
      assert.equal(checkout.payment.amount_minor, FEE, 'the fee is charged as the fee');
      const pay = (await admin.query('select purpose, booking_id, inspection_booking_id from public.payments where id = $1', [checkout.payment.payment_id])).rows[0];
      assert.notEqual(pay.purpose, 'booking', 'not charged as a plain booking');
      assert.equal(pay.inspection_booking_id, checkout.inspection_booking_id);

      const b = await bookingFor(admin, checkout.inspection_booking_id);
      assert.ok(b, 'a booking row exists');
      assert.equal(b.quote_type, 'inspection_first');
      assert.equal(b.inspection_policy, null, 'the catalog policy is not guessed');
      assert.equal(b.current_stage, 'inspection_fee');
      assert.deepEqual(b.stage_plan, INSPECTION_PLAN);
      assert.equal(b.inspection_fee_minor, FEE);
      assert.equal(b.job_price_minor, null);
      assert.equal(b.total_minor, 0, 'the fee is not recorded as the price of the job');
      assert.equal(b.status_text, 'awaiting_payment');
      assert.equal(b.quote_id, quoteId);
      const ib = (await admin.query('select booking_id, state from public.inspection_bookings where id = $1', [checkout.inspection_booking_id])).rows[0];
      assert.equal(ib.booking_id, b.id);

      const buyerPlan = await plan(as, buyer, b.id);
      assert.equal(buyerPlan.current_stage, 'inspection_fee');
      assert.equal(buyerPlan.next_action.key, 'pay_inspection_fee');
      assert.equal(buyerPlan.next_action.amount_minor, FEE);
      assert.equal((await plan(as, vendor, b.id)).next_action.key, 'waiting_for_inspection_fee');
      assert.equal(buyerPlan.stages.find((s) => s.key === 'inspection_fee').status, 'current');
      assert.equal(buyerPlan.stages.find((s) => s.key === 'service').status, 'upcoming');

      // Accepting again must still start the FEE payment, not a plain booking payment.
      const again = (await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quoteId, `p130b:${quoteId}`])).rows[0].r;
      assert.equal(again.payment.amount_minor, FEE);
      const plain = (await admin.query(`select count(*)::int as n from public.payments where booking_id = $1 and purpose = 'booking'`, [b.id])).rows[0].n;
      assert.equal(plain, 0, 'no plain booking payment exists for an inspection-first booking');

      // And one can never be created.
      await assert.rejects(
        () => admin.query(
          `insert into public.payments (booking_id, buyer_user_id, purpose, amount_minor, provider)
           values ($1, $2, 'booking', 4500000, 'sandbox')`,
          [b.id, buyer],
        ),
        /use_staged_payment/,
      );
    },
  },
  {
    name: 'the old inspection functions drive the booking through every stage: fee, visit, job price, balance, service, done',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const created = await seedRequest(admin, as, buyer);
      const { vendor, quoteId } = await seedInspectionQuote({ admin, as }, created);
      const checkout = (await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quoteId, `p130b:${quoteId}`])).rows[0].r;
      const inspId = checkout.inspection_booking_id;
      const b = await bookingFor(admin, inspId);

      assert.ok((await keys(admin, b.id)).includes('visit_scheduled'), 'checkout schedules the visit');
      const versionAfterSchedule = (await bookingFor(admin, inspId)).state_version;

      // Fee paid: the same state change the payment confirmation makes.
      await admin.query(`update public.inspection_bookings set state = 'FEE_PAID', fee_paid_at = timezone('utc', now()) where id = $1`, [inspId]);
      let r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'visit');
      assert.equal(r.credited_fee_minor, FEE, 'the whole fee is credited');
      assert.ok(r.state_version > versionAfterSchedule);
      let p = await plan(as, buyer, b.id);
      assert.equal(p.next_action.key, 'waiting_for_visit');
      assert.equal((await plan(as, vendor, b.id)).next_action.key, 'vendor_confirm_visit');

      const code = (await admin.query('select check_in_code from public.inspection_bookings where id = $1', [inspId])).rows[0].check_in_code;
      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'arrive', `arrive:${randomUUID()}`, JSON.stringify({ code })]);
      r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'visit', 'arriving does not leave the visit stage');

      const submittedAt = new Date().toISOString();
      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [
        inspId, 'submit_quote', `quote:${randomUUID()}`,
        JSON.stringify({ partsMinor: 2000000, labourMinor: 2500000, otherMinor: 0, warrantyDays: 7, at: submittedAt }),
      ]);
      r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'job_price');
      assert.equal(r.job_price_minor, JOB);
      assert.equal(r.balance_minor, BALANCE, '₦45,000 job less the ₦5,000 fee is ₦40,000');
      p = await plan(as, buyer, b.id);
      assert.equal(p.next_action.key, 'respond_to_job_price');
      assert.equal(p.next_action.amount_minor, BALANCE);

      await call(as, buyer, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'approve_quote', `approve:${randomUUID()}`, '{}']);
      r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'pay_balance');
      p = await plan(as, buyer, b.id);
      assert.equal(p.next_action.key, 'pay_balance');
      assert.equal(p.next_action.amount_minor, BALANCE);

      await admin.query(`update public.inspection_bookings set state = 'JOB_PAID' where id = $1`, [inspId]);
      r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'service');
      assert.equal(r.status_text, 'paid');

      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'start', `start:${randomUUID()}`, '{}']);
      assert.equal((await bookingFor(admin, inspId)).current_stage, 'service');
      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'complete', `complete:${randomUUID()}`, '{}']);
      r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'done');
      assert.equal(r.status_text, 'completed');

      const all = await keys(admin, b.id);
      assert.equal(new Set(all).size, all.length, 'one row per real event, no duplicates');
      for (const k of [
        'vendor_chosen', 'booking_initialized', 'visit_scheduled', 'inspection_fee_paid', 'vendor_arrived',
        'visit_done', 'job_price_sent', 'job_price_accepted', 'balance_payment_applied', 'job_started', 'job_confirmed_done',
      ]) {
        assert.ok(all.includes(k), `missing event ${k}: ${all.join(', ')}`);
      }
      const order = ['visit_scheduled', 'inspection_fee_paid', 'vendor_arrived', 'job_price_sent', 'job_price_accepted', 'balance_payment_applied', 'job_started', 'job_confirmed_done'];
      const positions = order.map((k) => all.indexOf(k));
      assert.deepEqual([...positions].sort((a, c) => a - c), positions, 'events are in the order they happened');
      const timeline = (await plan(as, buyer, b.id)).timeline;
      assert.equal(timeline.find((e) => e.event_key === 'inspection_fee_paid').amount_minor, FEE);
      assert.equal(timeline.find((e) => e.event_key === 'job_price_sent').amount_minor, JOB);
      assert.equal(timeline.find((e) => e.event_key === 'balance_payment_applied').amount_minor, BALANCE);
    },
  },
  {
    name: 'a buyer who declines after the visit: the booking is cancelled with the fee kept, and a later state change cannot revive it',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const created = await seedRequest(admin, as, buyer);
      const { vendor, quoteId } = await seedInspectionQuote({ admin, as }, created);
      const checkout = (await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [quoteId, `p130b:${quoteId}`])).rows[0].r;
      const inspId = checkout.inspection_booking_id;
      await admin.query(`update public.inspection_bookings set state = 'FEE_PAID', fee_paid_at = timezone('utc', now()) where id = $1`, [inspId]);
      const code = (await admin.query('select check_in_code from public.inspection_bookings where id = $1', [inspId])).rows[0].check_in_code;
      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'arrive', `a:${randomUUID()}`, JSON.stringify({ code })]);
      await call(as, vendor, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [
        inspId, 'submit_quote', `q:${randomUUID()}`, JSON.stringify({ partsMinor: 2000000, labourMinor: 2500000, otherMinor: 0 }),
      ]);
      await call(as, buyer, 'select public.inspection_apply_event($1,$2,$3,$4::jsonb)', [inspId, 'close', `c:${randomUUID()}`, '{}']);
      const r = await bookingFor(admin, inspId);
      assert.equal(r.current_stage, 'cancelled');
      assert.equal(r.status_text, 'cancelled');
      const ev = (await admin.query(`select meta from public.booking_events where booking_id = $1 and event_key = 'job_price_declined'`, [r.id])).rows;
      assert.equal(ev.length, 1);
      assert.equal(ev[0].meta.fee_kept, true);
      await admin.query(`update public.inspection_bookings set state = 'JOB_PAID' where id = $1`, [inspId]);
      assert.equal((await bookingFor(admin, inspId)).current_stage, 'cancelled', 'a cancelled booking stays cancelled');
    },
  },
  {
    name: 'backfill infers stage, fee credit and job price from real data; what cannot be inferred is reported and left alone',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const created = await seedRequest(admin, as, buyer);
      const submittedAt = '2026-12-01T10:00:00.000Z';
      const quoteJson = (total) => JSON.stringify(total == null ? {} : { totalMinor: total, submittedAt });

      await admin.query('alter table public.inspection_bookings disable trigger inspection_bookings_link_booking');
      const rows = {};
      try {
        const add = async (name, { state, quoteId, quote, paid = false, withQuote = true }) => {
          const q = withQuote ? quoteId ?? (await seedInspectionQuote({ admin, as }, created)).quoteId : null;
          const { rows: r } = await admin.query(
            `insert into public.inspection_bookings
               (request_id, buyer_user_id, vendor_profile_id, service_slug, state, fee_minor, quote_id, quote, fee_paid_at)
             values ($1, $2, (select vendor_profile_id from public.quotes where id = $3), 's1', $4, $5, $3, $6::jsonb,
                     case when $7 then timestamptz '2026-12-02T09:00:00Z' end)
             returning id`,
            [created.request_id, buyer, q, state, FEE, quote ?? '{}', paid],
          );
          rows[name] = r[0].id;
        };
        await add('iconberg', { state: 'ACCEPTED' });
        await add('feePaid', { state: 'FEE_PAID', paid: true });
        await add('priced', { state: 'QUOTE_SUBMITTED', paid: true, quote: quoteJson(JOB) });
        await add('declined', { state: 'CLOSED', paid: true, quote: quoteJson(JOB) });
        await add('expired', { state: 'EXPIRED' });
        await add('noQuote', { state: 'ACCEPTED', withQuote: false });
        await add('noPrice', { state: 'QUOTE_SUBMITTED', paid: true, quote: quoteJson(null) });
        await admin.query(
          `insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
           values ($1, 'close-1', 'close', 'QUOTE_SUBMITTED', 'CLOSED')`,
          [rows.declined],
        );
      } finally {
        await admin.query('alter table public.inspection_bookings enable trigger inspection_bookings_link_booking');
      }

      const link = async (id) => (await admin.query('select public.booking_link_inspection($1) as r', [id])).rows[0].r;

      // The Iconberg case: accepted, fee not paid.
      const iconberg = await link(rows.iconberg);
      assert.equal(iconberg.ok, true);
      let b = await bookingFor(admin, rows.iconberg);
      assert.equal(b.current_stage, 'inspection_fee');
      assert.equal(b.credited_fee_minor, 0);
      assert.equal(b.total_minor, 0);
      assert.equal(b.job_price_minor, null);
      assert.equal(b.inspection_policy, null);
      const buyerPlan = await plan(as, buyer, b.id);
      assert.equal(buyerPlan.next_action.key, 'pay_inspection_fee');
      assert.equal(buyerPlan.next_action.amount_minor, FEE, 'fee due, not booked and paid');
      assert.equal(buyerPlan.stages.find((s) => s.key === 'inspection_fee').status, 'current');
      assert.deepEqual(buyerPlan.stages.map((s) => s.key), INSPECTION_PLAN);
      assert.equal((await keys(admin, b.id))[0], 'vendor_chosen', 'the timeline starts with the real choice');

      assert.equal((await link(rows.iconberg)).idempotent, true);
      assert.equal((await admin.query('select count(*)::int as n from public.bookings where inspection_booking_id = $1', [rows.iconberg])).rows[0].n, 1);

      // Fee paid, visit not done.
      await link(rows.feePaid);
      b = await bookingFor(admin, rows.feePaid);
      assert.equal(b.current_stage, 'visit');
      assert.equal(b.credited_fee_minor, FEE);
      assert.equal(new Date(b.stage_timestamps.visit).toISOString(), '2026-12-02T09:00:00.000Z', 'the real payment time is kept');

      // Job price sent.
      await link(rows.priced);
      b = await bookingFor(admin, rows.priced);
      assert.equal(b.current_stage, 'job_price');
      assert.equal(b.job_price_minor, JOB);
      assert.equal(b.balance_minor, BALANCE);
      const sent = (await admin.query(`select amount_minor, created_at from public.booking_events where booking_id = $1 and event_key = 'job_price_sent'`, [b.id])).rows[0];
      assert.equal(sent.amount_minor, JOB);
      assert.equal(new Date(sent.created_at).toISOString(), submittedAt, 'events keep the time the old data recorded');

      // Closed after the job price: the buyer declined and the fee stays.
      await link(rows.declined);
      b = await bookingFor(admin, rows.declined);
      assert.equal(b.current_stage, 'cancelled');
      assert.ok((await keys(admin, b.id)).includes('job_price_declined'));

      await link(rows.expired);
      assert.equal((await bookingFor(admin, rows.expired)).current_stage, 'expired');

      // Cannot be inferred: reported, no booking invented.
      const noQuote = await link(rows.noQuote);
      assert.equal(noQuote.ok, false);
      assert.equal(noQuote.reason, 'no_quote_link');
      assert.equal(await bookingFor(admin, rows.noQuote), undefined);
      assert.deepEqual(await reportReasons(admin, rows.noQuote), ['no_quote_link']);

      const noPrice = await link(rows.noPrice);
      assert.equal(noPrice.reason, 'job_price_missing');
      assert.equal(await bookingFor(admin, rows.noPrice), undefined);
      assert.deepEqual(await reportReasons(admin, rows.noPrice), ['job_price_missing']);
      assert.deepEqual(await reportReasons(admin, rows.iconberg), [], 'inferred rows are not reported');

      // The report is for admins only.
      const stranger = await newBuyer(admin);
      const asAdmin = await createAdmin(admin, 'admin_super');
      const seen = async (who) => (await call(as, who, 'select count(*)::int as n from public.booking_migration_report')).rows[0].n;
      assert.equal(await seen(stranger), 0);
      assert.ok((await seen(asAdmin)) >= 2);
      await assert.rejects(() => as({ role: 'anon' }, (c) => c.query('select * from public.booking_migration_report')), /permission denied/);
    },
  },
  {
    name: 'Payment Due is recorded once per booking, however many times the fee is started',
    async run({ admin }) {
      const req = (await admin.query(
        `select id from public.requests limit 1`)).rows[0];
      if (!req) return;
      const key = randomUUID();
      for (let i = 0; i < 3; i += 1) {
        await admin.query(
          `select public.request_record_event($1, 'payment_due', 'app', null, jsonb_build_object('inspectionBookingId', $2::text))`,
          [req.id, key],
        );
      }
      const n = (await admin.query(
        `select count(*)::int n from public.request_events where request_id = $1 and kind = 'payment_due' and data->>'inspectionBookingId' = $2`,
        [req.id, key])).rows[0].n;
      assert.equal(n, 1);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      // Scenarios sort as text, so 101 runs before 53, which assumes no published catalog.
      await admin.query("delete from public.catalog_versions where change_note = 'p130b'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p130b-%'");
    },
  },
];
