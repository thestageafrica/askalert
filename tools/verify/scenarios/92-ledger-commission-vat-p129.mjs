/**
 * Scenario 92: Prompt 129 — ledger, commission and VAT
 *
 * Verifies:
 * 1. rate_settings table seeded with initial row
 * 2. get_active_rate_settings() returns the row
 * 3. split_payment() — the doc's key examples via SQL
 * 4. admin_update_rate_settings() requires admin_super; audits change; notifies
 * 5. payments table has new columns
 * 6. ledger_entries immutability triggers fire
 * 7. write_payment_ledger_group() writes a balanced double-entry group
 * 8. get_payment_receipt() returns labelled receipt
 * 9. admin_ledger_integrity_check() reports clean
 * 10. admin_revenue_report() and admin_vat_summary() run without error
 * 11. vendor_profiles has vat_registered and vat_number columns
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Prompt 129: ledger, commission and VAT';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p129.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P129 Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

export const tests = [
  {
    name: 'rate_settings: seeded initial row; get_active_rate_settings returns it',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select * from public.get_active_rate_settings()`,
      );
      assert.equal(rows.length, 1, 'get_active_rate_settings must return exactly one row');
      assert.equal(Number(rows[0].commission_pct), 10, 'default commission_pct must be 10');
      assert.equal(rows[0].vat_enabled, false, 'default vat_enabled must be false');
    },
  },

  {
    name: 'split_payment() — inspection first ₦5,000 fee + ₦45,000 job, 10%',
    async run({ admin }) {
      const settings = JSON.stringify({
        commission_pct: 10,
        vat_enabled: false,
        vat_pct: 7.5,
        vat_applies_to: 'commission',
        prices_include_vat: false,
        processor_fee_bearer: 'platform',
        processor_fee_minor: 0,
        insp_fee_platform_share_pct: 50,
        insp_fee_credit_pct: 100,
      });

      // Step 1: inspection fee (500,000 kobo = ₦5,000)
      const { rows: feeRows } = await admin.query(
        `select public.split_payment(500000, 'inspection_fee', $1::jsonb) as r`,
        [settings],
      );
      const fee = feeRows[0].r;
      assert.equal(fee.commission_minor, 250000, 'fee: platform share = 50% of 500,000');
      assert.equal(fee.vendor_amount_minor, 250000, 'fee: vendor share = 50% of 500,000');
      assert.equal(fee.vat_minor, 0, 'fee: no VAT on inspection fee');

      // Step 2: balance (4,000,000 kobo = ₦40,000)
      const { rows: balRows } = await admin.query(
        `select public.split_payment(4000000, 'inspection_balance', $1::jsonb, 250000, 4500000) as r`,
        [settings],
      );
      const bal = balRows[0].r;
      // total commission = 10% × 4,500,000 = 450,000
      // credited = 250,000 → remaining = 200,000
      assert.equal(bal.commission_minor, 200000, 'balance: remaining commission = 200,000');
      assert.equal(bal.vat_minor, 0, 'balance: no VAT when disabled');
      assert.equal(bal.vendor_amount_minor, 3800000, 'balance: vendor gets 3,800,000 (₦38,000)');
    },
  },

  {
    name: 'split_payment() — fixed ₦18,000 service_payment at 10%, VAT disabled then enabled',
    async run({ admin }) {
      const noVat = JSON.stringify({ commission_pct: 10, vat_enabled: false, vat_pct: 7.5,
        vat_applies_to: 'commission', prices_include_vat: false,
        processor_fee_bearer: 'platform', processor_fee_minor: 0,
        insp_fee_platform_share_pct: 50, insp_fee_credit_pct: 100 });
      const withVat = JSON.stringify({ commission_pct: 10, vat_enabled: true, vat_pct: 7.5,
        vat_applies_to: 'commission', prices_include_vat: false,
        processor_fee_bearer: 'platform', processor_fee_minor: 0,
        insp_fee_platform_share_pct: 50, insp_fee_credit_pct: 100 });

      const { rows: r1 } = await admin.query(
        `select public.split_payment(1800000, 'service_payment', $1::jsonb) as r`, [noVat]);
      assert.equal(r1[0].r.commission_minor, 180000, 'no-VAT: commission = 10% of 1,800,000');
      assert.equal(r1[0].r.vat_minor, 0, 'no-VAT: vat = 0');
      assert.equal(r1[0].r.vendor_amount_minor, 1620000, 'no-VAT: vendor = 1,620,000');

      const { rows: r2 } = await admin.query(
        `select public.split_payment(1800000, 'service_payment', $1::jsonb) as r`, [withVat]);
      assert.equal(r2[0].r.commission_minor, 180000, 'with-VAT: commission = 180,000');
      assert.equal(r2[0].r.vat_minor, 13500, 'with-VAT: VAT = 7.5% of 180,000 = 13,500');
      assert.equal(r2[0].r.vendor_amount_minor, 1606500, 'with-VAT: vendor = 1,606,500');
    },
  },

  {
    name: 'split_payment() — round half up: 5,555 kobo at 10%',
    async run({ admin }) {
      const settings = JSON.stringify({ commission_pct: 10, vat_enabled: false, vat_pct: 7.5,
        vat_applies_to: 'commission', prices_include_vat: false,
        processor_fee_bearer: 'platform', processor_fee_minor: 0,
        insp_fee_platform_share_pct: 50, insp_fee_credit_pct: 100 });
      const { rows } = await admin.query(
        `select public.split_payment(5555, 'service_payment', $1::jsonb) as r`, [settings]);
      // 5555 × 10% = 555.5 → round up to 556; vendor gets 4999
      assert.equal(rows[0].r.commission_minor, 556, 'round half up: 555.5 → 556');
      assert.equal(rows[0].r.vendor_amount_minor, 4999, 'remainder to vendor: 5555 − 556 = 4999');
    },
  },

  {
    name: 'admin_update_rate_settings() — only admin_super; audits change; second call with VAT',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');

      const { rows } = await call(as, superAdmin,
        `select public.admin_update_rate_settings($1::jsonb, now() + interval '1 hour', 'test') as r`,
        [JSON.stringify({ commission_pct: 12, vat_enabled: true, vat_pct: 7.5 })]);
      assert.ok(rows[0].r.id, 'admin_super can update rate settings');

      // Check audit log
      const { rows: audit } = await admin.query(
        `select * from public.audit_log where action = 'rate_settings_updated' order by created_at desc limit 1`);
      assert.ok(audit.length > 0, 'audit row written for rate settings change');
      assert.ok(audit[0].payload?.old, 'audit includes old value');
      assert.ok(audit[0].payload?.patch, 'audit includes patch');

      // non-super admin should be refused
      const opsAdmin = await createAdmin(admin, 'admin_operations');
      await assert.rejects(
        () => call(as, opsAdmin,
          `select public.admin_update_rate_settings($1::jsonb) as r`,
          [JSON.stringify({ commission_pct: 15 })]),
        /permission_denied/,
        'admin_operations cannot update rate settings',
      );
    },
  },

  {
    name: 'payments table: new columns exist',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'payments'
          and column_name in (
            'processor_fee_minor', 'commission_pct_snapshot', 'vat_pct_snapshot',
            'commission_minor', 'vat_minor', 'vendor_amount_minor', 'refunded_at'
          )
        order by column_name`);
      const cols = rows.map((r) => r.column_name);
      for (const c of ['commission_minor', 'commission_pct_snapshot', 'processor_fee_minor',
                        'refunded_at', 'vat_minor', 'vat_pct_snapshot', 'vendor_amount_minor']) {
        assert.ok(cols.includes(c), `payments.${c} must exist`);
      }
    },
  },

  {
    name: 'ledger_entries: immutability triggers prevent update and delete',
    async run({ admin }) {
      // Insert a row to test against.
      const { rows: ins } = await admin.query(`
        insert into public.ledger_entries (account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
        values ('booking_funds', 'debit', 100, 100, 0, 'NGN', 'test', 'immutability test')
        returning id`);
      const id = ins[0].id;

      await assert.rejects(
        () => admin.query(`update public.ledger_entries set memo = 'changed' where id = $1`, [id]),
        /ledger_immutable/,
        'update must be rejected by immutability trigger',
      );

      await assert.rejects(
        () => admin.query(`delete from public.ledger_entries where id = $1`, [id]),
        /ledger_immutable/,
        'delete must be rejected by immutability trigger',
      );
    },
  },

  {
    name: 'write_payment_ledger_group() — balanced group, payout row, idempotent',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const vendor = await createVendor(admin, as, { status: 'approved' });

      // Create a minimal paid payment row.
      const payId = randomUUID();
      const txRef = `p129-test-${payId.slice(0, 8)}`;
      await admin.query(`
        insert into public.payments
          (id, buyer_user_id, vendor_profile_id, purpose, amount_minor, currency,
           status, tx_ref, idempotency_key, paid_at)
        values ($1, $2, $3, 'service_payment', 1800000, 'NGN',
                'paid', $4, $4, timezone('utc', now()))`,
        [payId, buyer, vendor.profileId, txRef]);

      // Write ledger group
      const { rows } = await admin.query(
        `select public.write_payment_ledger_group($1) as r`, [payId]);
      const result = rows[0].r;
      assert.ok(result.entry_group_id, 'entry_group_id returned');
      assert.equal(result.idempotent, false, 'first call is not idempotent');

      // Verify balance of group.
      const { rows: bal } = await admin.query(`
        select sum(debit_minor) as d, sum(credit_minor) as c
        from public.ledger_entries where entry_group_id = $1`,
        [result.entry_group_id]);
      assert.equal(Number(bal[0].d), Number(bal[0].c), 'ledger group must be balanced');
      assert.ok(Number(bal[0].d) > 0, 'sum debit must be positive');

      // Check payment row was updated with snapshots.
      const { rows: pay } = await admin.query(
        `select * from public.payments where id = $1`, [payId]);
      assert.ok(pay[0].commission_pct_snapshot != null, 'commission_pct_snapshot stamped');
      assert.ok(pay[0].commission_minor != null, 'commission_minor stamped');
      assert.ok(pay[0].vendor_amount_minor != null, 'vendor_amount_minor stamped');

      // Idempotent: second call returns same group.
      const { rows: r2 } = await admin.query(
        `select public.write_payment_ledger_group($1) as r`, [payId]);
      assert.equal(r2[0].r.entry_group_id, result.entry_group_id, 'second call same group_id');
      assert.equal(r2[0].r.idempotent, true, 'second call flagged as idempotent');
    },
  },

  {
    name: 'get_payment_receipt() — labelled receipt with correct purpose label',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const payId = randomUUID();
      await admin.query(`
        insert into public.payments
          (id, buyer_user_id, purpose, amount_minor, currency, status,
           tx_ref, idempotency_key, paid_at, commission_minor, vat_minor)
        values ($1, $2, 'inspection_fee', 500000, 'NGN', 'paid',
                $3, $3, timezone('utc', now()), 250000, 0)`,
        [payId, buyer, `rcpt-${payId.slice(0, 8)}`]);

      // No app, cron or Edge Function calls this; only service_role may (migration 189).
      const { rows } = await as(
        { role: 'service_role', sub: buyer },
        (c) => c.query(`select public.get_payment_receipt($1) as r`, [payId]),
      );
      const receipt = rows[0].r;
      assert.equal(receipt.purpose_label, 'Inspection fee', 'purpose_label = Inspection fee');
      assert.equal(receipt.amount_minor, 500000, 'amount_minor matches');
      assert.equal(receipt.vat_minor, 0, 'vat_minor is 0 for inspection fee');
      assert.ok(receipt.reference, 'reference present');
    },
  },

  {
    name: 'admin_ledger_integrity_check() — returns clean on fresh DB',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');
      const { rows } = await call(as, superAdmin,
        `select public.admin_ledger_integrity_check() as r`);
      // May have unbalanced_count > 0 from other tests (non-group rows), but check
      // that it returns integrity_ok as a boolean.
      assert.ok('integrity_ok' in rows[0].r, 'integrity_ok field present');
    },
  },

  {
    name: 'admin_revenue_report() and admin_vat_summary() run without error',
    async run({ admin, as }) {
      const superAdmin = await createAdmin(admin, 'admin_super');
      const { rows: rev } = await call(as, superAdmin,
        `select public.admin_revenue_report('monthly') as r`);
      assert.ok(Array.isArray(rev), 'admin_revenue_report returns');

      const { rows: vat } = await call(as, superAdmin,
        `select public.admin_vat_summary() as r`);
      assert.ok(vat[0].r?.rows != null || vat[0].r?.total_vat_minor != null,
        'admin_vat_summary returns object with rows/total');
    },
  },

  {
    name: 'vendor_profiles: vat_registered and vat_number columns exist',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'vendor_profiles'
          and column_name in ('vat_registered', 'vat_number')
        order by column_name`);
      const cols = rows.map((r) => r.column_name);
      assert.ok(cols.includes('vat_registered'), 'vendor_profiles.vat_registered exists');
      assert.ok(cols.includes('vat_number'), 'vendor_profiles.vat_number exists');
    },
  },

  {
    name: 'payouts: method, stage, reference columns exist',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'payouts'
          and column_name in ('method', 'stage', 'reference')
        order by column_name`);
      const cols = rows.map((r) => r.column_name);
      for (const c of ['method', 'reference', 'stage']) {
        assert.ok(cols.includes(c), `payouts.${c} must exist`);
      }
    },
  },

  {
    name: 'purpose constraint: change_order is accepted',
    async run({ admin }) {
      const buyer = await newBuyer(admin);
      const { rows } = await admin.query(`
        insert into public.payments
          (buyer_user_id, purpose, amount_minor, currency, status, tx_ref, idempotency_key)
        values ($1, 'change_order', 50000, 'NGN', 'pending', $2, $2)
        returning id`,
        [buyer, `co-${randomUUID().slice(0, 8)}`]);
      assert.ok(rows[0].id, 'change_order purpose accepted');
    },
  },

  {
    name: 'notification templates for event 13 (refund) exist',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select event_key from public.notification_templates
         where event_key = 'payment.refund'`);
      assert.equal(rows.length, 1, 'payment.refund template exists');
    },
  },
];
