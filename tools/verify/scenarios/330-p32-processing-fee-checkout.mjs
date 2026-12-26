import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { asAnon, svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Processing fee: the formula, the choice at checkout, the snapshot and the admin figures';

const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const ceilDiv = (a, b) => (a + b - 1n) / b;
/** The formula, computed here independently of the database. */
const gross = (net, bps, vat = 750, line = 0) =>
  Number(ceilDiv(BigInt(net) * 1000000000000n, 1000000000000n - BigInt(bps) * BigInt(10000 + vat) * BigInt(10000 + line)));
/** What is charged: the formula, rounded up to the whole naira. */
const charged = (...args) => Math.ceil(gross(...args) / 100) * 100;

async function invoice(ctx) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1500000 });
  const { bookingId } = await choose(ctx, world, quote);
  const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
  const row = (await ctx.admin.query('select * from public.payments where id = $1', [made.payment_id])).rows[0];
  return { world, bookingId, id: made.payment_id, amount: row.amount_minor, row };
}
const processing = (ctx, who, id) => one(ctx, who, 'select public.get_payment_processing($1) as r', [id]);
const prepare = (ctx, who, id, group) => one(ctx, who, 'select public.prepare_payment_charge($1, $2) as r', [id, group]);
const update = (ctx, who, patch, note = 'fee test') =>
  call(ctx.as, who, 'select public.admin_update_rate_settings($1::jsonb, null, $2)', [JSON.stringify(patch), note]);
const DEFAULTS = {
  proc_fee_local_bps: 200, proc_fee_intl_bps: 480, proc_fee_purposes: { service_payment: true },
  proc_methods_local: ['card', 'banktransfer', 'ussd'], bank_transfer_max_minor: 50000000, proc_fee_is_vatable: false,
};

export const tests = [
  {
    name: 'the fee line covers the provider fee and its VAT by less than one naira, for any amount',
    async run(ctx) {
      const amounts = [1, 2, 99, 100, 10000, 1500000, 1522500, 10000000, 51000000, 123456789, 900000001];
      for (let i = 1; i <= 200; i += 1) amounts.push(i * 7919 + 13);
      for (const bps of [200, 480]) {
        const rows = (await svc(ctx.as, `select a::bigint as net, public.processing_gross_minor(a, $1, 750) as g from unnest($2::bigint[]) a`, [bps, amounts])).rows;
        for (const r of rows) {
          const net = Number(r.net);
          const g = Number(r.g);
          assert.equal(g, gross(net, bps), `${net} at ${bps}`);
          // The provider takes its percentage of the whole charge, then VAT on that.
          const fee = Math.round((g * bps) / 10000);
          const cost = fee + Math.round((fee * 750) / 10000);
          const spare = g - net - cost;
          assert.ok(spare >= -1 && spare < 100, `${net} at ${bps}: ${spare}`);
        }
      }
    },
  },
  {
    name: 'each choice is priced at its own rate with its own methods, and the charge amount is stored on the attempt',
    async run(ctx) {
      const c = await invoice(ctx);
      assert.equal(c.row.processing_snapshot.enabled, true);
      const p = await processing(ctx, c.world.buyer, c.id);
      assert.deepEqual(p.options.map((o) => [o.group, o.total_minor]), [['local', charged(c.amount, 200)], ['international', charged(c.amount, 480)]]);
      assert.deepEqual(p.options[0].methods, ['card', 'banktransfer', 'ussd']);
      assert.deepEqual(p.options[1].methods, ['card']);
      const intl = await prepare(ctx, c.world.buyer, c.id, 'international');
      assert.equal(intl.charge_minor, charged(c.amount, 480));
      const local = await prepare(ctx, c.world.buyer, c.id, 'local');
      assert.equal(local.charge_minor, charged(c.amount, 200));
      assert.notEqual(local.tx_ref, intl.tx_ref);
      const after = (await ctx.admin.query('select amount_minor, processing_fee_minor, processing_method_group from public.payments where id = $1', [c.id])).rows[0];
      assert.deepEqual(after, { amount_minor: c.amount, processing_fee_minor: local.charge_minor - c.amount, processing_method_group: 'local' });
      const other = await makeWorld(ctx);
      await assert.rejects(() => processing(ctx, other.buyer, c.id), /not_authorised/);
      await assert.rejects(() => prepare(ctx, other.buyer, c.id, 'local'), /invoice_forbidden/);
      await assert.rejects(() => asAnon(ctx.as, 'select public.prepare_payment_charge($1, $2)', [c.id, 'local']), /permission denied/);
    },
  },
  {
    name: 'a change applies to new invoices only; a switched-off purpose is charged exactly the price; transfer has a limit; VAT can be turned on',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const old = await invoice(ctx);
      try {
        await update(ctx, sup, { proc_fee_local_bps: 300 });
        const fresh = await invoice(ctx);
        assert.equal((await processing(ctx, old.world.buyer, old.id)).options[0].total_minor, charged(old.amount, 200));
        assert.equal((await processing(ctx, fresh.world.buyer, fresh.id)).options[0].total_minor, charged(fresh.amount, 300));
        await update(ctx, sup, { proc_fee_purposes: { service_payment: false } });
        const off = await invoice(ctx);
        assert.deepEqual((await processing(ctx, off.world.buyer, off.id)).options, []);
        assert.equal((await prepare(ctx, off.world.buyer, off.id, 'international')).charge_minor, off.amount);
        await update(ctx, sup, { proc_fee_purposes: { service_payment: true }, bank_transfer_max_minor: 1000000 });
        const big = await invoice(ctx);
        const local = (await processing(ctx, big.world.buyer, big.id)).options[0];
        assert.equal(local.transfer_unavailable, true);
        assert.deepEqual(local.methods, ['card', 'ussd']);
        await update(ctx, sup, { proc_fee_is_vatable: true });
        const vat = await invoice(ctx);
        const o = (await processing(ctx, vat.world.buyer, vat.id)).options[0];
        assert.equal(o.total_minor, charged(vat.amount, 300, 750, 750));
        const a = await prepare(ctx, vat.world.buyer, vat.id, 'local');
        const row = (await ctx.admin.query('select processing_fee_minor f, processing_fee_vat_minor v from public.payments where id = $1', [vat.id])).rows[0];
        assert.equal(row.f, a.charge_minor - vat.amount);
        assert.equal(row.v, Math.round((row.f * 750) / 10750));
      } finally {
        await update(ctx, sup, DEFAULTS);
      }
    },
  },
  {
    name: 'only a super admin changes a figure, with a reason and inside bounds, and it is audited',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const c = await invoice(ctx);
      for (const who of [ops, c.world.buyer]) {
        await assert.rejects(() => update(ctx, who, { proc_fee_local_bps: 250 }), /permission_denied/);
        await assert.rejects(() => call(ctx.as, who, "select public.admin_set_payment_price('credit_pack_minor', 200000, 'test')"), /permission_denied/);
        await assert.rejects(() => call(ctx.as, who, "select public.admin_set_fee_limit('a', 'b', '', 1, 2, 'test')"), /permission_denied/);
      }
      await assert.rejects(() => asAnon(ctx.as, "select public.admin_update_rate_settings('{}'::jsonb)"), /permission denied/);
      await assert.rejects(() => asAnon(ctx.as, "select public.admin_preview_payment(100, 'service_payment')"), /permission denied/);
      await assert.rejects(() => update(ctx, sup, { proc_fee_local_bps: 250 }, ''), /reason_required/);
      for (const patch of [{ proc_fee_local_bps: 1001 }, { proc_fee_intl_bps: -1 }, { shortfall_wait_hours: 0 },
        { commission_pct: 80 }, { proc_methods_local: [] }, { proc_methods_intl: ['cash'] },
        { proc_fee_refund_policy: { dispute: 'sometimes' } }]) {
        await assert.rejects(() => update(ctx, sup, patch), /out_of_bounds/, JSON.stringify(patch));
      }
      await assert.rejects(() => call(ctx.as, sup, "select public.admin_set_payment_price('credit_pack_minor', 5, 'test')"), /out_of_bounds/);
      await update(ctx, sup, { proc_fee_intl_bps: 500 }, 'provider letter');
      try {
        const audit = (await ctx.admin.query("select actor, payload from public.audit_log where action = 'payment_figures_changed' and table_name = 'rate_settings' order by created_at desc limit 1")).rows[0];
        assert.equal(audit.actor, sup.userId);
        assert.deepEqual([audit.payload.old.proc_fee_intl_bps, audit.payload.new.proc_fee_intl_bps, audit.payload.reason], [480, 500, 'provider letter']);
        // A later change to an older figure keeps the newer ones.
        await update(ctx, sup, { commission_pct: 10 });
        const now = (await ctx.admin.query('select proc_fee_intl_bps n from public.get_active_rate_settings()')).rows[0];
        assert.equal(now.n, 500);
        const preview = await one(ctx, sup, "select public.admin_preview_payment(1500000, 'service_payment') as r");
        assert.equal(preview.international.total_minor, charged(preview.price_minor, 500));
        assert.equal(preview.local.total_minor, charged(preview.price_minor, 200));
      } finally {
        await update(ctx, sup, DEFAULTS);
      }
    },
  },
  {
    name: 'every purpose has its own switch; off gives exactly the price',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const purposes = ['booking', 'inspection_fee', 'job_balance', 'milestone', 'booking_fee', 'service_payment',
        'inspection_balance', 'change_order', 'plan', 'buyer_starter', 'vendor_pro', 'credit_topup', 'staged_fee'];
      try {
        for (const purpose of purposes) {
          const preview = async () => one(ctx, sup, 'select public.admin_preview_payment(1500000, $1) as r', [purpose]);
          await update(ctx, sup, { proc_fee_purposes: { [purpose]: false } });
          const off = await preview();
          assert.deepEqual([off.local.total_minor, off.local.fee_minor, off.international.total_minor],
            [off.price_minor, 0, off.price_minor], purpose);
          await update(ctx, sup, { proc_fee_purposes: { [purpose]: true } });
          const on = await preview();
          assert.equal(on.price_minor, off.price_minor, purpose);
          assert.equal(on.local.total_minor, charged(on.price_minor, 200), purpose);
        }
      } finally {
        await update(ctx, sup, DEFAULTS);
      }
    },
  },
  {
    name: 'the rollbacks of 270 to 273 run and the migrations apply again',
    async run(ctx) {
      const names = ['270_processing_fee_settings_and_charge', '271_processing_fee_check_after_payment',
        '272_processing_fee_refunds_and_reports', '273_payment_figures_super_admin_only',
        // Later layers over the same functions come off first and go back last.
        '280_payout_fee_vendor', '281_round_total_to_naira', '282_fixed_fee_per_payment',
        '284_settlement_visible', '285_payout_release_clarity',
        '286_provider_settlement_is_payment_in', '287_payout_fee_on_every_route', '288_payout_method_choice', '289_payout_handling_record', '292_payout_fee_note'].map((n) => `20261211000${n}`);
      // Run inside a transaction that is undone: a connection that saw the columns dropped keeps a stale row type.
      await ctx.admin.query('begin');
      try {
        const found = async () => (await ctx.admin.query("select to_regprocedure('public.prepare_payment_charge(uuid, text)') as f")).rows[0].f;
        for (const n of [...names].reverse()) await ctx.admin.query(sqlFile('rollbacks', `${n}.down.sql`));
        assert.equal(await found(), null);
        for (const n of names) await ctx.admin.query(sqlFile('migrations', `${n}.sql`));
        assert.notEqual(await found(), null);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
