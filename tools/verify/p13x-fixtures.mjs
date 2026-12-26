/**
 * Shared fixtures for the Prompt 131 and 132 scenarios (not a scenario itself).
 * Real database, real functions: a buyer, a request with its own catalog service,
 * vendors with real quotes, and sandbox payments confirmed through the same
 * function the webhook and the return-page verify both call.
 */
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from './helpers.mjs';

export const FEE = 500000; // ₦5,000 in kobo
export const JOB = 4500000; // ₦45,000
export const BALANCE = JOB - FEE; // ₦40,000
export const FIXED_18K = 1800000;

export const FIXED_PLAN = ['request_sent', 'quotes', 'vendor_chosen', 'pay', 'service', 'done'];
export const INSPECTION_PLAN = [
  'request_sent', 'quotes', 'vendor_chosen',
  'inspection_fee', 'visit', 'job_price', 'pay_balance', 'service', 'done',
];

export const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

export async function newBuyer(admin) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p13x.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P13x Buyer', $2) on conflict (id) do nothing`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

/** A buyer with a request for one fresh catalog service, and the inspection policy set on it. */
export async function makeWorld({ admin, as }, { policy = 'optional', min, max, budgetMax = 6000000 } = {}) {
  const buyer = await newBuyer(admin);
  const ops = await createAdmin(admin, 'admin_operations');
  const tag = randomUUID().slice(0, 6);
  const cat = `p13x-${tag}`;
  const svc = `s-${tag}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify({
      category_slug: cat,
      category_name: `Category ${cat}`,
      type_label: 'Type',
      status: 'live',
      types: [{ slug: 't1', name: 'Type one' }],
      services: [{ slug: svc, name: 'Service one', type_slugs: ['t1'] }],
    }),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p13x') as r");
  const created = (
    await call(as, buyer, 'select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res', [
      cat,
      'lagos:lekki',
      JSON.stringify({
        title: 'AC servicing',
        involvement: 'relay',
        structured: { typeSlug: 't1', items: [{ serviceSlug: svc, quantity: 1, attributes: {} }] },
      }),
      4000000,
      budgetMax,
    ])
  ).rows[0].res;
  const world = { buyer, ops, cat, svc, created, policy };
  await setPolicy({ admin, as }, world, policy, { min, max });
  return world;
}

export async function setPolicy({ as }, world, policy, { min, max, def } = {}) {
  await call(
    as,
    world.ops,
    'select public.admin_set_inspection_policy($1, $2, $3, $4, $5, $6, null)',
    [world.cat, world.svc, policy, min ?? null, max ?? null, def ?? null],
  );
}

export async function seedLead(admin, { mission_id, request_id }, vendorProfileId) {
  const { rows } = await admin.query(
    `insert into public.vendor_leads
       (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"P13x"}'::jsonb, timezone('utc', now()) + interval '24 hours')
     returning id`,
    [mission_id, request_id, vendorProfileId, `lead:p13x:${randomUUID().slice(0, 8)}`],
  );
  return rows[0].id;
}

/**
 * A new vendor sends a quote. type 'inspection' sends kind inspection_offer (the fee),
 * type 'fixed' sends kind custom (the job price).
 */
export async function addQuote({ admin, as }, world, { type, amount, breakdown = {} }) {
  const vendor = await createVendor(admin, as, { status: 'approved' });
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P13x Vendor', $2) on conflict (id) do nothing`,
    [vendor.userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await call(as, world.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
    vendor.profileId,
    `RS_p13x_${randomUUID().slice(0, 6)}`,
  ]);
  const leadId = await seedLead(admin, world.created, vendor.profileId);
  const kind = type === 'inspection' ? 'inspection_offer' : 'custom';
  const r = (
    await call(
      as,
      vendor,
      `select public.vendor_send_quote($1, $2, $3, $4::jsonb, 'P13x', null, 48, 'app') as r`,
      [leadId, kind, amount, JSON.stringify(type === 'inspection' ? { slotLabel: 'Sat 9am', ...breakdown } : breakdown)],
    )
  ).rows[0].r;
  return { vendor, quoteId: r.quote_id, leadId };
}

/** The buyer chooses a quote. Returns the booking row. */
export async function choose({ admin, as }, world, quote) {
  const res = (await call(as, world.buyer, 'select public.buyer_accept_quote($1) as r', [quote.quoteId])).rows[0].r;
  const booking = (
    await admin.query(
      `select * from public.bookings
        where id = $1 or ($2::uuid is not null and inspection_booking_id = $2)`,
      [res.booking_id ?? null, res.inspection_booking_id ?? null],
    )
  ).rows[0];
  return { ...res, bookingId: booking.id, booking };
}

export const booking = async (admin, id) =>
  (await admin.query('select *, status::text as status_text from public.bookings where id = $1', [id])).rows[0];

export const plan = async (as, who, bookingId) =>
  (await call(as, who, 'select public.get_booking_plan($1) as p', [bookingId])).rows[0].p;

export const eventKeys = async (admin, bookingId) =>
  (await admin.query('select event_key from public.booking_events where booking_id = $1 order by created_at, id', [bookingId]))
    .rows.map((r) => r.event_key);

/** Creates the stage payment as the buyer and confirms it the way the webhook and the verify page do. */
export async function pay({ admin, as }, buyer, bookingId, purpose, { confirm = true, key } = {}) {
  const created = (
    await call(as, buyer, 'select public.create_booking_payment($1, $2, $3) as r', [bookingId, purpose, key ?? null])
  ).rows[0].r;
  let confirmed = null;
  if (confirm) {
    confirmed = (
      await admin.query('select public.service_confirm_payment_verified($1, $2, $3) as r', [
        created.payment_id,
        `ref-${randomUUID().slice(0, 8)}`,
        `evt-${randomUUID()}`,
      ])
    ).rows[0].r;
  }
  return { ...created, confirmed };
}

export const ledger = async (admin, paymentId) =>
  (await admin.query(
    `select account, direction, debit_minor, credit_minor, memo_code, entry_group_id
       from public.ledger_entries where payment_id = $1 and refund_id is null order by created_at, id`,
    [paymentId],
  )).rows;

export const sumBy = (rows, account, field) =>
  rows.filter((r) => r.account === account).reduce((n, r) => n + Number(r[field] ?? 0), 0);

export const notificationsFor = async (admin, userId, eventType) =>
  (await admin.query('select * from public.notifications where user_id = $1 and event_type = $2', [String(userId), eventType])).rows;

/** The booking after the vendor says the visit is done. */
export async function visitDone({ admin, as }, vendor, bookingId) {
  // Visit done needs a check-in with the buyer's code; the check-in itself is tested in 108, 118 and 132.
  await admin.query(
    "update public.bookings set arrived_at = coalesce(arrived_at, timezone('utc', now())), arrival_proof = 'code' where id = $1",
    [bookingId],
  );
  const b = await booking(admin, bookingId);
  return (await call(as, vendor, 'select public.booking_vendor_mark_visit_done($1, $2) as r', [bookingId, b.state_version])).rows[0].r;
}

export async function sendJobPrice({ admin, as }, vendor, bookingId, amount) {
  const b = await booking(admin, bookingId);
  return (
    await call(as, vendor, 'select public.booking_vendor_send_job_price($1, $2, $3, true, false, $4) as r', [
      bookingId, b.state_version, amount, 'All parts included',
    ])
  ).rows[0].r;
}

export async function acceptJobPrice({ admin, as }, buyer, bookingId) {
  const b = await booking(admin, bookingId);
  return (await call(as, buyer, 'select public.booking_buyer_accept_job_price($1, $2) as r', [bookingId, b.state_version])).rows[0].r;
}

/** An inspection-first booking all the way to the visit stage, fee paid. */
export async function inspectionBookingWithFeePaid(ctx, world, { fee = FEE, vendorQuote } = {}) {
  const quote = vendorQuote ?? (await addQuote(ctx, world, { type: 'inspection', amount: fee }));
  const chosen = await choose(ctx, world, quote);
  const feePayment = await pay(ctx, world.buyer, chosen.bookingId, 'inspection_fee');
  return { quote, vendor: quote.vendor, bookingId: chosen.bookingId, feePayment };
}

/** A fixed-price booking paid and in service. */
export async function fixedBookingInService(ctx, world, amount = JOB) {
  const quote = await addQuote(ctx, world, { type: 'fixed', amount });
  const chosen = await choose(ctx, world, quote);
  const payment = await pay(ctx, world.buyer, chosen.bookingId, 'service_payment');
  return { quote, vendor: quote.vendor, bookingId: chosen.bookingId, payment };
}

/**
 * Scenarios share one database, and some leave a catalog of made-up categories published. A scenario that
 * books a real service calls this first, so the catalog check is as it was before any test published.
 */
export async function clearTestCatalog(admin) {
  await admin.query("delete from public.catalog_versions where change_note in ('p144 moderator', 'p13x', 'p130b')");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%' or category_slug like 'p13x-%' or category_slug like 'p130b-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%' or category_slug like 'p13x-%'");
}
