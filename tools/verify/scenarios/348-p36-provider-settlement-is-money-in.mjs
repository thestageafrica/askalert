import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, payoutRow, release, setSwitch } from '../p35-fixtures.mjs';
import { settlementsSchema, vendorLine } from '../../../apps/admin/src/lib/payout-reconciliation.ts';

export const title = 'Provider settlement is money in to AskAlert; only a real split is called split';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const repo = (path) => join(ROOT, path);
const recon = async (ctx, x) => (await one(ctx, x.world.ops, "select public.admin_provider_settlements('all') as r", []));
const rowFor = async (ctx, x) => settlementsSchema.parse(await recon(ctx, x)).rows.find((r) => r.payment_id === x.paymentId);
const notices = async (ctx) => (await dbRow(ctx, 'select count(*)::int as n from public.notifications where user_id is not null and dedupe_key like $1', ['payout%'])).n;
const record = (ctx, who, x, amount) => one(ctx, who, 'select public.admin_record_provider_settlement($1, $2) as r', [x.payoutId, amount]);
const expectedFor = async (ctx, x) => (await dbRow(ctx, 'select public.provider_expected_minor($1) as n', [x.paymentId])).n;
const sources = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

export const tests = [
  {
    name: 'setup: no leftover open payouts',
    async run(ctx) {
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
    },
  },
  {
    name: 'wording: a payout AskAlert pays is never labelled split, on any screen',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx);
      await release(ctx, x);
      const row = await rowFor(ctx, x);
      assert.equal(row.split, false);
      assert.doesNotMatch(vendorLine(row.payouts[0]), /split/i);
      assert.match(vendorLine({ ...row.payouts[0], split: true }), /split at payment/);
      assert.match(readFileSync(repo('apps/web/src/lib/app/payment-mode.ts'), 'utf8'), /sandbox === true \? 'Sandbox' : null/);
      const found = ['apps/admin/src', 'apps/web/src/components/vendor', 'apps/web/src/lib', 'packages/emails/src']
        .flatMap((dir) => sources(repo(dir)))
        .filter((f) => /split at payment|DIRECT_SPLIT charges|Mode: DIRECT_SPLIT/i.test(readFileSync(f, 'utf8')))
        .map((f) => relative(ROOT, f).replaceAll('\\', '/'));
      assert.deepEqual(found, ['apps/admin/src/lib/payout-reconciliation.ts']);
    },
  },
  {
    name: 'recording the statement amount leaves the payout unchanged, tells nobody, and counts once',
    async run(ctx) {
      await setSwitch(ctx, false);
      const before = settlementsSchema.parse(await recon(ctx, await job(ctx))).totals;
      const x = await job(ctx, { fee: true });
      await release(ctx, x).catch(() => undefined);
      const payout = await payoutRow(ctx, x.payoutId);
      const due = await expectedFor(ctx, x);
      assert.ok(due > payout.amount_minor, 'the provider owes the whole payment, not the vendor share');
      const added = settlementsSchema.parse(await recon(ctx, x)).totals.expected_minor - before.expected_minor;
      assert.equal(added, due);

      const sent = await notices(ctx);
      assert.equal((await record(ctx, x.world.ops, x, due - 100)).state, 'difference');
      assert.equal((await rowFor(ctx, x)).difference_minor, -100);
      assert.equal((await record(ctx, x.world.ops, x, due)).state, 'matched');
      const after = await payoutRow(ctx, x.payoutId);
      assert.deepEqual(
        [after.status, after.paid_at, after.settled_at, after.settled_minor],
        [payout.status, payout.paid_at, payout.settled_at, payout.settled_minor],
      );
      assert.equal(await notices(ctx), sent);
      assert.equal((await rowFor(ctx, x)).state, 'matched');
      const audit = await dbRow(ctx, "select count(*)::int as n from public.audit_log where action = 'provider_settlement_recorded' and record_id = $1", [x.paymentId]);
      assert.equal(audit.n, 2);
    },
  },
  {
    name: 'the old record path refuses a non-split payout; a real split keeps it; vendors and buyers are refused',
    async run(ctx) {
      await setSwitch(ctx, false);
      const x = await job(ctx);
      await release(ctx, x);
      const amount = (await payoutRow(ctx, x.payoutId)).amount_minor;
      await assert.rejects(() => call(ctx.as, x.world.ops, 'select public.admin_record_payout_settlement($1, $2)', [x.payoutId, amount]), /not_split/);
      const hook = await dbRow(ctx, 'select public.service_payout_record_settlement($1, $2, null) as r', [x.reference, amount]);
      assert.equal(hook.r.reason, 'not_split');
      assert.equal((await payoutRow(ctx, x.payoutId)).status, 'processing');
      for (const who of [x.vendor, x.world.buyer]) await assert.rejects(() => record(ctx, who, x, amount), /permission_denied/);
      await ctx.admin.query('update public.payments set provider_split = true where id = $1', [x.paymentId]);
      await assert.rejects(() => record(ctx, x.world.ops, x, amount), /split_payout/);
      await one(ctx, x.world.ops, 'select public.admin_record_payout_settlement($1, $2) as r', [x.payoutId, amount]);
      assert.equal((await payoutRow(ctx, x.payoutId)).status, 'paid');
    },
  },
  {
    name: 'rollbacks of 287 and 286 run and restore the earlier functions',
    async run(ctx) {
      const file = (name) => readFileSync(repo(`supabase/rollbacks/${name}.down.sql`), 'utf8');
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(file('20261211000292_payout_fee_note'));
        await ctx.admin.query(file('20261211000289_payout_handling_record'));
        await ctx.admin.query(file('20261211000288_payout_method_choice'));
        await ctx.admin.query(file('20261211000287_payout_fee_on_every_route'));
        await ctx.admin.query(file('20261211000286_provider_settlement_is_payment_in'));
        const left = await dbRow(ctx, "select to_regprocedure('public.payout_is_split(uuid)') is null as gone, to_regprocedure('public.admin_mark_payout_paid_manually(uuid,text,text)') is not null as back", []);
        assert.deepEqual([left.gone, left.back], [true, true]);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
