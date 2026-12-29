import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 88: DIRECT_SPLIT sandbox pay, idempotent webhook, payout, claim';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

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
    `${userId}@p88.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164) values ($1, 'P88 Buyer', $2)
     on conflict (id) do nothing`,
    [userId, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return userId;
}

async function seedRequest(admin, as, buyerUserId) {
  const ops = await createAdmin(admin, 'admin_operations');
  const slug = `p88-${randomUUID().slice(0, 6)}`;
  await call(as, ops, 'select public.admin_catalog_save_draft($1::jsonb)', [
    JSON.stringify(catalogDoc(slug)),
  ]);
  await call(as, ops, "select public.admin_catalog_publish('p88 money') as r");
  const created = (
    await as({ role: 'authenticated', sub: buyerUserId }, (c) =>
      c.query(`select public.buyer_create_request($1, $2, $3::jsonb, $4, $5) as res`, [
        slug,
        'lagos:lekki',
        JSON.stringify({
          title: 'Paid laundry',
          involvement: 'relay',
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
  const leadRef = `lead:p88:${randomUUID().slice(0, 8)}`;
  const { rows } = await admin.query(
    `insert into public.vendor_leads
      (mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at)
     values ($1, $2, $3, null, $4, 'sent', '{"summary":"Money"}'::jsonb,
             timezone('utc', now()) + interval '24 hours')
     returning id`,
    [missionId, requestId, vendorProfileId, leadRef],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: 'sandbox checkout pays booking once; webhook idempotent; payout + claim resolve',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });
      const created = await seedRequest(admin, as, buyer);

      await call(as, created.ops, 'select public.admin_set_vendor_subaccount($1, $2) as r', [
        vendor.profileId,
        'RS_test_vendor_p88',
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
          `select public.vendor_send_quote($1, 'custom', $2, '{}'::jsonb, 'Job', null, 48, 'app') as r`,
          [leadId, 50_000_00],
        )
      ).rows[0].r;
      assert.ok(quote.quote_id);

      // Migration 122: the public Book route now makes a full invoice (scenario 171). This test is about the
      // Prompt 88 money lifecycle, which still runs for open payments from the old route, so it starts that
      // route directly: accept the quote, then the kept legacy function (service role, as the buyer).
      const accepted = (await call(as, buyer, 'select public.buyer_accept_quote($1) as r', [quote.quote_id])).rows[0].r;
      const legacy = (
        await as({ role: 'service_role', sub: buyer }, (c) =>
          c.query('select public.buyer_initiate_booking_payment_legacy($1, $2) as r', [accepted.booking_id, `p88:${quote.quote_id}`]),
        )
      ).rows[0].r;
      const checkout = { booking_id: accepted.booking_id, payment: legacy };
      assert.ok(checkout.booking_id);
      assert.ok(checkout.payment?.payment_id);
      assert.equal(checkout.payment.sandbox, true);
      assert.equal(checkout.payment.split.vendorShareMinor, 45_000_00);
      assert.equal(checkout.payment.split.commissionMinor, 5_000_00);

      const bookingBefore = (
        await admin.query(`select status from public.bookings where id = $1`, [
          checkout.booking_id,
        ])
      ).rows[0].status;
      assert.equal(bookingBefore, 'awaiting_payment');

      const paid = (
        await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
          checkout.payment.payment_id,
        ])
      ).rows[0].r;
      assert.equal(paid.status, 'paid');
      assert.ok(paid.payout_id);
      assert.ok(paid.invoice_number);

      const bookingAfter = (
        await admin.query(`select status from public.bookings where id = $1`, [
          checkout.booking_id,
        ])
      ).rows[0].status;
      assert.equal(bookingAfter, 'paid');

      // Refresh / double complete is idempotent
      const again = (
        await call(as, buyer, 'select public.buyer_sandbox_complete_payment($1) as r', [
          checkout.payment.payment_id,
        ])
      ).rows[0].r;
      assert.equal(again.idempotent, true);

      // Webhook-style apply with same event id is idempotent
      const txRef = (
        await admin.query(`select tx_ref from public.payments where id = $1`, [
          checkout.payment.payment_id,
        ])
      ).rows[0].tx_ref;
      const flw1 = (
        await admin.query(
          `select public.service_apply_flutterwave_charge($1, $2, $3, $4, 'NGN', 'successful', null) as r`,
          [txRef, 'flw_1', 'evt_p88_1', 50_000_00],
        )
      ).rows[0].r;
      assert.equal(flw1.ok, true);
      const flw2 = (
        await admin.query(
          `select public.service_apply_flutterwave_charge($1, $2, $3, $4, 'NGN', 'successful', null) as r`,
          [txRef, 'flw_1', 'evt_p88_1', 50_000_00],
        )
      ).rows[0].r;
      assert.equal(flw2.idempotent, true);

      const ledger = (
        await admin.query(
          `select account, direction, amount_minor from public.ledger_entries
            where payment_id = $1 order by account`,
          [checkout.payment.payment_id],
        )
      ).rows;
      const debits = ledger
        .filter((r) => r.direction === 'debit')
        .reduce((s, r) => s + r.amount_minor, 0);
      const credits = ledger
        .filter((r) => r.direction === 'credit')
        .reduce((s, r) => s + r.amount_minor, 0);
      // buyer debit + commission/vendor/payout credits — payout pending is extra credit memo
      assert.ok(debits >= 50_000_00);
      assert.ok(credits >= 50_000_00);

      const payout = (
        await admin.query(`select amount_minor, status from public.payouts where id = $1`, [
          paid.payout_id,
        ])
      ).rows[0];
      assert.equal(payout.amount_minor, 45_000_00);
      assert.equal(payout.status, 'pending');

      await call(as, vendor, 'select public.vendor_mark_booking_completed($1) as r', [
        checkout.booking_id,
      ]);
      const completed = (
        await admin.query(
          `select status, warranty_ends_at is not null as has_warranty
             from public.bookings where id = $1`,
          [checkout.booking_id],
        )
      ).rows[0];
      assert.equal(completed.status, 'completed');
      assert.equal(completed.has_warranty, true);

      const claim = (
        await call(
          as,
          buyer,
          `insert into public.claims
             (booking_id, buyer_user_id, vendor_profile_id, kind, summary)
           values ($1, $2, $3, 'quality', 'Job quality was not as agreed for this booking.')
           returning id`,
          [checkout.booking_id, buyer, vendor.profileId],
        )
      ).rows[0].id;

      const resolved = (
        await call(as, created.ops, 'select public.admin_resolve_claim($1, $2, $3, $4) as r', [
          claim,
          'goodwill_credit',
          'Goodwill for delay',
          5_000_00,
        ])
      ).rows[0].r;
      assert.equal(resolved.ok, true);
      assert.ok(resolved.refund_id);

      const paymentsList = (
        await call(as, created.ops, 'select public.admin_list_payments(null, 20, 0) as r')
      ).rows[0].r;
      assert.ok(paymentsList.total >= 1);

      // Split maths helper
      const split = (
        await admin.query(
          `select public.money_direct_split(10000, 10, 0, 'platform') as r`,
        )
      ).rows[0].r;
      assert.equal(split.commissionMinor, 1000);
      assert.equal(split.vendorShareMinor, 9000);
    },
  },
];
