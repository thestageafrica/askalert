/**
 * Scenario 96: Payment reconcile state machine
 *
 * Tests the close_stale_payment_attempt function and the get_payment_invoice
 * attempt_created_at field that drive the checkout page's two-state processing UI.
 *
 * Tests:
 *   1. get_payment_invoice returns attempt_created_at field
 *   2. close_stale_payment_attempt closes open attempts and returns to pending_payment
 *   3. close_stale_payment_attempt is idempotent (already-pending_payment not affected)
 *   4. close_stale_payment_attempt ignores non-open attempts
 *   5. service_reconcile_stuck_payments now returns 'processing' status invoices
 *   6. close_stale_payment_attempt with custom reason preserved
 *   7. payment_attempts gets new service_role grant (delete also allowed)
 *   8. No overloaded function signatures for payment functions
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

const call = (as, userId, sql, params = []) =>
  as(signedIn(userId), (c) => c.query(sql, params));

export const title = 'Payment reconcile: state machine, close_stale_attempt, overload check';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p96.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P96 Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

async function insertPayment(admin, buyerId, payNumber, status = 'pending_payment') {
  const { rows } = await admin.query(
    `insert into public.payments (
       buyer_user_id, provider, purpose, amount_minor, currency,
       status, description, pay_number, breakdown_snapshot,
       expires_at, net_minor, gross_minor, vat_minor
     ) values ($1, 'flutterwave', 'buyer_starter', 322500, 'NGN',
       $2, 'Buyer Starter pass',
       $3,
       '{"purpose":"buyer_starter","total_minor":322500,"vat_enabled":true}'::jsonb,
       now() + interval '24 hours', 300000, 322500, 22500)
     returning id`,
    [buyerId, status, payNumber],
  );
  return rows[0].id;
}

export const tests = [
  // 1 ── get_payment_invoice returns attempt_created_at ─────────────────────
  {
    name: '1 get_payment_invoice returns attempt_created_at field',
    async run({ admin, as }) {
      const buyerId   = await newBuyer(admin);
      // Create invoice via RPC (requires auth context)
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      const txRef = `aa_p96_t1_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set status = 'processing', tx_ref = $2 where id = $1`,
        [paymentId, txRef],
      );

      const { rows } = await call(as, buyerId,
        `select public.get_payment_invoice($1::uuid) as inv`,
        [paymentId],
      );
      const inv = rows[0].inv;
      assert.ok('attempt_created_at' in inv, 'attempt_created_at field missing from invoice response');
      assert.equal(inv.attempt_status, 'open', `attempt_status should be open, got ${inv.attempt_status}`);
      assert.ok(inv.attempt_created_at !== null, 'attempt_created_at should not be null when attempt exists');
    },
  },

  // 2 ── close_stale_payment_attempt resets to pending_payment ──────────────
  {
    name: '2 close_stale_payment_attempt closes open attempts and resets payment',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9602', 'processing');
      const txRef     = `aa_p96_t2_${Date.now()}`;

      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );

      const { rows } = await admin.query(
        `select public.close_stale_payment_attempt($1::uuid) as result`,
        [paymentId],
      );
      assert.ok(rows[0].result?.ok === true, `close_stale failed: ${JSON.stringify(rows[0].result)}`);
      assert.equal(rows[0].result?.attempts_closed, 1, 'should have closed 1 attempt');
      assert.ok(rows[0].result?.payment_reset === true, 'payment should be reset');

      const { rows: payRows } = await admin.query(
        `select status from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(payRows[0].status, 'pending_payment', `expected pending_payment, got ${payRows[0].status}`);

      const { rows: attRows } = await admin.query(
        `select status from public.payment_attempts where payment_id = $1`,
        [paymentId],
      );
      assert.equal(attRows[0].status, 'timed_out', `attempt should be timed_out, got ${attRows[0].status}`);
    },
  },

  // 3 ── idempotent: payment already pending_payment ────────────────────────
  {
    name: '3 close_stale_payment_attempt is safe on already-pending_payment invoice',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9603', 'pending_payment');

      const { rows } = await admin.query(
        `select public.close_stale_payment_attempt($1::uuid) as result`,
        [paymentId],
      );
      assert.ok(rows[0].result?.ok === true, 'should return ok');
      assert.ok(rows[0].result?.payment_reset === false, 'payment was not in processing, should not be reset');
    },
  },

  // 4 ── does not close already-completed/failed attempts ───────────────────
  {
    name: '4 close_stale_payment_attempt ignores non-open attempts',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9604', 'processing');
      const txRef     = `aa_p96_t4_${Date.now()}`;

      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref, status) values ($1, $2, 'failed')`,
        [paymentId, txRef],
      );

      const { rows } = await admin.query(
        `select public.close_stale_payment_attempt($1::uuid) as result`,
        [paymentId],
      );
      assert.equal(rows[0].result?.attempts_closed, 0, 'should not close already-failed attempt');
    },
  },

  // 5 ── service_reconcile_stuck_payments includes processing status ─────────
  {
    name: '5 service_reconcile_stuck_payments includes processing status invoices',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9605', 'processing');
      const txRef     = `aa_p96_t5_${Date.now()}`;

      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      // Make payment old enough for reconcile query
      await admin.query(
        `update public.payments set created_at = now() - interval '20 minutes' where id = $1`,
        [paymentId],
      );

      const { rows } = await admin.query(
        `select public.service_reconcile_stuck_payments() as result`,
      );
      const result = rows[0].result;
      const paymentIds = (result?.rows ?? []).map((r) => r.payment_id);
      assert.ok(paymentIds.includes(paymentId), `${paymentId} not found in reconcile result`);
    },
  },

  // 6 ── custom reason preserved in failed_reason ───────────────────────────
  {
    name: '6 close_stale_payment_attempt stores custom reason in payments.failed_reason',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9606', 'processing');
      const txRef     = `aa_p96_t6_${Date.now()}`;

      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );

      await admin.query(
        `select public.close_stale_payment_attempt($1::uuid, $2)`,
        [paymentId, 'flw_not_found'],
      );

      const { rows } = await admin.query(
        `select failed_reason from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(rows[0].failed_reason, 'flw_not_found', `reason: ${rows[0].failed_reason}`);
    },
  },

  // 7 ── service_role has delete grant on payment_attempts ──────────────────
  {
    name: '7 payment_attempts table has correct privilege grants',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select grantee, privilege_type
           from information_schema.role_table_grants
          where table_schema = 'public'
            and table_name   = 'payment_attempts'
          order by grantee, privilege_type`,
      );
      const srGrants = rows
        .filter((r) => r.grantee === 'service_role')
        .map((r) => r.privilege_type);

      assert.ok(srGrants.includes('SELECT'),  'service_role needs SELECT');
      assert.ok(srGrants.includes('INSERT'),  'service_role needs INSERT');
      assert.ok(srGrants.includes('UPDATE'),  'service_role needs UPDATE');
      assert.ok(srGrants.includes('DELETE'),  'service_role needs DELETE');

      const authGrants = rows
        .filter((r) => r.grantee === 'authenticated')
        .map((r) => r.privilege_type);
      assert.ok(authGrants.includes('SELECT'), 'authenticated needs SELECT');
    },
  },

  // 8 ── no overloaded payment function signatures ───────────────────────────
  {
    name: '8 no overloaded payment function signatures in public schema',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select proname, pronargs, count(*) as cnt
           from pg_proc
           join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
          where nspname = 'public'
            and proname in (
              'service_apply_flutterwave_charge',
              'service_confirm_payment_verified',
              'get_payment_invoice',
              'prepare_payment_attempt',
              'close_stale_payment_attempt',
              'buyer_get_payment_attempt_tx_ref'
            )
          group by proname, pronargs
         having count(*) > 1`,
      );
      assert.equal(rows.length, 0, `Overloaded functions found: ${rows.map((r) => `${r.proname}(${r.pronargs} args)`).join(', ')}`);
    },
  },
];
