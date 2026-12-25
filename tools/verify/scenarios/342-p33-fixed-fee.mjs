import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'A fixed fee per payment sits inside the processing fee, for new payments only';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const rates = (ctx, who, patch) =>
  call(ctx.as, who, "select public.admin_update_rate_settings($1::jsonb, null, 'fixed fee test')", [JSON.stringify(patch)]);
const NETS = [100, 1522500, 10000000, 51000000];
const totals = async (ctx) =>
  (await ctx.admin.query(`select public.processing_line(public.processing_snapshot_for(r, 'service_payment'), n::integer, g) l
      from public.get_active_rate_settings() r, unnest($1::integer[]) n, unnest(array['local', 'international']) g
     order by n, g`, [NETS])).rows.map((x) => x.l.total_minor);
const expected = (fixed) => NETS.flatMap((net) => [480n, 200n].map((bps) => {
  const d = 10n ** 12n - bps * 10750n * 10000n;
  const exact = (BigInt(net + fixed) * 10n ** 12n + d - 1n) / d;
  return Number((exact + 99n) / 100n * 100n);
}));

export const tests = [
  {
    name: 'zero leaves every total as it was; a fixed fee is added before the gross-up',
    async run(ctx) {
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      assert.deepEqual(await totals(ctx), expected(0));
      try {
        await rates(ctx, sup, { proc_fee_fixed_minor: 5000 });
        assert.deepEqual(await totals(ctx), expected(5000));
      } finally {
        await rates(ctx, sup, { proc_fee_fixed_minor: 0 });
      }
    },
  },
  {
    name: 'it reaches new payments only and shows only as part of the processing fee',
    async run(ctx) {
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      const w = await makeWorld(ctx);
      const invoice = async () => (await one(ctx,
        `insert into public.payments (buyer_user_id, purpose, amount_minor, currency, status, tx_ref)
         values ($1, 'service_payment', 1522500, 'NGN', 'pending', 'f' || gen_random_uuid()) returning id`, [w.buyer])).id;
      const info = async (id) => (await call(ctx.as, w.buyer, 'select public.get_payment_processing($1) r', [id])).rows[0].r;
      const old = await invoice();
      try {
        await rates(ctx, sup, { proc_fee_fixed_minor: 5000 });
        const fresh = await invoice();
        assert.equal((await info(old)).options[0].total_minor, 1556000);
        const o = (await info(fresh)).options[0];
        assert.equal(o.total_minor, expected(5000)[3]);
        assert.equal(o.fee_minor, o.total_minor - 1522500);
        assert.doesNotMatch(Object.keys(o).join(), /fixed|stamp/i);
        const preview = (await call(ctx.as, sup, "select public.admin_preview_payment(1522500, 'service_payment') r", [])).rows[0].r;
        assert.equal(preview.local.total_minor - preview.price_minor, preview.local.fee_minor);
      } finally {
        await rates(ctx, sup, { proc_fee_fixed_minor: 0 });
      }
    },
  },
  {
    name: 'super admin only, inside 0 to 100000, audited, and anon cannot reach the setter',
    async run(ctx) {
      const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
      const ops = (await createAdmin(ctx.admin, 'admin_operations')).userId;
      await assert.rejects(() => rates(ctx, ops, { proc_fee_fixed_minor: 100 }), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_update_rate_settings('{}'::jsonb, null, 'x')")), /permission denied/);
      for (const v of [-1, 100001]) await assert.rejects(() => rates(ctx, sup, { proc_fee_fixed_minor: v }), /out_of_bounds/);
      try {
        await rates(ctx, sup, { proc_fee_fixed_minor: 100000 });
        const a = await one(ctx, "select payload from public.audit_log where actor = $1 and payload->'new' ? 'proc_fee_fixed_minor' order by created_at desc limit 1", [sup]);
        assert.deepEqual([a.payload.old.proc_fee_fixed_minor, a.payload.new.proc_fee_fixed_minor], [0, 100000]);
      } finally {
        await rates(ctx, sup, { proc_fee_fixed_minor: 0 });
      }
    },
  },
  {
    name: 'the rollback of 282 runs and the migration applies again',
    async run(ctx) {
      const file = (dir, n) => readFileSync(new URL(`../../../supabase/${dir}/${n}`, import.meta.url), 'utf8');
      // Run inside a transaction that is undone: a connection that saw the columns dropped keeps a stale row type.
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(file('rollbacks', '20261211000282_fixed_fee_per_payment.down.sql'));
        assert.deepEqual(await totals(ctx), expected(0));
        await ctx.admin.query(file('migrations', '20261211000282_fixed_fee_per_payment.sql'));
        assert.deepEqual(await totals(ctx), expected(0));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
