/**
 * Scenario 138: Flutterwave reference hardening
 *   1. A 25-digit flw_ref applies successfully (no bigint overflow) and the numeric id is kept apart.
 *   2. Payments with no reference write null, and two of them do not collide.
 *   3. A payment_id that does not own the tx_ref is refused and nothing changes.
 *   4. Replaying the apply changes nothing.
 *   5. Provider fees are kept as evidence and the actual collection fee is recorded once.
 *   6. A reference already held by another payment does not fail the apply.
 *   7. Exactly one signature of service_apply_flutterwave_charge exists, and only service_role runs it.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const title = 'Flutterwave reference hardening: long flw_ref, null refs, ownership, replay, fees';

async function newBuyer(admin) {
  const uid = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@p138.test`]);
  await admin.query(
    `insert into public.profiles (id, display_name, phone_e164)
     values ($1, 'P138 Buyer', $2) on conflict (id) do nothing`,
    [uid, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return uid;
}

let seq = 0;
async function newPayment(admin, buyerId) {
  seq += 1;
  const txRef = `aa_p138_${Date.now()}_${seq}`;
  const { rows } = await admin.query(
    `insert into public.payments (
       buyer_user_id, provider, purpose, amount_minor, currency,
       status, description, pay_number, breakdown_snapshot,
       expires_at, net_minor, gross_minor, vat_minor
     ) values ($1, 'flutterwave', 'buyer_starter', 322500, 'NGN',
       'pending_payment', 'Buyer Starter pass', $2,
       '{"purpose":"buyer_starter","total_minor":322500,"vat_enabled":true,"vat_pct":7.5,"vat_inclusive":false,"vat_minor":22500,"net_minor":300000,"line_items":[]}'::jsonb,
       now() + interval '24 hours', 300000, 322500, 22500)
     returning id`,
    [buyerId, `PAY-2026-P138${String(seq).padStart(2, '0')}`],
  );
  const id = rows[0].id;
  await admin.query(`insert into public.payment_attempts (payment_id, tx_ref) values ($1, $2)`, [id, txRef]);
  await admin.query(`update public.payments set status = 'processing' where id = $1`, [id]);
  return { id, txRef };
}

const APPLY = `select public.service_apply_flutterwave_charge(
  p_tx_ref := $1, p_provider_ref := $2, p_provider_event_id := $3, p_amount_minor := 322500,
  p_currency := 'NGN', p_flw_status := 'successful', p_flw_tx_id := $4,
  p_app_fee_minor := $5, p_merchant_fee_minor := $6, p_amount_settled_minor := $7,
  p_requested_payment_id := $8) as r`;

const payment = async (admin, id) =>
  (await admin.query(
    `select status, provider_ref, flw_tx_id, provider_app_fee_minor, provider_merchant_fee_minor,
            provider_settled_minor from public.payments where id = $1`, [id])).rows[0];

export const tests = [
  {
    name: '1 a 25-digit flw_ref applies; the numeric id is stored in its own column',
    async run({ admin }) {
      const p = await newPayment(admin, await newBuyer(admin));
      const longRef = '1234567890123456789012345';
      const { rows } = await admin.query(APPLY, [p.txRef, longRef, `evt_${randomUUID()}`, 10667563, null, null, null, p.id]);
      assert.equal(rows[0].r.ok, true, JSON.stringify(rows[0].r));
      const row = await payment(admin, p.id);
      assert.equal(row.status, 'paid');
      assert.equal(row.provider_ref, longRef);
      assert.equal(String(row.flw_tx_id), '10667563');
      const att = await admin.query(`select status, flw_tx_id from public.payment_attempts where tx_ref = $1`, [p.txRef]);
      assert.equal(att.rows[0].status, 'completed');
      assert.equal(String(att.rows[0].flw_tx_id), '10667563');
    },
  },
  {
    name: '2 no flw_ref or id writes null, and two such payments do not collide',
    async run({ admin }) {
      const buyer = await newBuyer(admin);
      const a = await newPayment(admin, buyer);
      const b = await newPayment(admin, buyer);
      const ra = await admin.query(APPLY, [a.txRef, '', `evt_${randomUUID()}`, null, null, null, null, a.id]);
      const rb = await admin.query(APPLY, [b.txRef, null, `evt_${randomUUID()}`, null, null, null, null, b.id]);
      assert.equal(ra.rows[0].r.ok, true, JSON.stringify(ra.rows[0].r));
      assert.equal(rb.rows[0].r.ok, true, JSON.stringify(rb.rows[0].r));
      const [pa, pb] = [await payment(admin, a.id), await payment(admin, b.id)];
      assert.equal(pa.status, 'paid');
      assert.equal(pb.status, 'paid');
      assert.equal(pa.provider_ref, null);
      assert.equal(pb.provider_ref, null);
    },
  },
  {
    name: '3 a payment_id that does not own the tx_ref is refused and nothing changes',
    async run({ admin }) {
      const buyer = await newBuyer(admin);
      const owner = await newPayment(admin, buyer);
      const other = await newPayment(admin, buyer);
      const { rows } = await admin.query(APPLY, [owner.txRef, 'REF_MISMATCH', `evt_${randomUUID()}`, 111, null, null, null, other.id]);
      assert.equal(rows[0].r.ok, false);
      assert.equal(rows[0].r.reason, 'payment_mismatch');
      assert.equal((await payment(admin, owner.id)).status, 'processing');
      assert.equal((await payment(admin, other.id)).status, 'processing');
      assert.equal((await payment(admin, owner.id)).provider_ref, null);
    },
  },
  {
    name: '4 replaying the apply changes nothing',
    async run({ admin }) {
      const p = await newPayment(admin, await newBuyer(admin));
      const evt = `evt_${randomUUID()}`;
      const first = await admin.query(APPLY, [p.txRef, 'REF_REPLAY', evt, 222, 4515, 0, 318_000, p.id]);
      assert.equal(first.rows[0].r.ok, true);
      const before = await payment(admin, p.id);
      const events = async () => Number((await admin.query(
        `select count(*)::int as n from public.payment_events where payment_id = $1`, [p.id])).rows[0].n);
      const evBefore = await events();
      const again = await admin.query(APPLY, [p.txRef, 'REF_REPLAY_OTHER', evt, 333, 1, 1, 1, p.id]);
      assert.equal(again.rows[0].r.ok, true);
      assert.deepEqual(await payment(admin, p.id), before);
      assert.equal(await events(), evBefore);
      const fees = await admin.query(`select count(*)::int as n from public.processor_fee_actuals where payment_id = $1`, [p.id]);
      assert.equal(fees.rows[0].n, 1);
    },
  },
  {
    name: '5 provider fees are kept as evidence; the actual collection fee is recorded',
    async run({ admin }) {
      const p = await newPayment(admin, await newBuyer(admin));
      await admin.query(APPLY, [p.txRef, 'REF_FEES', `evt_${randomUUID()}`, 444, 4515, 0, 318_000, p.id]);
      const row = await payment(admin, p.id);
      assert.equal(row.provider_app_fee_minor, 4515);
      assert.equal(row.provider_merchant_fee_minor, 0);
      assert.equal(row.provider_settled_minor, 318_000);
      const fee = await admin.query(`select fee_minor, provider, source from public.processor_fee_actuals where payment_id = $1`, [p.id]);
      assert.equal(fee.rows[0].fee_minor, 4515);
      assert.equal(fee.rows[0].provider, 'flutterwave');
    },
  },
  {
    name: '6 a reference already held by another payment does not fail the apply',
    async run({ admin }) {
      const buyer = await newBuyer(admin);
      const a = await newPayment(admin, buyer);
      const b = await newPayment(admin, buyer);
      await admin.query(APPLY, [a.txRef, 'REF_SHARED', `evt_${randomUUID()}`, null, null, null, null, a.id]);
      const rb = await admin.query(APPLY, [b.txRef, 'REF_SHARED', `evt_${randomUUID()}`, null, null, null, null, b.id]);
      assert.equal(rb.rows[0].r.ok, true, JSON.stringify(rb.rows[0].r));
      assert.equal((await payment(admin, b.id)).status, 'paid');
      assert.equal((await payment(admin, b.id)).provider_ref, null);
    },
  },
  {
    name: '7 exactly one signature exists and only service_role can run it',
    async run({ admin }) {
      const { rows } = await admin.query(`
        select p.oid::regprocedure::text as sig,
               has_function_privilege('anon', p.oid, 'execute') as anon_ok,
               has_function_privilege('authenticated', p.oid, 'execute') as auth_ok,
               has_function_privilege('service_role', p.oid, 'execute') as svc_ok
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'service_apply_flutterwave_charge'`);
      assert.equal(rows.length, 1, `signatures: ${rows.map((r) => r.sig).join(' | ')}`);
      assert.equal(rows[0].anon_ok, false);
      assert.equal(rows[0].auth_ok, false);
      assert.equal(rows[0].svc_ok, true);
    },
  },
];
