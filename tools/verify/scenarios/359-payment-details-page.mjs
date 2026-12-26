import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';
import { paymentPageSchema, searchSchema, linksSchema } from '../../../apps/admin/src/lib/payment-page.ts';

export const title = 'Admin payment page: every kind of payment, its search and links, and who may see or act';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const page = async (ctx, who, id) => {
  const raw = await one(ctx, who, 'select public.admin_payment_page($1) as r', [id]);
  // Parsing with the app's own schema proves every section is there, filled or explicitly empty.
  return { raw: JSON.stringify(raw), ...paymentPageSchema.parse(raw) };
};

let txId = 9600000;
async function pay(ctx, world, paymentId) {
  const charge = await one(ctx, world.buyer, "select public.prepare_payment_charge($1, 'local') as r", [paymentId]);
  const cost = Math.round(charge.charge_minor * 0.0215);
  txId += 1;
  const answer = {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: charge.tx_ref, flw_ref: `FLW-${txId}`, amount: charge.charge_minor / 100,
    app_fee: cost / 100, merchant_fee: 0, payment_type: 'card', card: { country: 'NG' }, amount_settled: (charge.charge_minor - cost) / 100,
  };
  const args = applyArgs(readFlwVerify(answer), answer.tx_ref, `flutterwave:charge.completed:${txId}`);
  const keys = Object.keys(args);
  await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]));
  return charge.charge_minor;
}

async function booking(ctx, type = 'fixed', amount = 1500000) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type, amount });
  const { bookingId } = await choose(ctx, world, quote);
  return { world, bookingId };
}
const make = (ctx, world, bookingId, purpose) =>
  one(ctx, world.buyer, 'select public.create_booking_payment($1, $2, null) as r', [bookingId, purpose]);

export const tests = [
  {
    name: 'a balance payment fills every section; search and links find it; nothing private is in it',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const { world, bookingId } = await booking(ctx);
      const made = await make(ctx, world, bookingId, 'service_payment');
      const total = await pay(ctx, world, made.payment_id);
      const p = await page(ctx, sup, made.payment_id);
      assert.equal(p.money.total_minor, total);
      assert.equal(p.money.price_minor + p.money.processing_fee_minor + p.money.fixed_fee_minor + p.money.rounding_minor, total);
      assert.ok(p.money.ledger.length > 0 && p.money.documents.length > 0 && p.timeline.length >= 3);
      assert.ok(p.people.buyer && p.people.vendor && p.people.request.ref && p.people.booking.id && p.people.quote);
      assert.ok(p.provider.events.length > 0 && p.provider.attempts.length > 0);
      assert.deepEqual(p.refunds, []);
      for (const word of ['budget', 'ceiling', 'payload', 'account_number', 'card_class', 'checkout_url', 'held_body']) {
        assert.equal(p.raw.includes(word), false, word);
      }

      for (const needle of [made.payment_id, p.people.request.ref, p.people.vendor.name, p.header.invoice_number, p.header.reference]) {
        const found = searchSchema.parse(await one(ctx, sup, 'select public.admin_search_payments($1) as r', [needle]));
        assert.ok(found.rows.some((r) => r.id === made.payment_id), `search ${needle}`);
      }
      const [payout] = (await ctx.admin.query('select id from public.payouts where payment_id = $1', [made.payment_id])).rows;
      const byPayout = linksSchema.parse(await one(ctx, sup, "select public.admin_payment_links('payout', $1) as r", [[payout.id]]));
      assert.equal(byPayout[payout.id][0].id, made.payment_id);
      assert.equal(p.payouts.length, 1);
      assert.equal((await one(ctx, sup, "select public.admin_search_payments('no such thing %') as r", [])).total, 0);
      for (const [kind, id] of [['request', p.people.request.id], ['booking', bookingId], ['user', p.people.buyer.user_id], ['vendor', p.people.vendor.id]]) {
        const links = linksSchema.parse(await one(ctx, sup, 'select public.admin_payment_links($1, $2) as r', [kind, [id]]));
        assert.ok(links[id].some((r) => r.id === made.payment_id), kind);
      }
    },
  },
  {
    name: 'a visit fee, a change order and a plan purchase with no request each give a whole page',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const visit = await booking(ctx, 'inspection', 500000);
      const fee = await make(ctx, visit.world, visit.bookingId, 'inspection_fee');
      await pay(ctx, visit.world, fee.payment_id);
      const v = await page(ctx, sup, fee.payment_id);
      assert.equal(v.header.purpose, 'inspection_fee');
      assert.ok(v.people.request && v.people.booking);
      const recent = linksSchema.parse(await one(ctx, sup, "select public.admin_payment_links('recent_visit_fees', '{}') as r", []));
      assert.ok(recent.recent.some((r) => r.id === fee.payment_id));

      // A change order payment has the same shape as any other booking payment.
      await ctx.admin.query("update public.payments set purpose = 'change_order' where id = $1", [fee.payment_id]);
      assert.equal((await page(ctx, sup, fee.payment_id)).header.purpose, 'change_order');

      const vendor = (await ctx.admin.query('select vendor_profile_id as "profileId", vendor_user_id as "userId" from public.bookings where id = $1', [visit.bookingId])).rows[0];
      const plan = (await ctx.admin.query(
        `insert into public.payments (buyer_user_id, vendor_profile_id, provider, purpose, amount_minor, currency, status)
         values ($1, $2, 'sandbox', 'plan', 500000, 'NGN', 'pending') returning id`,
        [vendor.userId, vendor.profileId],
      )).rows[0].id;
      const s = await page(ctx, sup, plan);
      assert.deepEqual([s.people.request, s.people.booking, s.people.visit, s.people.quote, s.people.lead, s.people.conversation_id], [null, null, null, null, null, null]);
      assert.deepEqual([s.payouts, s.refunds, s.money.ledger, s.provider.events], [[], [], [], []]);
      assert.equal(s.header.request_ref, null);
    },
  },
  {
    name: 'a refunded and a failed payment show what happened',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await booking(ctx);
      const made = await make(ctx, c.world, c.bookingId, 'service_payment');
      await pay(ctx, c.world, made.payment_id);
      await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops')", [made.payment_id]);
      const r = await page(ctx, sup, made.payment_id);
      assert.ok(r.refunds.length >= 1 && r.refunds[0].approved_by);
      assert.ok(r.timeline.some((t) => t.step === 'Refund approved'));
      assert.ok(r.audit !== undefined);

      const d = await booking(ctx);
      const failed = await make(ctx, d.world, d.bookingId, 'service_payment');
      await ctx.admin.query("update public.payments set status = 'failed', failed_reason = 'Declined' where id = $1", [failed.payment_id]);
      const f = await page(ctx, sup, failed.payment_id);
      assert.deepEqual([f.header.status, f.provider.failure, f.header.paid_at, f.money.ledger.length], ['failed', 'Declined', null, 0]);
    },
  },
  {
    name: 'anon and non-staff are refused; staff read; only a super admin acts, with a reason',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const { world, bookingId } = await booking(ctx);
      const made = await make(ctx, world, bookingId, 'service_payment');
      await pay(ctx, world, made.payment_id);
      const reads = [
        ['select public.admin_payment_page($1)', [made.payment_id]],
        ['select public.admin_search_payments()', []],
        ["select public.admin_payment_links('booking', $1)", [[bookingId]]],
      ];
      const acts = [
        ["select public.admin_mark_payment_settled($1, 'seen on statement')", [made.payment_id]],
        ["select public.admin_record_chargeback($1, 1000, 0, 'CB-1', 'from provider')", [made.payment_id]],
        ["select public.admin_record_provider_fee_returned($1, 'from provider')", [made.payment_id]],
        ["select public.admin_request_provider_check($1, 'buyer says paid')", [made.payment_id]],
      ];
      for (const [sql, params] of [...reads, ...acts]) {
        await assert.rejects(() => call(ctx.as, world.buyer, sql, params), /permission_denied/, sql);
        await assert.rejects(() => ctx.as({ role: 'anon' }, (db) => db.query(sql, params)), /permission denied/, sql);
      }
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) {
        const staff = await createAdmin(ctx.admin, role);
        for (const [sql, params] of reads) await call(ctx.as, staff, sql, params);
        for (const [sql, params] of acts) await assert.rejects(() => call(ctx.as, staff, sql, params), /permission_denied/, `${role} ${sql}`);
      }
      await assert.rejects(() => call(ctx.as, sup, "select public.admin_request_provider_check($1, 'no')", [made.payment_id]), /reason_required/);
      for (const [sql, params] of acts) await call(ctx.as, sup, sql, params);
      const after = await page(ctx, sup, made.payment_id);
      for (const action of ['payment_marked_settled', 'payment_provider_check']) {
        assert.ok(after.audit.some((a) => a.action === action), action);
      }
    },
  },
  {
    name: 'the rollback removes the page and gives the three actions back, and the migration goes on again',
    async run(ctx) {
      const sql = (kind, end) => readFileSync(new URL('../../../supabase/' + kind + '/20261211000296_payment_details_page' + end, import.meta.url), 'utf8');
      const state = async () => (await ctx.admin.query(
        "select to_regprocedure('public.admin_payment_page(uuid)') is null as gone, to_regprocedure('public.admin_mark_payment_settled_pre296(uuid, text)') is null as unwrapped")).rows[0];
      // Migration 299 wraps the reads and 297 patches these functions, so both come off first and go back on after.
      const reads = (kind, end) => readFileSync(new URL('../../../supabase/' + kind + '/20261211000299_recorded_staff_reads' + end, import.meta.url), 'utf8');
      await ctx.admin.query(reads('rollbacks', '.down.sql'));
      const ids = (kind, end) => readFileSync(new URL('../../../supabase/' + kind + '/20261211000297_readable_record_ids' + end, import.meta.url), 'utf8');
      await ctx.admin.query(ids('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.deepEqual(await state(), { gone: true, unwrapped: true });
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.deepEqual(await state(), { gone: false, unwrapped: false });
      await ctx.admin.query(ids('migrations', '.sql'));
      await ctx.admin.query(reads('migrations', '.sql'));
      const speed = new URL('../../../supabase/migrations/20261211000304_payment_page_speed.sql', import.meta.url);
      await ctx.admin.query(readFileSync(speed, 'utf8'));
      const listIds = new URL('../../../supabase/migrations/20261211000308_record_ids_on_admin_lists.sql', import.meta.url);
      await ctx.admin.query(readFileSync(listIds, 'utf8'));
    },
  },
];
