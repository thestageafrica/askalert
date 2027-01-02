import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, payoutRow, setSwitch } from '../p35-fixtures.mjs';
import { csvCell, handlerLabel, handlingSchema, handlingText, methodLabel } from '../../../apps/admin/src/lib/payout-handling.ts';
import { AUDIT_WORDS } from '../../../apps/admin/src/lib/audit-words.ts';
import { SETTLEMENT_LABELS, settlementSentence, settlementsSchema } from '../../../apps/admin/src/lib/payout-reconciliation.ts';
import { earningStatus } from '../../../apps/web/src/lib/vendor/earnings-remote.ts';

export const title = 'Every payout says how it was paid and who handled it';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const staff = async (ctx, role, name) => {
  const userId = (await createAdmin(ctx.admin, role)).userId;
  await ctx.admin.query('insert into public.profiles (id, display_name) values ($1, $2) on conflict (id) do update set display_name = $2', [userId, name]);
  return { userId };
};
const releaseBy = (ctx, who, x, route) => one(ctx, who, 'select public.admin_release_payout($1, $2, $3) as r', [x.payoutId, 'test', route]);
const markPaid = (ctx, who, x, ref) =>
  one(ctx, who, 'select public.admin_mark_payout_paid_manually($1, $2, $3) as r', [x.payoutId, 'paid from the company account', ref]);
const handlingOf = async (ctx, x) => {
  const all = await one(ctx, x.world.ops, 'select public.admin_payout_handling($1::uuid[]) as r', [[x.payoutId]]);
  return all[x.payoutId] ? handlingSchema.parse(all[x.payoutId]) : undefined;
};
const reconRow = async (ctx, x, state = 'all') =>
  settlementsSchema.parse(await one(ctx, x.world.ops, 'select public.admin_provider_settlements($1) as r', [state])).rows.find((r) => r.payment_id === x.paymentId);
const audit = async (ctx, x) =>
  (await ctx.admin.query(
    "select actor, action, table_name, payload from public.audit_log where record_id = $1 and action = 'payout_handled' order by payload->>'step' desc",
    [x.payoutId])).rows.map((r) => ({ actor: r.actor, action: r.action, tableName: r.table_name, payload: r.payload }));
const defaultRoute = (ctx, method, release = 'manual') =>
  ctx.admin.query("update public.booking_policy_settings set default_payout_method = $1, payout_release_mode = $2 where id = 'default'", [method, release]);
const clearQueue = (ctx) => ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
const transferPaid = async (ctx, x) => ctx.admin.query("select public.service_payout_transfer_result($1, 'paid', '951', null)", [x.payoutId]);

/** What the Audit log page needs for its sentence: known words for the action, how, which step, and who. */
const auditFacts = (row) => [AUDIT_WORDS.has(row.action), row.payload.method, row.payload.step, row.actor];

export const tests = [
  {
    name: 'manual: method, staff, date and reference for admins; the vendor gets no staff name',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const releaser = await staff(ctx, 'admin_operations', 'Ngozi Releaser');
      await releaseBy(ctx, releaser, x, 'manual');
      assert.match(handlingText(await handlingOf(ctx, x)), /^Manual payout, handled by Ngozi Releaser, \d{1,2} \w+ \d{4}$/);
      const payer = await staff(ctx, 'admin_super', 'Tunde Payer');
      await markPaid(ctx, payer, x, 'TRF-351-A');
      const h = await handlingOf(ctx, x);
      assert.deepEqual([methodLabel(h), handlerLabel(h), h.bank_reference], ['Manual', 'Tunde Payer', 'TRF-351-A']);

      const list = await one(ctx, x.vendor, 'select public.vendor_list_earnings() as r', []);
      assert.doesNotMatch(JSON.stringify(list), /Ngozi|Tunde|handled/);
      assert.match(earningStatus(list.find((r) => r.id === x.payoutId)), /^Paid by bank transfer on .*, reference TRF-351-A$/);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.admin_payout_handling($1::uuid[])', [[x.payoutId]]), /permission_denied/);

      const [released, paid] = await audit(ctx, x);
      assert.deepEqual(auditFacts(released), [true, 'manual', 'released', releaser.userId]);
      assert.deepEqual(auditFacts(paid), [true, 'manual', 'marked_paid', payer.userId]);
    },
  },
  {
    name: 'automatic: the staff member who released it, or "scheduled run" when the job did',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, true);
      try {
        const a = await job(ctx);
        await releaseBy(ctx, await staff(ctx, 'admin_operations', 'Ngozi Releaser'), a, 'transfer');
        await transferPaid(ctx, a);
        assert.match(handlingText(await handlingOf(ctx, a)), /^Automatic payout \(bank transfer\), released by Ngozi Releaser, /);

        const b = await job(ctx);
        await defaultRoute(ctx, 'automatic', 'automatic');
        await ctx.admin.query('select public.release_due_payouts()');
        assert.match(handlingText(await handlingOf(ctx, b)), /^Automatic payout \(bank transfer\), released by scheduled run, /);
        assert.deepEqual(auditFacts((await audit(ctx, b))[0]), [true, 'automatic', 'released', 'scheduled run']);
        // Refused: it waits again, so nothing is shown as handled.
        await ctx.admin.query("select public.service_payout_transfer_result($1, 'definite', null, 'provider_400')", [b.payoutId]);
        assert.equal(await handlingOf(ctx, b), undefined);
      } finally {
        await defaultRoute(ctx, 'manual');
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'reconciliation: paid by hand is not "Matched" until a provider settlement is recorded',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const x = await job(ctx, { fee: true });
      await ctx.admin.query("update public.payments set settled_at = null, provider_settled_minor = null where id = $1", [x.paymentId]);
      await ctx.admin.query('update public.payouts set eligible_at = now() where id = $1', [x.payoutId]);
      await releaseBy(ctx, x.world.ops, x, 'manual').catch(async () => {
        // A fee payment must be marked settled before release; then clear it to see the unrecorded case.
        await ctx.admin.query('update public.payments set settled_at = now() where id = $1', [x.paymentId]);
        await releaseBy(ctx, x.world.ops, x, 'manual');
      });
      await markPaid(ctx, await staff(ctx, 'admin_super', 'Tunde Payer'), x, 'TRF-351-B');
      await ctx.admin.query('update public.payments set settled_at = null, provider_settled_minor = null where id = $1', [x.paymentId]);
      const row = await reconRow(ctx, x);
      assert.deepEqual([row.state, row.by_hand, row.settled_minor], ['open', true, null]);
      assert.equal(SETTLEMENT_LABELS[row.state], 'Waiting');
      assert.match(settlementSentence(row, 3), /Recording it is optional/);
      assert.equal(await reconRow(ctx, x, 'matched'), undefined);
      assert.equal(await reconRow(ctx, x, 'attention'), undefined);
      await one(ctx, x.world.ops, 'select public.admin_record_provider_settlement($1, $2) as r', [x.payoutId, row.expected_minor]);
      assert.equal((await reconRow(ctx, x)).state, 'matched');
    },
  },
  {
    name: 'screens and exports: columns, CSV cells, and "Not recorded"',
    async run() {
      const view = source('apps/admin/src/components/payments/payouts-view.tsx');
      for (const text of ["header: 'Method'", "header: 'Handled by'", "'Method', 'Handled by', 'Handled at', 'Bank reference'"]) assert.ok(view.includes(text), text);
      assert.match(source('apps/admin/src/app/reports/fees/page.tsx'), /Date,Method,Handled by/);
      assert.equal(methodLabel(undefined), 'Not recorded');
      assert.equal(handlerLabel({ method: 'manual', handled_by: null, scheduled: false, handled_at: null, bank_reference: null }), 'Not recorded');
      assert.equal(handlingText(undefined), 'How it was paid: Not recorded');
      assert.equal(csvCell('=cmd, "x"'), `"'=cmd, ""x"""`);
    },
  },
  {
    name: 'public_service_switches returns identifiers and on/off flags only, and is on the allow-list',
    async run(ctx) {
      const value = (await dbRow(ctx, 'select public.public_service_switches() as r', [])).r;
      for (const [key, flag] of Object.entries(value)) {
        assert.match(key, /^[a-z0-9_-]+(\/[a-z0-9_-]+)?$/);
        assert.equal(typeof flag, 'boolean');
      }
      assert.match(source('tools/verify/security/anon-functions.allow'), /^public_service_switches - .+/m);
    },
  },
  {
    name: 'backfill from the records, unknown stays empty; the rollback of 289 runs and the migration applies again',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const known = await job(ctx);
      const who = await staff(ctx, 'admin_super', 'Tunde Payer');
      await releaseBy(ctx, who, known, 'manual');
      await markPaid(ctx, who, known, 'TRF-351-C');
      const unknown = await job(ctx);
      await ctx.admin.query("update public.payouts set status = 'paid', paid_at = now() where id = $1", [unknown.payoutId]);
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000289_payout_handling_record.down.sql'));
        await ctx.admin.query(source('supabase/migrations/20261211000289_payout_handling_record.sql'));
        const a = await payoutRow(ctx, known.payoutId);
        assert.deepEqual([a.handled_method, a.handled_by, a.handled_by_schedule], ['manual', who.userId, false]);
        const b = await payoutRow(ctx, unknown.payoutId);
        assert.deepEqual([b.handled_method, b.handled_by, b.handled_at], [null, null, null]);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
