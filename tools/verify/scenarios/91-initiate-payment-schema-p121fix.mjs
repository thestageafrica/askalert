/**
 * Scenario 91 — initiate-payment schema & grants (P121 fix)
 *
 * Tests:
 *   - service_role can SELECT all columns that initiate-payment needs from
 *     public.payments (catches missing GRANT or wrong column names)
 *   - buyer_initiate_plan_payment RPC inserts a row for every supported purpose
 *     and that row is readable by service_role with every column present
 *   - ownership check: a different buyer's payment returns no row via RLS
 *   - service_set_payment_checkout_url updates provider and checkout_url
 *
 * Root cause this guards against: payments table had RLS enabled but no GRANT
 * SELECT/INSERT/UPDATE to service_role, so the edge-function service-role client
 * silently failed with a PostgREST 403/42501 that surfaced as payment_not_found.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';

export const title = 'P121fix: initiate-payment — service_role grant + schema column check';

// Columns the edge function selects via SELECT *; must all exist on the table.
const REQUIRED_COLUMNS = [
  'id', 'booking_id', 'inspection_booking_id', 'buyer_user_id', 'vendor_profile_id',
  'provider', 'provider_ref', 'purpose', 'amount_minor', 'currency', 'status',
  'receipt_number', 'description', 'meta', 'paid_at', 'created_at', 'updated_at',
  'mode', 'tx_ref', 'idempotency_key', 'split', 'checkout_url', 'verified_at', 'failed_reason',
];

async function newBuyer(admin, tag) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p91.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, $2, $3) on conflict (id) do nothing`,
    [id, `buyer-${tag}`, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

export const tests = [
  {
    name: 'service_role: payments table is selectable (GRANT check)',
    async run({ as }) {
      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(`select count(*) from public.payments`),
      );
      // Just needs to not throw — proves the GRANT exists.
      assert.ok(rows, 'service_role must be able to SELECT from public.payments');
    },
  },

  {
    name: 'service_role: all required columns exist on public.payments',
    async run({ as }) {
      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(`
          select column_name
          from information_schema.columns
          where table_schema = 'public' and table_name = 'payments'
        `),
      );
      const present = new Set(rows.map((r) => r.column_name));
      for (const col of REQUIRED_COLUMNS) {
        assert.ok(present.has(col), `payments.${col} must exist (required by initiate-payment)`);
      }
    },
  },

  {
    name: 'buyer_initiate_plan_payment: buyer_starter row readable by service_role',
    async run({ as }) {
      const admin = await createAdmin(as);
      const buyerId = await newBuyer(admin, 'starter');

      // Create a plan payment via the same RPC the UI calls.
      const { rows: rpc } = await as({ role: 'authenticated', sub: buyerId }, (c) =>
        c.query(`select * from buyer_initiate_plan_payment('buyer_starter', 'NGN')`),
      );
      assert.ok(rpc.length > 0, 'buyer_initiate_plan_payment must return a row');
      const paymentId = rpc[0].payment_id ?? rpc[0].id;
      assert.ok(paymentId, 'RPC must return payment_id');

      // Service role SELECT * — this is exactly what initiate-payment does.
      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(`select * from public.payments where id = $1`, [paymentId]),
      );
      assert.equal(rows.length, 1, 'service_role must find the payment row');

      const pay = rows[0];
      assert.equal(pay.buyer_user_id, buyerId, 'buyer_user_id must match caller');
      assert.equal(pay.purpose, 'buyer_starter', 'purpose must be buyer_starter');
      assert.ok(pay.amount_minor > 0, 'amount_minor must be positive kobo integer');
      assert.equal(pay.status, 'pending', 'status must be pending');
      assert.equal(pay.currency, 'NGN', 'currency must be NGN');
      assert.ok(pay.tx_ref, 'tx_ref must be set by RPC');

      // All columns must be present (not undefined).
      for (const col of REQUIRED_COLUMNS) {
        assert.notEqual(pay[col], undefined, `column ${col} must be in SELECT * result`);
      }
    },
  },

  {
    name: 'buyer_initiate_plan_payment: vendor_pro row readable by service_role',
    async run({ as }) {
      const admin = await createAdmin(as);
      const buyerId = await newBuyer(admin, 'vendor-pro');

      const { rows: rpc } = await as({ role: 'authenticated', sub: buyerId }, (c) =>
        c.query(`select * from buyer_initiate_plan_payment('vendor_pro', 'NGN')`),
      );
      const paymentId = rpc[0]?.payment_id ?? rpc[0]?.id;
      assert.ok(paymentId, 'buyer_initiate_plan_payment(vendor_pro) must return payment_id');

      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(`select * from public.payments where id = $1`, [paymentId]),
      );
      assert.equal(rows.length, 1, 'service_role must read vendor_pro payment');
      assert.equal(rows[0].purpose, 'vendor_pro');
    },
  },

  {
    name: 'ownership mismatch: different buyer cannot read payment via RLS',
    async run({ as }) {
      const admin = await createAdmin(as);
      const owner = await newBuyer(admin, 'owner');
      const other = await newBuyer(admin, 'other');

      const { rows: rpc } = await as({ role: 'authenticated', sub: owner }, (c) =>
        c.query(`select * from buyer_initiate_plan_payment('buyer_starter', 'NGN')`),
      );
      const paymentId = rpc[0]?.payment_id ?? rpc[0]?.id;

      // The other buyer reads with their authenticated role — RLS must block it.
      const { rows } = await as({ role: 'authenticated', sub: other }, (c) =>
        c.query(`select id from public.payments where id = $1`, [paymentId]),
      );
      assert.equal(rows.length, 0, 'RLS must hide another buyer\'s payment row');
    },
  },

  {
    name: 'service_set_payment_checkout_url: updates provider and checkout_url',
    async run({ as }) {
      const admin = await createAdmin(as);
      const buyerId = await newBuyer(admin, 'checkout-url');

      const { rows: rpc } = await as({ role: 'authenticated', sub: buyerId }, (c) =>
        c.query(`select * from buyer_initiate_plan_payment('buyer_starter', 'NGN')`),
      );
      const paymentId = rpc[0]?.payment_id ?? rpc[0]?.id;

      const fakeUrl = `https://checkout.flutterwave.com/v3/hosted/pay/test-${Date.now()}`;
      await as({ role: 'service_role' }, (c) =>
        c.query(
          `select service_set_payment_checkout_url($1, $2, 'flutterwave')`,
          [paymentId, fakeUrl],
        ),
      );

      const { rows } = await as({ role: 'service_role' }, (c) =>
        c.query(`select checkout_url, provider from public.payments where id = $1`, [paymentId]),
      );
      assert.equal(rows[0].checkout_url, fakeUrl, 'checkout_url must be stored');
      assert.equal(rows[0].provider, 'flutterwave', 'provider must be updated from sandbox');
    },
  },
];
