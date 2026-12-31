import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call, newBuyer } from '../p13x-fixtures.mjs';
import { paymentPageSchema, paymentSections } from '../../../apps/admin/src/lib/payment-page.ts';

export const title = 'Admin payment page: fast with large tables, in one call and in sections';

const ROWS = 50000;
const LIMIT_MS = 2000;
const PURPOSES = ['booking', 'inspection_fee', 'job_balance', 'milestone', 'booking_fee', 'service_payment', 'inspection_balance',
  'change_order', 'plan', 'buyer_starter', 'vendor_pro', 'credit_topup', 'staged_fee', 'fee_topup'];
const id = (kind, n) => `md5('${kind}' || ${n})::uuid`;
const MARK = 'perf366';

/**
 * The bulk rows wake autovacuum, which stalls this small server for seconds while a call is timed, and on Windows can take it down.
 * It is paused for this check only. The limit is for the page, not for the clean-up after the test's own rows.
 */
async function autovacuum(admin, on) {
  await admin.query(on ? 'alter system reset autovacuum' : 'alter system set autovacuum = off');
  await admin.query('select pg_reload_conf()');
}

/** Bulk rows are written without triggers: the page only reads them. */
async function seed(admin) {
  await admin.query('set session_replication_role = replica');
  await admin.query(`insert into public.payments (id, buyer_user_id, vendor_profile_id, provider, purpose, amount_minor, processing_fee_minor,
      commission_minor, currency, status, paid_at, tx_ref, parent_payment_id, booking_id)
    select ${id('pay', 'g')}, ${id('buyer', 'g % 500')}, ${id('vendor', 'g % 200')}, 'sandbox', ($1::text[])[1 + g % ${PURPOSES.length}],
      100000, 2000, 5000, 'NGN', 'paid', now() - (g || ' minutes')::interval, '${MARK}-' || g,
      case when g % ${PURPOSES.length} = ${PURPOSES.indexOf('fee_topup')} then ${id('pay', 'g - 1')} end, ${id('booking', 'g')}
      from generate_series(1, ${ROWS}) g`, [PURPOSES]);
  await admin.query(`insert into public.ledger_entries (account, direction, amount_minor, payment_id, memo_code)
    select 'vendor_payable', 'credit', 1000, ${id('pay', 'g')}, '${MARK}' from generate_series(1, ${ROWS}) g, generate_series(1, 2)`);
  await admin.query(`insert into public.payouts (vendor_profile_id, payment_id, amount_minor, status, reference)
    select ${id('vendor', 'g % 200')}, ${id('pay', 'g')}, 90000, 'paid', '${MARK}-' || g from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.refunds (payment_id, amount_minor, status, reason_code)
    select ${id('pay', 'g')}, 100, 'succeeded', '${MARK}' from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.payment_events (provider_event_id, event_type, payment_id)
    select '${MARK}-' || g, 'charge.completed', ${id('pay', 'g')} from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.payment_attempts (payment_id, tx_ref)
    select ${id('pay', 'g')}, '${MARK}-' || g from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.audit_log (actor, action, table_name, record_id)
    select 'system', '${MARK}', 'payments', ${id('pay', 'g')} from generate_series(1, ${ROWS * 2}) g`);
  await admin.query(`insert into public.claims (buyer_user_id, kind, summary, booking_id, status)
    select ${id('buyer', 'g % 500')}, 'quality', '${MARK} seeded claim', ${id('booking', 'g')}, 'closed' from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.notifications (user_id, event_type, title, body, mode)
    select (${id('buyer', 'g % 500')})::text, '${MARK}', 't', 'b', 'buyer' from generate_series(1, ${ROWS}) g`);
  await admin.query(`insert into public.messages (seq, sender_role, channel, status)
    select 1000000000 + g, 'system', 'app', 'sent' from generate_series(1, ${ROWS}) g`);
  await admin.query('set session_replication_role = origin');
  await admin.query('analyze');
  // The rows are on the disk before anything is timed.
  await admin.query('checkpoint');
}

async function clear(admin) {
  await admin.query('set session_replication_role = replica');
  for (const [table, where] of [
    ['messages', 'seq > 1000000000 and seq <= 1001000000'], ['notifications', `event_type = '${MARK}'`], ['claims', `summary = '${MARK} seeded claim'`],
    ['audit_log', `action = '${MARK}'`], ['payment_attempts', `tx_ref like '${MARK}-%'`], ['payment_events', `provider_event_id like '${MARK}-%'`],
    ['refunds', `reason_code = '${MARK}'`], ['payouts', `reference like '${MARK}-%'`], ['ledger_entries', `memo_code = '${MARK}'`], ['payments', `tx_ref like '${MARK}-%'`],
  ]) await admin.query(`delete from public.${table} where ${where}`);
  await admin.query('set session_replication_role = origin');
  await admin.query('analyze');
}

const run = async (ctx, who, fn, paymentId) => {
  const started = performance.now();
  const r = (await call(ctx.as, who, `select public.${fn}($1) as r`, [paymentId])).rows[0].r;
  return { r, ms: performance.now() - started };
};
/** A slow page is slow every time; a busy computer is slow once. So a call over the limit is measured again, three times in all. */
const timed = async (...args) => {
  let best = await run(...args);
  for (let again = 0; again < 2 && best.ms >= LIMIT_MS; again += 1) {
    console.log(`        ${args[2]} took ${Math.round(best.ms)} ms, measured again`);
    const next = await run(...args);
    if (next.ms < best.ms) best = next;
  }
  return best;
};
const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000304_payment_page_speed${end}`, import.meta.url), 'utf8');

export const tests = [
  {
    name: `every payment type loads in under 2 seconds with ${ROWS} rows in each large table`,
    async run(ctx) {
      const ops = await createAdmin(ctx.admin, 'admin_readonly');
      await autovacuum(ctx.admin, false);
      try {
        await seed(ctx.admin);
        let slowest = 0;
        for (const purpose of PURPOSES) {
          const paymentId = (await ctx.admin.query(`select id from public.payments where purpose = $1 and tx_ref like '${MARK}-%' limit 1`, [purpose])).rows[0].id;
          const whole = await timed(ctx, ops, 'admin_payment_page', paymentId);
          assert.equal(paymentPageSchema.parse(whole.r).header.purpose, purpose);
          slowest = Math.max(slowest, whole.ms);
          assert.ok(whole.ms < LIMIT_MS, `${purpose}: ${Math.round(whole.ms)} ms`);
          let parts = {};
          for (const section of paymentSections) {
            const one = await timed(ctx, ops, `admin_payment_${section.name}`, paymentId);
            assert.ok(one.ms < LIMIT_MS, `${purpose} ${section.name}: ${Math.round(one.ms)} ms`);
            slowest = Math.max(slowest, one.ms);
            parts = { ...parts, ...section.schema.parse(one.r) };
          }
          // Opening the page is itself recorded, so the audit lists differ by those entries.
          const without = (raw) => { const v = paymentPageSchema.parse(raw); return { ...v, audit: v.audit.filter((a) => a.action !== 'staff_read') }; };
          assert.deepEqual(without(parts), without(whole.r), purpose);
        }
        console.log(`        slowest call ${Math.round(slowest)} ms`);

        // The same data on the body before this migration runs out of time.
        const paymentId = (await ctx.admin.query(`select id from public.payments where tx_ref = '${MARK}-1'`)).rows[0].id;
        await ctx.admin.query(sql('rollbacks', '.down.sql'));
        await ctx.admin.query("set statement_timeout = '8s'");
        await assert.rejects(() => run(ctx, ops, 'admin_payment_page', paymentId), /statement timeout/);
        await ctx.admin.query('set statement_timeout = 0');
        await ctx.admin.query(sql('migrations', '.sql'));
        assert.ok((await timed(ctx, ops, 'admin_payment_page', paymentId)).ms < LIMIT_MS);
      } finally {
        await ctx.admin.query('set statement_timeout = 0');
        await clear(ctx.admin);
        await autovacuum(ctx.admin, true);
      }
    },
  },
  {
    name: 'each section refuses anon and members, and the builders are not callable',
    async run(ctx) {
      const member = await newBuyer(ctx.admin);
      const nobody = '00000000-0000-4000-8000-000000000000';
      for (const { name } of paymentSections) {
        const q = `select public.admin_payment_${name}($1)`;
        await assert.rejects(() => call(ctx.as, member, q, [nobody]), /permission_denied/, name);
        await assert.rejects(() => ctx.as({ role: 'anon' }, (db) => db.query(q, [nobody])), /permission denied/, name);
        await assert.rejects(() => call(ctx.as, member, `select public.payment_page_${name}($1)`, [nobody]), /permission denied/, name);
      }
      const staff = await createAdmin(ctx.admin, 'admin_super');
      assert.equal((await run(ctx, staff, 'admin_payment_summary', nobody)).r, null);
    },
  },
];
