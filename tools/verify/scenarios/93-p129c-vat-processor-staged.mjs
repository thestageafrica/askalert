/**
 * Scenario 93: Prompt 129C â€” VAT on plans/credits, processor fees, staged payment fee
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

export const title = 'Prompt 129C: VAT on plans/credits, processor fees, staged payment fee';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p129c.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P129C Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

async function newPayment(admin, buyerId, purpose = 'buyer_starter', amount = 300000, extra = {}) {
  const { rows } = await admin.query(
    `insert into public.payments
       (buyer_user_id, purpose, amount_minor, currency, status,
        gross_minor, net_minor, vat_minor, vat_pct_snapshot)
     values ($1, $2, $3, 'NGN', 'paid', $4, $5, $6, $7)
     returning id`,
    [
      buyerId, purpose, amount,
      extra.gross_minor ?? amount,
      extra.net_minor ?? null,
      extra.vat_minor ?? null,
      extra.vat_pct_snapshot ?? null,
    ],
  );
  return rows[0].id;
}

async function newPayout(admin, vendorProfileId, amount = 400000) {
  const { rows } = await admin.query(
    `insert into public.payouts
       (vendor_profile_id, amount_minor, currency, status)
     values ($1, $2, 'NGN', 'pending') returning id`,
    [vendorProfileId, amount],
  );
  return rows[0].id;
}

export const tests = [
  // 1. New rate_settings columns
  {
    name: 'rate_settings: new columns exist with correct defaults',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select payout_fee_bearer, staged_fee_pct,
                staged_fee_min_minor, staged_fee_max_minor,
                vat_on_credits_timing
         from public.rate_settings order by effective_from desc limit 1`,
      );
      assert.ok(rows.length > 0, 'No rate_settings row');
      assert.equal(rows[0].payout_fee_bearer, 'vendor');
      assert.equal(Number(rows[0].staged_fee_pct), 1.0);
      assert.equal(rows[0].staged_fee_min_minor, null);
      assert.equal(rows[0].staged_fee_max_minor, null);
      assert.equal(rows[0].vat_on_credits_timing, 'at_sale');
    },
  },

  // 2. admin_update_rate_settings with new fields
  {
    name: 'admin_update_rate_settings() â€” updates payout_fee_bearer and staged_fee_pct',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');
      const { rows } = await as(signedIn(superAdmin.userId), (c) => c.query(`
        select public.admin_update_rate_settings(
          $1::jsonb, null, 'p129c test update'
        ) as r`,
        [JSON.stringify({ payout_fee_bearer: 'platform', staged_fee_pct: 2.0 })],
      ));
      assert.ok(rows[0].r?.id, 'Should return new id');

      const { rows: check } = await admin.query(
        `select payout_fee_bearer, staged_fee_pct
         from public.rate_settings where id = $1`,
        [rows[0].r.id],
      );
      assert.equal(check[0].payout_fee_bearer, 'platform');
      assert.equal(Number(check[0].staged_fee_pct), 2.0);
    },
  },

  // 3. compute_vat_split â€” inclusive
  {
    name: 'compute_vat_split() â€” â‚¦3,000 inclusive 7.5%: net+VAT=gross',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select public.compute_vat_split(300000, 7.5, true) as r`,
      );
      const r = rows[0].r;
      assert.equal(r.gross_minor, 300000);
      assert.equal(r.net_minor + r.vat_minor, r.gross_minor, 'net + vat must equal gross');
      assert.equal(r.net_minor, 279070);
      assert.equal(r.vat_minor, 20930);
    },
  },

  // 4. compute_vat_split â€” exclusive
  {
    name: 'compute_vat_split() â€” â‚¦3,000 exclusive 7.5%: gross = net + vat',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select public.compute_vat_split(300000, 7.5, false) as r`,
      );
      const r = rows[0].r;
      assert.equal(r.net_minor, 300000);
      assert.equal(r.vat_minor, 22500);
      assert.equal(r.gross_minor, 322500);
    },
  },

  // 5. compute_staged_fee â€” â‚¦100,000 job, 50% held
  {
    name: 'compute_staged_fee() â€” â‚¦100,000 job 50% held â†’ â‚¦500 fee (1%)',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select public.compute_staged_fee(
          5000000,
          '{"staged_fee_pct":1,"staged_fee_min_minor":null,"staged_fee_max_minor":null,"vat_enabled":false,"vat_pct":7.5}'::jsonb
        ) as r`,
      );
      const r = rows[0].r;
      assert.equal(r.fee_minor, 50000, `expected 50000 got ${r.fee_minor}`);
      assert.equal(r.clamped, false);
    },
  },

  // 6. compute_staged_fee â€” clamps
  {
    name: 'compute_staged_fee() â€” min clamp and max clamp',
    async run({ admin }) {
      const { rows: r1 } = await admin.query(`
        select public.compute_staged_fee(
          100000,
          '{"staged_fee_pct":1,"staged_fee_min_minor":50000,"staged_fee_max_minor":null,"vat_enabled":false,"vat_pct":7.5}'::jsonb
        ) as r`,
      );
      assert.equal(r1[0].r.fee_minor, 50000);
      assert.equal(r1[0].r.clamped, true);

      const { rows: r2 } = await admin.query(`
        select public.compute_staged_fee(
          50000000,
          '{"staged_fee_pct":1,"staged_fee_min_minor":null,"staged_fee_max_minor":200000,"vat_enabled":false,"vat_pct":7.5}'::jsonb
        ) as r`,
      );
      assert.equal(r2[0].r.fee_minor, 200000);
      assert.equal(r2[0].r.clamped, true);
    },
  },

  // 7. Invoice sequence
  {
    name: 'get_next_invoice_number() â€” sequential numbers, correct format',
    async run({ admin }) {
      const year = new Date().getFullYear();
      const { rows: r1 } = await admin.query(`select public.get_next_invoice_number() as n`);
      const { rows: r2 } = await admin.query(`select public.get_next_invoice_number() as n`);
      assert.match(r1[0].n, /^INV-\d{4}-\d{6}$/, 'format: INV-YYYY-NNNNNN');
      assert.ok(r1[0].n.startsWith(`INV-${year}-`), 'year must match');
      const seq1 = parseInt(r1[0].n.split('-')[2], 10);
      const seq2 = parseInt(r2[0].n.split('-')[2], 10);
      assert.equal(seq2, seq1 + 1, 'second invoice number must be seq1+1');
    },
  },

  // 8. Credit note sequence
  {
    name: 'get_next_credit_note_number() â€” sequential numbers, correct format',
    async run({ admin }) {
      const { rows: r1 } = await admin.query(`select public.get_next_credit_note_number() as n`);
      const { rows: r2 } = await admin.query(`select public.get_next_credit_note_number() as n`);
      assert.match(r1[0].n, /^CN-\d{4}-\d{6}$/, 'format: CN-YYYY-NNNNNN');
      const seq1 = parseInt(r1[0].n.split('-')[2], 10);
      const seq2 = parseInt(r2[0].n.split('-')[2], 10);
      assert.equal(seq2, seq1 + 1, 'second CN must be seq1+1');
    },
  },

  // 9. processor_fees â€” record_collection_fee idempotent
  {
    name: 'processor_fees table: record_collection_fee() records fee and is idempotent',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await newPayment(admin, buyerId);

      const { rows: r1 } = await admin.query(
        `select public.record_collection_fee($1, 1500, 'flutterwave_response') as id`,
        [paymentId],
      );
      const { rows: r2 } = await admin.query(
        `select public.record_collection_fee($1, 1500, 'flutterwave_response') as id`,
        [paymentId],
      );
      assert.equal(r1[0].id, r2[0].id, 'idempotent: same id on second call');

      const { rows: check } = await admin.query(
        `select kind, bearer, amount_minor, source from public.processor_fees where payment_id = $1`,
        [paymentId],
      );
      assert.equal(check.length, 1);
      assert.equal(check[0].kind, 'collection');
      assert.equal(check[0].bearer, 'platform');
      assert.equal(check[0].amount_minor, 1500);
    },
  },

  // 10. record_payout_fee â€” vendor bearer
  {
    name: 'record_payout_fee() vendor bearer: writes vendor_payable debit ledger entry',
    async run({ admin, as }) {
      const vendor = await createVendor(admin, as);
      const payoutId = await newPayout(admin, vendor.profileId);

      await admin.query(
        `select public.record_payout_fee($1, 500, 'vendor', 'flutterwave_response')`,
        [payoutId],
      );

      const { rows } = await admin.query(
        `select account, direction, amount_minor from public.ledger_entries
         where payout_id = $1`,
        [payoutId],
      );
      assert.ok(rows.length > 0, 'Should have a ledger entry');
      assert.equal(rows[0].account, 'vendor_payable');
      assert.equal(rows[0].direction, 'debit');
      assert.equal(rows[0].amount_minor, 500);
    },
  },

  // 11. write_plan_payment_ledger_group â€” balanced
  {
    name: 'write_plan_payment_ledger_group() â€” balanced double-entry group',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      // â‚¦3,000 plan, inclusive 7.5% VAT
      const paymentId = await newPayment(admin, buyerId, 'buyer_starter', 300000, {
        gross_minor: 300000, net_minor: 279070, vat_minor: 20930, vat_pct_snapshot: 7.5,
      });

      const { rows } = await admin.query(
        `select public.write_plan_payment_ledger_group($1) as r`,
        [paymentId],
      );
      const r = rows[0].r;
      assert.ok(r.entry_group_id, 'Should return entry_group_id');
      assert.equal(r.idempotent, false);

      // Verify balanced
      await admin.query(
        `select public.assert_ledger_group_balanced($1::uuid)`,
        [r.entry_group_id],
      );

      const { rows: entries } = await admin.query(
        `select account from public.ledger_entries where entry_group_id = $1`,
        [r.entry_group_id],
      );
      const accounts = entries.map((e) => e.account);
      assert.ok(accounts.includes('booking_funds'), 'Should have booking_funds DR');
      assert.ok(accounts.includes('revenue_plans'), 'Should have revenue_plans CR');
      assert.ok(accounts.includes('vat_payable'), 'Should have vat_payable CR');
    },
  },

  // 12. write_plan_payment_ledger_group â€” idempotent
  {
    name: 'write_plan_payment_ledger_group() â€” idempotent on second call',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await newPayment(admin, buyerId, 'vendor_pro', 500000);

      const { rows: r1 } = await admin.query(
        `select public.write_plan_payment_ledger_group($1) as r`, [paymentId],
      );
      const { rows: r2 } = await admin.query(
        `select public.write_plan_payment_ledger_group($1) as r`, [paymentId],
      );
      assert.equal(r1[0].r.entry_group_id, r2[0].r.entry_group_id, 'Same group_id');
      assert.equal(r2[0].r.idempotent, true);
    },
  },

  // 13. write_refund_ledger_group â€” reverses VAT, credit note
  {
    name: 'write_refund_ledger_group() â€” reverses VAT and assigns credit note number',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const paymentId = await newPayment(admin, buyerId, 'buyer_starter', 300000, {
        gross_minor: 300000, net_minor: 279070, vat_minor: 20930,
      });

      const { rows: refRows } = await admin.query(
        `insert into public.refunds
           (payment_id, amount_minor, currency, kind, status, reason)
         values ($1, 300000, 'NGN', 'full', 'pending', 'buyer cancelled')
         returning id`,
        [paymentId],
      );
      const refundId = refRows[0].id;

      const { rows } = await admin.query(
        `select public.write_refund_ledger_group($1, $2, 300000, 'buyer cancelled') as r`,
        [paymentId, refundId],
      );
      const r = rows[0].r;
      assert.ok(r.credit_note_number, 'Should assign credit note number');
      assert.match(r.credit_note_number, /^CN-\d{4}-\d{6}$/);
      assert.ok(r.vat_refund_minor > 0, 'VAT should be reversed');
      assert.equal(r.refund_amount_minor, 300000);

      const { rows: ref } = await admin.query(
        `select credit_note_number, vat_refund_minor from public.refunds where id = $1`,
        [refundId],
      );
      assert.equal(ref[0].credit_note_number, r.credit_note_number);
      assert.ok(ref[0].vat_refund_minor > 0);
    },
  },

  // 14. admin_vat_report
  {
    name: 'admin_vat_report() â€” returns by_source breakdown without error',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');
      const { rows } = await call(as, superAdmin, `select public.admin_vat_report('month') as r`);
      const r = rows[0].r;
      assert.ok('total_vat_collected_minor' in r);
      assert.ok('by_source' in r);
      assert.ok('bookings_commission' in r.by_source);
      assert.ok('plans' in r.by_source);
      assert.ok('credits' in r.by_source);
      assert.ok('staged_fee' in r.by_source);
    },
  },

  // 15. admin_fees_report
  {
    name: 'admin_fees_report() â€” returns collection, payout and staged sections',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');
      const { rows } = await call(as, superAdmin, `select public.admin_fees_report() as r`);
      const r = rows[0].r;
      assert.ok('collection_fees' in r);
      assert.ok('payout_fees' in r);
      assert.ok('staged_fees' in r);
      assert.ok('estimate_count' in r.collection_fees);
      assert.ok('vendor_borne_minor' in r.payout_fees);
    },
  },

  // 16. payments table new columns
  {
    name: 'payments table: net_minor, gross_minor, invoice_number, staged_payment_fee_minor exist',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'payments'
          and column_name in ('net_minor','gross_minor','invoice_number',
                              'staged_payment_fee_minor','rates_snapshot')
        order by column_name`,
      );
      const cols = rows.map((r) => r.column_name);
      for (const c of ['gross_minor', 'invoice_number', 'net_minor', 'staged_payment_fee_minor']) {
        assert.ok(cols.includes(c), `Missing column: ${c}`);
      }
    },
  },

  // 17. refunds table credit_note_number
  {
    name: 'refunds table: credit_note_number column exists',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'refunds'
          and column_name = 'credit_note_number'`,
      );
      assert.equal(rows.length, 1, 'credit_note_number must exist on refunds');
    },
  },

  // 18. notification templates
  {
    name: 'notification templates for P129C exist',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select event_key from public.notification_templates
         where event_key in (
           'payment.received_with_invoice', 'vendor.payout_sent',
           'admin.setting_changed', 'buyer.staged_fee_refunded'
         )`,
      );
      const keys = rows.map((r) => r.event_key);
      assert.ok(keys.includes('payment.received_with_invoice'));
      assert.ok(keys.includes('vendor.payout_sent'));
      assert.ok(keys.includes('admin.setting_changed'));
      assert.ok(keys.includes('buyer.staged_fee_refunded'));
    },
  },

  // 19. app_settings: staged disabled by default
  {
    name: 'app_settings: staged_strategies_enabled = false by default',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select value from public.app_settings where key = 'payment.staged_strategies_enabled'`,
      );
      assert.ok(rows.length > 0, 'Setting must exist');
      assert.equal(rows[0].value, false, 'Must be false by default');
    },
  },
];

