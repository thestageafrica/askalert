/**
 * Scenario 94: Prompt 129D — Invoice-first checkout
 * Tests: pay_sequences, payment_attempts, create_payment_invoice,
 *        get_payment_invoice, cancel_payment_invoice, prepare_payment_attempt,
 *        expire_stale_invoices, status constraint, supersession.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));

export const title = 'Prompt 129D: Invoice-first checkout';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p129d.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P129D Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

export const tests = [
  // 1. New columns on payments
  {
    name: 'payments: new columns exist',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'payments'
            and column_name in ('pay_number','breakdown_snapshot','expires_at','cancelled_at','superseded_by')
         order by column_name`,
      );
      const cols = rows.map((r) => r.column_name);
      assert.ok(cols.includes('pay_number'),           'pay_number column missing');
      assert.ok(cols.includes('breakdown_snapshot'),   'breakdown_snapshot column missing');
      assert.ok(cols.includes('expires_at'),           'expires_at column missing');
      assert.ok(cols.includes('cancelled_at'),         'cancelled_at column missing');
      assert.ok(cols.includes('superseded_by'),        'superseded_by column missing');
    },
  },

  // 2. payment_attempts table exists
  {
    name: 'payment_attempts table: exists with correct schema',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'payment_attempts'
            and column_name in ('id','payment_id','tx_ref','checkout_url','status','flw_tx_id')
         order by column_name`,
      );
      const cols = rows.map((r) => r.column_name);
      assert.ok(cols.includes('id'),           'id missing');
      assert.ok(cols.includes('payment_id'),   'payment_id missing');
      assert.ok(cols.includes('tx_ref'),       'tx_ref missing');
      assert.ok(cols.includes('checkout_url'), 'checkout_url missing');
      assert.ok(cols.includes('status'),       'status missing');
    },
  },

  // 3. pay_sequences table + get_next_pay_number()
  {
    name: 'get_next_pay_number: returns PAY-YYYY-NNNNNN format',
    async run({ admin }) {
      const { rows } = await admin.query(`select public.get_next_pay_number() as n`);
      const n = rows[0].n;
      assert.match(n, /^PAY-\d{4}-\d{6}$/, `pay_number format wrong: ${n}`);
    },
  },

  // 4. Sequential numbers
  {
    name: 'get_next_pay_number: sequential, no gaps',
    async run({ admin }) {
      const { rows: r1 } = await admin.query(`select public.get_next_pay_number() as n`);
      const { rows: r2 } = await admin.query(`select public.get_next_pay_number() as n`);
      const seq1 = parseInt(r1[0].n.split('-')[2], 10);
      const seq2 = parseInt(r2[0].n.split('-')[2], 10);
      assert.equal(seq2, seq1 + 1, 'Sequence not incrementing');
    },
  },

  // 5. purpose_config() helper
  {
    name: 'purpose_config: returns correct label for buyer_starter',
    async run({ admin }) {
      const { rows } = await admin.query(`select public.purpose_config('buyer_starter') as cfg`);
      const cfg = rows[0].cfg;
      assert.equal(cfg.label, 'Buyer Starter pass');
      assert.equal(cfg.expiry_hours, 24);
      assert.equal(cfg.audience, 'buyer');
    },
  },

  // 6. create_payment_invoice: buyer_starter
  {
    name: 'create_payment_invoice: creates pending_payment row for buyer_starter',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const result = rows[0].result;
      assert.ok(result.payment_id,        'payment_id missing');
      assert.ok(result.pay_number,        'pay_number missing');
      assert.match(result.pay_number, /^PAY-\d{4}-\d{6}$/);
      assert.ok(result.total_minor > 0,   'total_minor should be > 0');
      assert.equal(result.status, 'pending_payment');
      assert.ok(result.expires_at,        'expires_at missing');

      // Verify the row in the DB
      const { rows: dbRows } = await admin.query(
        `select status, pay_number, breakdown_snapshot, expires_at
           from public.payments where id = $1`,
        [result.payment_id],
      );
      assert.equal(dbRows[0].status, 'pending_payment');
      assert.ok(dbRows[0].pay_number);
      assert.ok(dbRows[0].breakdown_snapshot);
      assert.ok(dbRows[0].expires_at);
    },
  },

  // 7. Breakdown snapshot structure
  {
    name: 'create_payment_invoice: breakdown_snapshot has required fields',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows } = await call(as, buyerId,
        `select public.create_payment_invoice('credit_topup', '{}') as result`,
      );
      const bd = rows[0].result.breakdown;
      assert.ok(Array.isArray(bd.line_items), 'line_items not array');
      assert.ok(bd.line_items.length > 0,     'line_items empty');
      assert.ok(typeof bd.total_minor === 'number');
      assert.ok(typeof bd.net_minor === 'number');
      assert.ok(typeof bd.vat_enabled === 'boolean');
      assert.ok(bd.currency === 'NGN');
    },
  },

  // 8. get_payment_invoice: buyer can read own invoice
  {
    name: 'get_payment_invoice: buyer can read their own invoice',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      const { rows: gr } = await call(as, buyerId,
        `select public.get_payment_invoice($1) as inv`,
        [paymentId],
      );
      const inv = gr[0].inv;
      assert.equal(inv.id, paymentId);
      assert.equal(inv.status, 'pending_payment');
      assert.ok(inv.pay_number);
      assert.ok(inv.breakdown);
      assert.equal(inv.audience, 'buyer');
    },
  },

  // 9. get_payment_invoice: different buyer cannot read another's invoice
  {
    name: 'get_payment_invoice: other buyer cannot read the invoice',
    async run({ admin, as }) {
      const buyerA = await newBuyer(admin);
      const buyerB = await newBuyer(admin);

      const { rows: cr } = await call(as, buyerA,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      await assert.rejects(
        () => call(as, buyerB, `select public.get_payment_invoice($1) as inv`, [paymentId]),
        (err) => {
          assert.ok(
            err.message?.includes('invoice_forbidden') || err.message?.includes('invoice_not_found'),
            `Expected forbidden, got: ${err.message}`,
          );
          return true;
        },
      );
    },
  },

  // 10. Supersession: second invoice supersedes first
  {
    name: 'create_payment_invoice: second call for same purpose supersedes first',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);

      const { rows: r1 } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const first = r1[0].result.payment_id;

      const { rows: r2 } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const second = r2[0].result.payment_id;

      assert.notEqual(first, second, 'Should create a new payment row');

      // First should now be cancelled
      const { rows } = await admin.query(
        `select status from public.payments where id = $1`, [first],
      );
      assert.equal(rows[0].status, 'cancelled', 'First invoice should be cancelled');
    },
  },

  // 11. cancel_payment_invoice
  {
    name: 'cancel_payment_invoice: buyer can cancel unpaid invoice',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('credit_topup', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      await call(as, buyerId,
        `select public.cancel_payment_invoice($1) as r`, [paymentId],
      );

      const { rows } = await admin.query(
        `select status, cancelled_at from public.payments where id = $1`, [paymentId],
      );
      assert.equal(rows[0].status, 'cancelled');
      assert.ok(rows[0].cancelled_at);
    },
  },

  // 12. cancel_payment_invoice: cannot cancel another user's invoice
  {
    name: 'cancel_payment_invoice: other buyer cannot cancel',
    async run({ admin, as }) {
      const buyerA = await newBuyer(admin);
      const buyerB = await newBuyer(admin);

      const { rows: cr } = await call(as, buyerA,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      await assert.rejects(
        () => call(as, buyerB, `select public.cancel_payment_invoice($1) as r`, [paymentId]),
        (err) => {
          assert.ok(err.message?.includes('forbidden') || err.message?.includes('not_found'));
          return true;
        },
      );
    },
  },

  // 13. prepare_payment_attempt: creates attempt + sets processing status
  {
    name: 'prepare_payment_attempt: creates attempt row for pending_payment invoice',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      const { rows: ar } = await call(as, buyerId,
        `select public.prepare_payment_attempt($1) as a`, [paymentId],
      );
      const a = ar[0].a;
      assert.ok(a.attempt_id,  'attempt_id missing');
      assert.ok(a.tx_ref,      'tx_ref missing');
      assert.ok(a.amount_minor > 0);
      assert.equal(a.idempotent, false);

      // Attempt row in DB
      const { rows: dbA } = await admin.query(
        `select status, tx_ref from public.payment_attempts where id = $1`, [a.attempt_id],
      );
      assert.equal(dbA[0].status, 'open');
      assert.equal(dbA[0].tx_ref, a.tx_ref);

      // Payment status changed to processing
      const { rows: dbP } = await admin.query(
        `select status from public.payments where id = $1`, [paymentId],
      );
      assert.equal(dbP[0].status, 'processing');
    },
  },

  // 14. prepare_payment_attempt: idempotent within 15 min
  {
    name: 'prepare_payment_attempt: reuses open attempt within 15 min',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('credit_topup', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;

      const { rows: a1r } = await call(as, buyerId,
        `select public.prepare_payment_attempt($1) as a`, [paymentId],
      );
      // Inject a checkout_url so idempotent path works
      await admin.query(
        `update public.payment_attempts set checkout_url = 'https://pay.flutterwave.com/test'
          where id = $1`, [a1r[0].a.attempt_id],
      );

      const { rows: a2r } = await call(as, buyerId,
        `select public.prepare_payment_attempt($1) as a`, [paymentId],
      );
      assert.equal(a2r[0].a.idempotent, true);
      assert.equal(a2r[0].a.tx_ref, a1r[0].a.tx_ref, 'Should reuse same tx_ref');
    },
  },

  // 15. expire_stale_invoices: sets expired status
  {
    name: 'expire_stale_invoices: expires past-due invoices',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      // Insert a payment that expired 2 hours ago
      const { rows: ir } = await admin.query(
        `insert into public.payments
           (buyer_user_id, purpose, amount_minor, currency, status, expires_at, pay_number)
         values ($1, 'buyer_starter', 300000, 'NGN', 'pending_payment',
                 now() - interval '2 hours', public.get_next_pay_number())
         returning id`,
        [buyerId],
      );
      const expiredId = ir[0].id;

      await admin.query(`select public.expire_stale_invoices()`);

      const { rows } = await admin.query(
        `select status from public.payments where id = $1`, [expiredId],
      );
      assert.equal(rows[0].status, 'expired');
    },
  },

  // 16. Status constraint: all new values accepted
  {
    name: 'payments status constraint: all P129D values valid',
    async run({ admin }) {
      const buyerId = await newBuyer(admin);
      const statuses = ['draft', 'pending_payment', 'processing', 'failed', 'expired', 'cancelled', 'partially_refunded'];
      for (const s of statuses) {
        const { rows } = await admin.query(
          `insert into public.payments
             (buyer_user_id, purpose, amount_minor, currency, status)
           values ($1, 'buyer_starter', 100, 'NGN', $2)
           returning id`,
          [buyerId, s],
        );
        assert.ok(rows[0].id, `Status '${s}' rejected by constraint`);
      }
    },
  },

  // 17. App settings for expiry
  {
    name: 'app_settings: invoice expiry settings present',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select key from public.app_settings
          where key in ('payment.invoice_expiry_hours','payment.service_payment_expiry_hours')
         order by key`,
      );
      assert.equal(rows.length, 2, 'Both expiry settings should exist');
    },
  },

  // 18. Invalid purpose rejected
  {
    name: 'create_payment_invoice: invalid purpose raises error',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      await assert.rejects(
        () => call(as, buyerId,
          `select public.create_payment_invoice('nonexistent_purpose', '{}') as result`,
        ),
        (err) => {
          assert.ok(err.message?.includes('invalid_purpose'), `Expected invalid_purpose, got: ${err.message}`);
          return true;
        },
      );
    },
  },

  // 19. inspect_booking reference required for inspection_fee
  {
    name: 'create_payment_invoice: inspection_fee without ref_ids raises error',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      await assert.rejects(
        () => call(as, buyerId,
          `select public.create_payment_invoice('inspection_fee', '{}') as result`,
        ),
        (err) => {
          assert.ok(
            err.message?.includes('inspection_booking_id required') ||
            err.message?.includes('inspection_not_found'),
            `Unexpected error: ${err.message}`,
          );
          return true;
        },
      );
    },
  },

  // 20. Paid invoice: tax invoice number not on payment_invoice until paid
  {
    name: 'get_payment_invoice: invoice_number is null while unpaid',
    async run({ admin, as }) {
      const buyerId = await newBuyer(admin);
      const { rows: cr } = await call(as, buyerId,
        `select public.create_payment_invoice('buyer_starter', '{}') as result`,
      );
      const paymentId = cr[0].result.payment_id;
      const { rows: gr } = await call(as, buyerId,
        `select public.get_payment_invoice($1) as inv`, [paymentId],
      );
      assert.equal(gr[0].inv.invoice_number, null, 'Tax invoice_number must be null while unpaid');
    },
  },
];
