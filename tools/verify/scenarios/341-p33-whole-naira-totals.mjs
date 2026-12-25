import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Buyer totals are rounded up to the whole naira and still cover the provider fee';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const rates = async (ctx, sup, patch) =>
  call(ctx.as, sup, "select public.admin_update_rate_settings($1::jsonb, null, 'rounding test')", [JSON.stringify(patch)]);
const snapshot = async (ctx) =>
  (await one(ctx, "select public.processing_snapshot_for(r, 'service_payment') s from public.get_active_rate_settings() r")).s;
const lines = async (ctx, s, nets, group) =>
  (await ctx.admin.query('select public.processing_line($1::jsonb, n::integer, $3) l from unnest($2::integer[]) with ordinality as t(n, i) order by i',
    [JSON.stringify(s), nets, group])).rows.map((r) => r.l);

export const tests = [
  {
    name: 'the worked examples at both rates',
    async run(ctx) {
      const s = await snapshot(ctx);
      assert.equal(s.round_to_naira, true);
      const nets = [1522500, 10000000, 51000000];
      assert.deepEqual((await lines(ctx, s, nets, 'local')).map((l) => l.total_minor), [1556000, 10219800, 52120600]);
      assert.deepEqual((await lines(ctx, s, nets, 'international')).map((l) => l.total_minor), [1605400, 10544100, 53774800]);
    },
  },
  {
    name: 'many amounts: a whole naira, under one naira above the formula, and never one kobo short',
    async run(ctx) {
      const s = await snapshot(ctx);
      const nets = Array.from({ length: 1500 }, (_, i) => 100 + i * 33_331 + (i % 7));
      for (const [group, bps] of [['local', 200n], ['international', 480n]]) {
        const got = await lines(ctx, s, nets, group);
        nets.forEach((net, i) => {
          const total = BigInt(got[i].total_minor);
          const d = 10n ** 12n - bps * 10750n * 10000n;
          const exact = (BigInt(net) * 10n ** 12n + d - 1n) / d;
          assert.equal(total % 100n, 0n, String(net));
          assert.ok(total >= exact && total - exact < 100n, `${net} ${group}`);
          // The provider's fee plus VAT on it, rounded up to a kobo, must be inside the fee line.
          const cost = (total * bps * 10750n + 10n ** 8n - 1n) / 10n ** 8n;
          assert.ok(total - cost >= BigInt(net), `${net} ${group} short`);
          assert.equal(got[i].fee_minor, got[i].total_minor - net);
        });
      }
    },
  },
  {
    name: 'the charge and the admin preview use the rounded total; off keeps the kobo; old invoices keep theirs',
    async run(ctx) {
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      const w = await makeWorld(ctx);
      const invoice = async () => (await one(ctx,
        `insert into public.payments (buyer_user_id, purpose, amount_minor, currency, status, tx_ref)
         values ($1, 'service_payment', 1522500, 'NGN', 'pending', 'r' || gen_random_uuid()) returning id`, [w.buyer])).id;
      const charge = async (id) => (await call(ctx.as, w.buyer, "select public.prepare_payment_charge($1, 'local') r", [id])).rows[0].r;
      const preview = async () => (await call(ctx.as, sup, "select public.admin_preview_payment(1522500, 'service_payment') r", [])).rows[0].r;
      try {
        const rounded = await invoice();
        assert.equal((await charge(rounded)).charge_minor % 100, 0);
        const p = await preview();
        assert.deepEqual([p.local.total_minor % 100, p.international.total_minor % 100], [0, 0]);
        await rates(ctx, sup, { round_total_to_naira: false });
        const plain = await invoice();
        const c = await charge(plain);
        assert.notEqual(c.charge_minor % 100, 0);
        assert.equal((await charge(rounded)).charge_minor % 100, 0, 'the earlier invoice keeps its rounding');
        // A later change to another figure keeps the switch off.
        await rates(ctx, sup, { shortfall_wait_hours: 24 });
        assert.equal((await one(ctx, 'select round_total_to_naira v from public.get_active_rate_settings()')).v, false);
      } finally {
        await rates(ctx, sup, { round_total_to_naira: true, shortfall_wait_hours: 24 });
      }
    },
  },
  {
    name: 'only a super admin changes the switch, with a boolean and an audit row',
    async run(ctx) {
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      const ops = (await createAdmin(ctx.admin, 'admin_operations')).userId;
      await assert.rejects(() => rates(ctx, ops, { round_total_to_naira: false }), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_update_rate_settings('{}'::jsonb, null, 'x')")), /permission denied/);
      await assert.rejects(() => rates(ctx, sup, { round_total_to_naira: 'yes' }), /out_of_bounds/);
      try {
        await rates(ctx, sup, { round_total_to_naira: false });
        const a = await one(ctx, "select payload from public.audit_log where actor = $1 and table_name = 'rate_settings' and payload->'new' ? 'round_total_to_naira' order by created_at desc limit 1", [sup]);
        assert.deepEqual([a.payload.old.round_total_to_naira, a.payload.new.round_total_to_naira], [true, false]);
      } finally {
        await rates(ctx, sup, { round_total_to_naira: true });
      }
    },
  },
  {
    name: 'the rollback of 281 runs and the migration applies again',
    async run(ctx) {
      const file = (dir, n) => readFileSync(new URL(`../../../supabase/${dir}/${n}`, import.meta.url), 'utf8');
      // 282 sits on the same functions, so it comes off first and goes back last.
      // Run inside a transaction that is undone: a connection that saw the columns dropped keeps a stale row type.
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(file('rollbacks', '20261211000282_fixed_fee_per_payment.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000281_round_total_to_naira.down.sql'));
        assert.notEqual((await lines(ctx, { enabled: true, local_bps: 200, fee_vat_bps: 750, round_to_naira: true }, [1522500], 'local'))[0].total_minor % 100, 0);
        await ctx.admin.query(file('migrations', '20261211000281_round_total_to_naira.sql'));
        await ctx.admin.query(file('migrations', '20261211000282_fixed_fee_per_payment.sql'));
        assert.equal((await lines(ctx, await snapshot(ctx), [1522500], 'local'))[0].total_minor, 1556000);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
