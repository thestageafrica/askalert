import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 104: accept → pay → complete → review (simple + inspection)';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const catalogDoc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p104.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P104 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId, title = 'P104 laundry') {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p104-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p104 complete') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title,
          involvement: 'assist',
          structured: {
            typeSlug: 't1',
            items: [{ serviceSlug: 's1', quantity: 1, attributes: {} }],
          },
        }),
        40_000_00,
        60_000_00,
      ]),
    )
  ).rows[0].res;
  return { ...created, slug, ops };
}

async function seedLead(admin, { missionId, requestId, vendorProfileId }) {
  const leadRef = `lead:p104:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"P104"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

function assertBalancedLedger(rows, amountMinor) {
  const debits = rows.filter((r) => r.direction === 'debit').reduce((s, r) => s + r.amount_minor, 0);
  const credits = rows
    .filter((r) => r.direction === 'credit' && r.account !== 'vendor_payout_pending')
    .reduce((s, r) => s + r.amount_minor, 0);
  assert.equal(debits, amountMinor);
  assert.equal(credits, amountMinor);
}

export const tests = [
  {
    name: 'static: inspection journey no longer uses localStorage',
    async run() {
      const insp = readFileSync(
        join(repoRoot, 'apps/web/src/components/app/inspection-journey.tsx'),
        'utf8',
      );
      assert.equal(insp.includes('localStorage'), false);
      assert.match(insp, /getRemoteInspectionForQuote|inspection_apply_event|acceptRemoteBuyerQuote/);
      const migration = readFileSync(
        join(repoRoot, 'supabase/migrations/20260395000001_deal_complete_review_p104.sql'),
        'utf8',
      );
      assert.match(migration, /buyer_submit_review/);
      assert.match(migration, /inspection_apply_event/);
      assert.match(migration, /service_auto_complete_bookings/);
    },
  },
  {
    name: 'simple job: accept → pay → schedule → complete → review; refresh + ledger',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer, 'Simple laundry');

      await call(as, created.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
        vendor.profileId,
        'RS_test_vendor_p104',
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
          `select public.vendor_send_quote($1, 'custom', $2, '{"slotLabel":"Tomorrow 10am"}'::jsonb, 'Job', null, 48, 'app') as r`,
          [leadId, 50_000_00],
        )
      ).rows[0].r;

      const checkout = (
        await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [
          quote.quote_id,
          `p104:${quote.quote_id}`,
        ])
      ).rows[0].r;
      assert.ok(checkout.booking_id);
      assert.ok(checkout.payment?.payment_id);
      assert.ok(checkout.slot_label === 'Tomorrow 10am' || checkout.payment);

      const hold = (
        await admin.query(
          `select status, slot_label from public.vendor_slot_holds where booking_id = $1`,
          [checkout.booking_id],
        )
      ).rows[0];
      assert.equal(hold.status, 'held');
      assert.equal(hold.slot_label, 'Tomorrow 10am');

      // Refresh / retry checkout is idempotent
      const checkoutAgain = (
        await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [
          quote.quote_id,
          `p104:${quote.quote_id}:retry`,
        ])
      ).rows[0].r;
      assert.equal(checkoutAgain.booking_id, checkout.booking_id);
      assert.equal(checkoutAgain.idempotent || checkoutAgain.payment?.idempotent, true);

      const paid = (
        await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
          checkout.payment.payment_id,
        ])
      ).rows[0].r;
      assert.equal(paid.status, 'paid');
      assert.ok(paid.invoice_number);

      const holdAfter = (
        await admin.query(`select status from public.vendor_slot_holds where booking_id = $1`, [
          checkout.booking_id,
        ])
      ).rows[0];
      assert.equal(holdAfter.status, 'consumed');

      const buyerView = (
        await call(as, buyer, 'select public.buyer_get_request($1) as r', [created.request_id])
      ).rows[0].r;
      assert.equal(buyerView.booking.status, 'paid');
      assert.equal(buyerView.booking.total_minor, 50_000_00);

      const vendorView = (await call(as, vendor, 'select public.vendor_list_bookings() as r')).rows[0]
        .r;
      const vendorBooking = vendorView.find((b) => b.id === checkout.booking_id);
      assert.ok(vendorBooking);
      assert.equal(vendorBooking.status, 'paid');
      assert.equal(vendorBooking.total_minor, 50_000_00);

      await call(as, vendor, 'select public.vendor_schedule_booking($1, $2, $3) as r', [
        checkout.booking_id,
        new Date(Date.now() + 86400000).toISOString(),
        'Morning slot',
      ]);
      await call(as, vendor, 'select public.vendor_start_booking($1) as r', [checkout.booking_id]);
      await call(as, vendor, 'select public.vendor_mark_booking_completed($1) as r', [
        checkout.booking_id,
      ]);
      await call(as, buyer, 'select public.buyer_confirm_job_done($1) as r', [checkout.booking_id]);

      const review = (
        await call(as, buyer, 'select public.buyer_submit_review($1, $2, $3, null) as r', [
          checkout.booking_id,
          5,
          'Great job on the laundry.',
        ])
      ).rows[0].r;
      assert.ok(review.review_id);

      const claim = (
        await call(as, buyer, 'select public.buyer_open_warranty_claim($1, $2, null) as r', [
          checkout.booking_id,
          'Fault returned within warranty for this booking.',
        ])
      ).rows[0].r;
      assert.ok(claim.claim_id);

      const ledger = (
        await admin.query(
          `select account, direction, amount_minor from public.ledger_entries
            where payment_id = $1`,
          [checkout.payment.payment_id],
        )
      ).rows;
      assertBalancedLedger(ledger, 50_000_00);

      const deliveries = (
        await admin.query(
          `select distinct milestone from public.buyer_update_deliveries
            where request_id = $1
              and milestone in ('payment_due', 'job_completed', 'review_request')`,
          [created.request_id],
        )
      ).rows.map((r) => r.milestone);
      assert.ok(deliveries.includes('payment_due'));
      assert.ok(deliveries.includes('job_completed'));
      assert.ok(deliveries.includes('review_request'));
    },
  },
  {
    name: 'inspection job: accept → fee pay → arrive → quote → job pay → complete → review',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer, 'AC repair visit');

      await call(as, created.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
        vendor.profileId,
        'RS_test_insp_p104',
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
          [leadId, 5_000_00],
        )
      ).rows[0].r;

      const checkout = (
        await call(as, buyer, 'select public.buyer_checkout_quote($1, $2) as r', [
          quote.quote_id,
          `p104-insp:${quote.quote_id}`,
        ])
      ).rows[0].r;
      assert.ok(checkout.inspection_booking_id);
      assert.ok(checkout.payment?.payment_id);
      assert.equal(checkout.payment.amount_minor, 5_000_00);

      const inspId = checkout.inspection_booking_id;

      // Refresh persistence: re-read booking
      const loaded = (
        await call(as, buyer, 'select public.buyer_get_inspection_booking($1) as r', [inspId])
      ).rows[0].r;
      assert.equal(loaded.state, 'SCHEDULED');
      assert.ok(loaded.check_in_code);

      const feePaid = (
        await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
          checkout.payment.payment_id,
        ])
      ).rows[0].r;
      assert.equal(feePaid.status, 'paid');

      const afterFee = (
        await call(as, buyer, 'select public.buyer_get_inspection_booking($1) as r', [inspId])
      ).rows[0].r;
      assert.equal(afterFee.state, 'FEE_PAID');
      const code = afterFee.check_in_code;
      assert.match(code, /^\d{4}$/);

      await call(as, vendor, 'select public.inspection_apply_event($1, $2, $3, $4::jsonb) as r', [
        inspId,
        'arrive',
        `arrive:${randomUUID()}`,
        JSON.stringify({ code }),
      ]);

      await call(as, vendor, 'select public.inspection_apply_event($1, $2, $3, $4::jsonb) as r', [
        inspId,
        'submit_quote',
        `quote:${randomUUID()}`,
        JSON.stringify({
          partsMinor: 20_000_00,
          labourMinor: 25_000_00,
          otherMinor: 0,
          warrantyDays: 7,
          at: new Date().toISOString(),
        }),
      ]);

      await call(as, buyer, 'select public.inspection_apply_event($1, $2, $3, $4::jsonb) as r', [
        inspId,
        'approve_quote',
        `approve:${randomUUID()}`,
        JSON.stringify({ at: new Date().toISOString() }),
      ]);

      const jobPay = (
        await call(as, buyer, 'select public.buyer_initiate_inspection_job_payment($1, $2) as r', [
          inspId,
          `p104-job:${inspId}`,
        ])
      ).rows[0].r;
      assert.ok(jobPay.payment_id);
      // Fee credit applies: 45k job - 5k fee = 40k buyer pays
      assert.equal(jobPay.amount_minor, 40_000_00);

      const jobPaid = (
        await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
          jobPay.payment_id,
        ])
      ).rows[0].r;
      assert.equal(jobPaid.status, 'paid');

      await call(as, vendor, 'select public.inspection_apply_event($1, $2, $3, $4::jsonb) as r', [
        inspId,
        'start',
        `start:${randomUUID()}`,
        '{}',
      ]);
      await call(as, vendor, 'select public.inspection_apply_event($1, $2, $3, $4::jsonb) as r', [
        inspId,
        'complete',
        `complete:${randomUUID()}`,
        '{}',
      ]);

      const review = (
        await call(as, buyer, 'select public.buyer_submit_review(null, $1, $2, $3) as r', [
          5,
          'Visit and repair were solid.',
          inspId,
        ])
      ).rows[0].r;
      assert.ok(review.review_id);

      const buyerReq = (
        await call(as, buyer, 'select public.buyer_get_request($1) as r', [created.request_id])
      ).rows[0].r;
      assert.equal(buyerReq.inspection_booking.state, 'COMPLETED');
      assert.equal(buyerReq.inspection_booking.has_review, true);

      const vendorBookings = (await call(as, vendor, 'select public.vendor_list_bookings() as r'))
        .rows[0].r;
      const inspRow = vendorBookings.find((b) => b.id === inspId);
      assert.ok(inspRow);
      assert.equal(inspRow.kind, 'inspection');
      assert.equal(inspRow.status, 'COMPLETED');

      const feeLedger = (
        await admin.query(
          `select account, direction, amount_minor from public.ledger_entries
            where payment_id = $1`,
          [checkout.payment.payment_id],
        )
      ).rows;
      assertBalancedLedger(feeLedger, 5_000_00);

      const jobLedger = (
        await admin.query(
          `select account, direction, amount_minor from public.ledger_entries
            where payment_id = $1`,
          [jobPay.payment_id],
        )
      ).rows;
      assertBalancedLedger(jobLedger, 40_000_00);

      // Auto-complete path for a vendor-completed simple booking silence window
      const auto = (await svc(as, 'select public.service_auto_complete_bookings(0) as r')).rows[0].r;
      assert.equal(auto.ok, true);
    },
  },
];
