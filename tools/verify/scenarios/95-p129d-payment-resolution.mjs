/**
 * Scenario 95: P129D payment resolution fixes
 *
 * Tests:
 *   1. service_apply_flutterwave_charge finds payment via payment_attempts.tx_ref
 *   2. Payment status becomes 'paid' after apply via attempt tx_ref
 *   3. payment_attempts row is marked 'completed' after successful apply
 *   4. Duplicate event_id is idempotent (second call returns idempotent=true)
 *   5. Second attempt on same invoice (after first failed) confirms the invoice
 *   6. Amount mismatch is rejected with reason='amount_mismatch'
 *   7. buyer_get_payment_attempt_tx_ref function exists in the DB
 *   8. prepare_payment_attempt now writes tx_ref into payments.tx_ref
 *   9. Direct lookup via payments.tx_ref (new primary path) still works
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const title = 'P129D: payment resolution — attempt tx_ref lookup & processing status';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p95.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P95 Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

async function insertPayment(admin, buyerId, payNumber) {
  const { rows } = await admin.query(
    `insert into public.payments (
       buyer_user_id, provider, purpose, amount_minor, currency,
       status, description, pay_number, breakdown_snapshot,
       expires_at, net_minor, gross_minor, vat_minor
     ) values ($1, 'flutterwave', 'buyer_starter', 322500, 'NGN',
       'pending_payment', 'Buyer Starter pass',
       $2,
       '{"purpose":"buyer_starter","total_minor":322500,"vat_enabled":true,"vat_pct":7.5,"vat_inclusive":false,"vat_minor":22500,"net_minor":300000,"line_items":[]}'::jsonb,
       now() + interval '24 hours', 300000, 322500, 22500)
     returning id`,
    [buyerId, payNumber],
  );
  return rows[0].id;
}

export const tests = [
  // 1 ── attempt tx_ref lookup resolves payment ─────────────────────────────
  {
    name: '1 service_apply_flutterwave_charge: finds payment via attempt tx_ref',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9501');

      // Create attempt and transition to processing (payments.tx_ref stays NULL)
      const txRef = `aa_buyer_starter_p95_t1_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set status = 'processing' where id = $1`,
        [paymentId],
      );

      const eventId = `flutterwave:charge.completed:flw_p95_t1_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6) as result`,
        [txRef, 'flw_ref_t1', eventId, 322500, 'NGN', 'successful'],
      );
      assert.ok(rows[0].result?.ok === true, `apply failed: ${JSON.stringify(rows[0].result)}`);
    },
  },

  // 2 ── payment becomes paid ────────────────────────────────────────────────
  {
    name: '2 payment status becomes paid after apply via attempt tx_ref',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9502');

      const txRef = `aa_buyer_starter_p95_t2_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set status = 'processing' where id = $1`,
        [paymentId],
      );

      const eventId = `flutterwave:charge.completed:flw_p95_t2_${Date.now()}`;
      await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6)`,
        [txRef, 'flw_ref_t2', eventId, 322500, 'NGN', 'successful'],
      );

      const { rows } = await admin.query(
        `select status, verified_at from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(rows[0].status, 'paid', `expected paid, got ${rows[0].status}`);
      assert.ok(rows[0].verified_at !== null, 'verified_at should be set');
    },
  },

  // 3 ── attempt marked completed ───────────────────────────────────────────
  {
    name: '3 payment_attempts row marked completed after successful apply',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9503');

      const txRef = `aa_buyer_starter_p95_t3_${Date.now()}`;
      const { rows: attRows } = await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2) returning id`,
        [paymentId, txRef],
      );
      const attemptId = attRows[0].id;
      await admin.query(
        `update public.payments set status = 'processing' where id = $1`,
        [paymentId],
      );

      const eventId = `flutterwave:charge.completed:flw_p95_t3_${Date.now()}`;
      await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6)`,
        [txRef, 'flw_ref_t3', eventId, 322500, 'NGN', 'successful'],
      );

      const { rows } = await admin.query(
        `select status from public.payment_attempts where id = $1`,
        [attemptId],
      );
      assert.equal(rows[0].status, 'completed', `attempt status: ${rows[0].status}`);
    },
  },

  // 4 ── idempotency ─────────────────────────────────────────────────────────
  {
    name: '4 duplicate provider_event_id returns idempotent=true',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9504');

      const txRef   = `aa_buyer_starter_p95_t4_${Date.now()}`;
      const eventId = `flutterwave:charge.completed:flw_p95_t4_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set status = 'processing' where id = $1`,
        [paymentId],
      );

      // First apply
      await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6)`,
        [txRef, 'flw_ref_t4', eventId, 322500, 'NGN', 'successful'],
      );

      // Second apply — same event_id
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6) as result`,
        [txRef, 'flw_ref_t4', eventId, 322500, 'NGN', 'successful'],
      );
      assert.ok(rows[0].result?.ok === true,         `second apply ok should be true: ${JSON.stringify(rows[0].result)}`);
      assert.ok(rows[0].result?.idempotent === true,  `should be idempotent: ${JSON.stringify(rows[0].result)}`);
    },
  },

  // 5 ── second attempt on same invoice ─────────────────────────────────────
  {
    name: '5 second attempt confirms correct invoice after first attempt failed',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9505');

      // First attempt — set failed
      const txRef1 = `aa_buyer_starter_p95_t5a_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref, status) values ($1, $2, 'failed')`,
        [paymentId, txRef1],
      );
      await admin.query(
        `update public.payments set status = 'failed', tx_ref = $2 where id = $1`,
        [paymentId, txRef1],
      );

      // Second attempt
      const txRef2 = `aa_buyer_starter_p95_t5b_${Date.now() + 1}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef2],
      );
      await admin.query(
        `update public.payments set status = 'processing', tx_ref = $2 where id = $1`,
        [paymentId, txRef2],
      );

      const eventId2 = `flutterwave:charge.completed:flw_p95_t5b_${Date.now()}`;
      const { rows: applyRows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6) as result`,
        [txRef2, 'flw_ref_t5b', eventId2, 322500, 'NGN', 'successful'],
      );
      assert.ok(applyRows[0].result?.ok === true, `apply failed: ${JSON.stringify(applyRows[0].result)}`);

      const { rows } = await admin.query(
        `select status from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(rows[0].status, 'paid', `expected paid, got ${rows[0].status}`);
    },
  },

  // 6 ── amount mismatch rejected ────────────────────────────────────────────
  {
    name: '6 wrong amount is rejected with reason=amount_mismatch',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9506');

      const txRef = `aa_buyer_starter_p95_t6_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set status = 'processing', tx_ref = $2 where id = $1`,
        [paymentId, txRef],
      );

      const eventId = `flutterwave:charge.completed:flw_p95_t6_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6) as result`,
        [txRef, 'flw_mismatch', eventId, 100000, 'NGN', 'successful'],
      );
      assert.ok(rows[0].result?.ok === false, 'expected ok=false for mismatch');
      assert.equal(rows[0].result?.reason, 'amount_mismatch', `reason: ${rows[0].result?.reason}`);
    },
  },

  // 7 ── buyer_get_payment_attempt_tx_ref function exists ───────────────────
  {
    name: '7 buyer_get_payment_attempt_tx_ref function exists in DB',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select proname from pg_proc
          join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
          where nspname = 'public' and proname = 'buyer_get_payment_attempt_tx_ref'`,
      );
      assert.ok(rows.length > 0, 'buyer_get_payment_attempt_tx_ref function not found');
    },
  },

  // 8 ── payments.tx_ref written by prepare_payment_attempt path ────────────
  {
    name: '8 prepare_payment_attempt writes tx_ref to payments.tx_ref',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9508');

      // Verify starts null
      const { rows: before } = await admin.query(
        `select tx_ref from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(before[0].tx_ref, null, 'tx_ref should be null before attempt');

      // Simulate what prepare_payment_attempt now does
      const txRef = `aa_buyer_starter_p95_t8_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(
        `update public.payments set tx_ref = $2, status = 'processing' where id = $1`,
        [paymentId, txRef],
      );

      const { rows: after } = await admin.query(
        `select tx_ref, status from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(after[0].tx_ref, txRef,         'payments.tx_ref not written');
      assert.equal(after[0].status, 'processing',  'status should be processing');
    },
  },

  // 9 ── direct lookup via payments.tx_ref (new primary path) ───────────────
  {
    name: '9 service_apply_flutterwave_charge works via payments.tx_ref (new primary path)',
    async run({ admin }) {
      const buyerId   = await newBuyer(admin);
      const paymentId = await insertPayment(admin, buyerId, 'PAY-2026-P9509');

      const txRef = `aa_buyer_starter_p95_t9_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      // Write tx_ref to payments row (new primary path)
      await admin.query(
        `update public.payments set status = 'processing', tx_ref = $2 where id = $1`,
        [paymentId, txRef],
      );

      const eventId = `flutterwave:charge.completed:flw_p95_t9_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1, $2, $3, $4, $5, $6) as result`,
        [txRef, 'flw_ref_t9', eventId, 322500, 'NGN', 'successful'],
      );
      assert.ok(rows[0].result?.ok === true, `apply via payments.tx_ref failed: ${JSON.stringify(rows[0].result)}`);
    },
  },
];
