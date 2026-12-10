/**
 * Scenario 97: service_confirm_plan_payment + exclusive-VAT apply
 *
 * The production hang on reconcile-payment was ledger_unbalanced when
 * prices_include_vat=false: the missing service_confirm_plan_payment fell
 * back to write_payment_ledger_group which re-added VAT on the gross.
 *
 * Four reconcile-relevant cases:
 *   1. exclusive-VAT credit_topup apply → paid + verified_at + balanced ledger
 *   2. exclusive-VAT buyer_starter apply → paid
 *   3. amount mismatch still rejected
 *   4. service_confirm_plan_payment exists and is idempotent on second call
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const title = 'Confirm plan payment: exclusive VAT apply + idempotent confirm';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p97.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P97 Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

async function insertExclusiveCredit(admin, buyerId, payNumber) {
  // ₦1,000 pack + 7.5% exclusive VAT = ₦1,075 total (matches production top-up)
  const { rows } = await admin.query(
    `insert into public.payments (
       buyer_user_id, provider, purpose, amount_minor, currency,
       status, description, pay_number, breakdown_snapshot,
       expires_at, net_minor, gross_minor, vat_minor, meta
     ) values ($1, 'flutterwave', 'credit_topup', 107500, 'NGN',
       'processing', 'Credit top-up',
       $2,
       '{"purpose":"credit_topup","total_minor":107500,"vat_enabled":true,"vat_pct":7.5,"vat_inclusive":false,"vat_minor":7500,"net_minor":100000,"line_items":[]}'::jsonb,
       now() + interval '24 hours', 100000, 107500, 7500,
       '{"mode":"buyer","purpose":"credit_topup"}'::jsonb)
     returning id`,
    [buyerId, payNumber],
  );
  return rows[0].id;
}

async function insertExclusiveStarter(admin, buyerId, payNumber) {
  const { rows } = await admin.query(
    `insert into public.payments (
       buyer_user_id, provider, purpose, amount_minor, currency,
       status, description, pay_number, breakdown_snapshot,
       expires_at, net_minor, gross_minor, vat_minor
     ) values ($1, 'flutterwave', 'buyer_starter', 322500, 'NGN',
       'processing', 'Buyer Starter pass',
       $2,
       '{"purpose":"buyer_starter","total_minor":322500,"vat_enabled":true,"vat_pct":7.5,"vat_inclusive":false,"vat_minor":22500,"net_minor":300000}'::jsonb,
       now() + interval '24 hours', 300000, 322500, 22500)
     returning id`,
    [buyerId, payNumber],
  );
  return rows[0].id;
}

export const tests = [
  {
    name: '1 exclusive-VAT credit_topup apply → paid, verified_at, balanced ledger, credits granted',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await insertExclusiveCredit(admin, buyerId, `PAY-2026-P97C1-${Date.now() % 1e6}`);
      const txRef = `aa_credit_topup_p97_1_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );
      await admin.query(`update public.payments set tx_ref = $2 where id = $1`, [paymentId, txRef]);

      const eventId = `flutterwave:charge.completed:p97_1_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6) as result`,
        [txRef, 'flw_p97_1', eventId, 107500, 'NGN', 'successful'],
      );
      assert.equal(rows[0].result?.ok, true, `apply failed: ${JSON.stringify(rows[0].result)}`);

      const { rows: pay } = await admin.query(
        `select status, verified_at, provider_ref, receipt_number, invoice_number, net_minor
           from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(pay[0].status, 'paid');
      assert.ok(pay[0].verified_at, 'verified_at must be set');
      assert.ok(pay[0].provider_ref, 'provider_ref must be set');
      assert.ok(pay[0].receipt_number, 'receipt_number must be issued');
      assert.ok(pay[0].invoice_number, 'invoice_number must be issued');

      const { rows: groups } = await admin.query(
        `select entry_group_id,
                sum(debit_minor)::bigint as debit,
                sum(credit_minor)::bigint as credit
           from public.ledger_entries
          where payment_id = $1 and entry_group_id is not null
          group by entry_group_id`,
        [paymentId],
      );
      assert.ok(groups.length >= 1, 'expected at least one ledger group');
      for (const g of groups) {
        assert.equal(Number(g.debit), Number(g.credit), `unbalanced group ${g.entry_group_id}`);
        assert.equal(Number(g.debit), 107500, 'debit should equal gross');
      }

      const { rows: wallet } = await admin.query(
        `select balance_minor from public.credit_wallets
          where user_id = $1 and mode = 'buyer'`,
        [buyerId],
      );
      assert.ok(wallet[0], 'credit wallet should exist');
      assert.equal(Number(wallet[0].balance_minor), 100000, 'credits = net pack, not gross');
    },
  },

  {
    name: '2 exclusive-VAT buyer_starter apply → paid',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await insertExclusiveStarter(admin, buyerId, `PAY-2026-P97S2-${Date.now() % 1e6}`);
      const txRef = `aa_buyer_starter_p97_2_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );

      const eventId = `flutterwave:charge.completed:p97_2_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6) as result`,
        [txRef, 'flw_p97_2', eventId, 322500, 'NGN', 'successful'],
      );
      assert.equal(rows[0].result?.ok, true, `apply failed: ${JSON.stringify(rows[0].result)}`);

      const { rows: pay } = await admin.query(
        `select status, verified_at from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(pay[0].status, 'paid');
      assert.ok(pay[0].verified_at);
    },
  },

  {
    name: '3 amount mismatch still rejected (exclusive credit_topup)',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await insertExclusiveCredit(admin, buyerId, `PAY-2026-P97M3-${Date.now() % 1e6}`);
      const txRef = `aa_credit_topup_p97_3_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );

      const eventId = `flutterwave:charge.completed:p97_3_${Date.now()}`;
      const { rows } = await admin.query(
        `select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6) as result`,
        [txRef, 'flw_p97_3', eventId, 999999, 'NGN', 'successful'],
      );
      assert.equal(rows[0].result?.ok, false);
      assert.equal(rows[0].result?.reason, 'amount_mismatch');

      const { rows: pay } = await admin.query(
        `select status, verified_at from public.payments where id = $1`,
        [paymentId],
      );
      assert.equal(pay[0].status, 'processing');
      assert.equal(pay[0].verified_at, null);
    },
  },

  {
    name: '4 service_confirm_plan_payment exists and is idempotent after apply',
    async run({ admin }) {
      const { rows: exists } = await admin.query(
        `select 1 from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'service_confirm_plan_payment'`,
      );
      assert.ok(exists.length > 0, 'service_confirm_plan_payment missing');

      const buyerId = await newBuyer(admin);
      const paymentId = await insertExclusiveCredit(admin, buyerId, `PAY-2026-P97I4-${Date.now() % 1e6}`);
      const txRef = `aa_credit_topup_p97_4_${Date.now()}`;
      await admin.query(
        `insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`,
        [paymentId, txRef],
      );

      const eventId = `flutterwave:charge.completed:p97_4_${Date.now()}`;
      await admin.query(
        `select public.service_apply_flutterwave_charge($1,$2,$3,$4,$5,$6)`,
        [txRef, 'flw_p97_4', eventId, 107500, 'NGN', 'successful'],
      );

      const { rows: first } = await admin.query(
        `select public.service_confirm_plan_payment($1::uuid) as r`,
        [paymentId],
      );
      assert.equal(first[0].r?.ok, true);
      assert.equal(first[0].r?.idempotent, true, 'second confirm after apply should be idempotent');
    },
  },
];
