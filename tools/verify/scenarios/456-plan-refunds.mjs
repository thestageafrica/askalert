import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Plan refunds: started by super admin or finance, inside the policy or as goodwill, through the refund queue';

const NAME = '20261211000396_plan_refunds';
const WHY = 'the person asked for it';
const db = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows;
/** Buys a plan the way checkout does. `fee` is the processing fee the person paid, `cost` what the provider keeps. */
async function bought(ctx, { mode = 'buyer', months = 1, fee = 5000, cost = 4000, who } = {}) {
  const buyer = who ?? (mode === 'vendor' ? await club.vendor(ctx) : await club.buyer(ctx));
  const inv = await club.one(ctx, buyer, 'select public.create_payment_invoice($1, $2::jsonb, $3) as r',
    [mode === 'vendor' ? 'vendor_pro' : 'buyer_starter', JSON.stringify({ months }), mode]);
  await ctx.admin.query("update public.payments set status = 'paid', paid_at = now(), processing_fee_minor = $2, provider_cost_minor = $3 where id = $1", [inv.payment_id, fee, cost]);
  await ctx.admin.query('select public.service_confirm_plan_payment($1)', [inv.payment_id]);
  const [sub] = await db(ctx, 'select * from public.subscriptions where payment_id = $1', [inv.payment_id]);
  return { buyer, mode, payment: inv.payment_id, total: inv.total_minor, sub: sub.id };
}
const check = (ctx, who, x) => club.one(ctx, who, 'select public.admin_plan_refund_check($1) as r', [x.payment]);
const refund = (ctx, who, x, goodwill = false, why = WHY) => club.one(ctx, who, 'select public.admin_refund_plan($1, $2, $3) as r', [x.payment, goodwill, why]);
const status = async (ctx, x) => (await db(ctx, 'select status from public.subscriptions where id = $1', [x.sub]))[0].status;
const plan = async (ctx, x) => (await db(ctx, 'select (public.ensure_plan_assignment($1, $2)).plan_id as p', [x.buyer.userId, x.mode]))[0].p;
const use = (ctx, x, type) => ctx.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor, created_at) values ($1, $2, $3, 1, 0, now() + interval '1 second')", [x.buyer.userId, x.mode, type]);
const setting = async (ctx, key, value) => club.one(ctx, await club.staff(ctx, 'admin_super'), 'select public.admin_save_plan_setting($1, $2, $3) as r', [key, value, 'agreed with the owner']);
/** A call by someone who entered an authenticator code a minute ago. */
const fresh = (ctx, who, sql, params) => ctx.as({ role: 'authenticated', sub: who.userId, amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - 60 }] },
  async (c) => (await c.query(sql, params)).rows[0].r);

export const tests = [
  {
    name: 'inside the window and unused: finance refunds the plan price with VAT, not the processing fee; the plan ends and the person is told',
    async run(ctx) {
      const finance = await club.staff(ctx, 'admin_finance');
      for (const mode of ['buyer', 'vendor']) {
        const x = await bought(ctx, { mode, months: 3 });
        const f = await check(ctx, finance, x);
        assert.deepEqual([f.eligible, f.blocked, f.reasons, f.refund_minor, f.fee_refund_minor, f.processing_fee_minor, f.askalert_cost_minor], [true, null, [], x.total, 0, 5000, 0]);
        await db(ctx, "insert into public.credit_wallets (user_id, mode, balance_minor) values ($1, $2, 70000) on conflict (user_id, mode) do update set balance_minor = 70000", [x.buyer.userId, mode]);
        const done = await refund(ctx, finance, x);
        assert.deepEqual([done.status, done.amount_minor], ['approved', x.total]);
        assert.equal(await status(ctx, x), 'refunded');
        assert.equal(await plan(ctx, x), `plan_${mode}_free`);
        const [note] = await db(ctx, "select mode, title, body, email_status from public.plan_notices where user_id = $1 and dedupe_key like 'plan-refund:%'", [x.buyer.userId]);
        assert.equal(note.mode, mode);
        assert.match(note.title, /plan is being refunded$/);
        assert.match(note.body, mode === 'vendor' ? /Vendor Free plan/ : /free allowance/);
        assert.equal(note.email_status, 'queued');
        // No reminder about a plan that is gone.
        await ctx.admin.query("select public.plan_run_reminders(now() + interval '89 days')");
        assert.equal((await db(ctx, "select 1 from public.plan_notices where dedupe_key like 'plan-end:' || $1 || ':%'", [x.sub])).length, 0);
        assert.equal((await db(ctx, 'select balance_minor from public.credit_wallets where user_id = $1 and mode = $2', [x.buyer.userId, mode]))[0].balance_minor, 70000);
        await assert.rejects(() => refund(ctx, finance, x, true), /refund_blocked: already_refunded/);
      }
    },
  },
  {
    name: 'the money goes through the refund queue; the payment page, the fees report, the history, the receipt and the books show it',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      for (const mode of ['buyer', 'vendor']) {
        const x = await bought(ctx, { mode });
        await refund(ctx, sup, x);
        const row = (await club.one(ctx, sup, 'select public.admin_refund_queue() as r', [])).open.find((o) => o.payment_id === x.payment);
        assert.deepEqual([row.amount_minor, row.fee_minor, row.state], [x.total, 0, 'approved']);
        const receipt = () => club.one(ctx, x.buyer, 'select public.get_payment_invoice($1) as r', [x.payment]);
        assert.deepEqual([(await receipt()).plan_refund.sent, (await receipt()).plan_refund.amount_minor], [false, x.total]);
        await club.one(ctx, sup, 'select public.admin_mark_refunded_manually($1, $2, $3) as r', [x.payment, 'paid back by bank transfer', `REF-456-${mode}`]);
        assert.equal((await receipt()).plan_refund.sent, true);
        const [p] = await db(ctx, 'select status from public.payments where id = $1', [x.payment]);
        assert.equal(p.status, 'refunded');
        const books = await db(ctx, 'select account, sum(debit_minor - credit_minor)::int as n from public.ledger_entries where payment_id = $1 group by account', [x.payment]);
        for (const line of books.filter((b) => ['booking_funds', 'revenue_plans', 'vat_payable'].includes(b.account))) assert.equal(line.n, 0, line.account);
        const page = await club.one(ctx, sup, 'select public.admin_payment_refunds($1) as r', [x.payment]);
        assert.deepEqual(page.refunds.map((r) => [r.reason_code, r.status, r.amount_minor]), [['plan_refund', 'succeeded', x.total]]);
        const fees = (await club.one(ctx, sup, 'select public.admin_fees_report() as r', [])).plan_refunds;
        assert.ok(fees.rows.some((r) => r.payment_id === x.payment && r.amount_minor === x.total));
        assert.ok(fees.price_minor >= x.total && fees.count >= 1);
        const hub = await club.one(ctx, x.buyer, 'select public.my_plan_hub($1) as r', [mode]);
        assert.equal(hub.history.find((h) => h.id === x.payment).status, 'refunded');
        const [told] = await db(ctx, "select mode, url from public.notifications where user_id::text = $1 and event_type = 'payment.refund'", [x.buyer.userId]);
        assert.deepEqual([told.mode, told.url], [mode, mode === 'vendor' ? '/vendor/invoices/' : '/app/invoices/']);
      }
    },
  },
  {
    name: 'used, late or an upgrade: only as goodwill with a reason; a plan with a later one behind it, or one already over, is refused',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      for (const [mode, type] of [['buyer', 'request'], ['buyer', 'relay_message'], ['vendor', 'lead_alert']]) {
        const x = await bought(ctx, { mode });
        await use(ctx, x, type);
        assert.deepEqual((await check(ctx, sup, x)).reasons, ['used'], type);
        await assert.rejects(() => refund(ctx, sup, x), /goodwill_needed/);
      }
      const late = await bought(ctx);
      await ctx.admin.query("update public.payments set paid_at = now() - interval '49 hours' where id = $1", [late.payment]);
      assert.deepEqual((await check(ctx, sup, late)).reasons, ['window_over']);
      await assert.rejects(() => refund(ctx, sup, late, true, 'short'), /reason_required/);
      assert.equal(await status(ctx, late), 'active');
      assert.equal((await refund(ctx, sup, late, true)).status, 'approved');
      const [log] = await db(ctx, "select payload from public.audit_log where action = 'plan_refund_asked' and payload ->> 'payment_id' = $1", [late.payment]);
      assert.deepEqual([log.payload.goodwill, log.payload.outside_policy, log.payload.reason], [true, ['window_over'], WHY]);

      const up = await bought(ctx);
      await ctx.admin.query('update public.subscriptions set allowance_from = now(), upgrade_credit_minor = 100 where id = $1', [up.sub]);
      assert.deepEqual((await check(ctx, sup, up)).reasons, ['upgrade']);

      const first = await bought(ctx);
      const second = await bought(ctx, { who: first.buyer });
      assert.equal((await check(ctx, sup, first)).blocked, 'later_plan_first');
      await assert.rejects(() => refund(ctx, sup, first, true), /later_plan_first/);
      assert.equal((await refund(ctx, sup, second)).status, 'approved');
      assert.deepEqual([await status(ctx, first), await status(ctx, second), await plan(ctx, first)], ['active', 'refunded', 'plan_buyer_starter']);
      assert.equal((await refund(ctx, sup, first)).status, 'approved');

      const over = await bought(ctx);
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '40 days', ends_at = now() - interval '1 hour' where id = $1", [over.sub]);
      assert.equal((await check(ctx, sup, over)).blocked, 'plan_over');
    },
  },
  {
    name: 'the processing fee never costs AskAlert money by default, and is returned only when the setting is on, whatever the general refund rule says',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      assert.equal((await db(ctx, 'select include_processing_fee as i from public.refund_send_settings'))[0].i, true);
      // The person paid no fee line, so the provider's charge came out of the price.
      const bare = await bought(ctx, { fee: 0, cost: 4000 });
      const f = await check(ctx, sup, bare);
      assert.deepEqual([f.cost_kept_minor, f.refund_minor, f.askalert_cost_minor], [4000, bare.total - 4000, 0]);
      await setting(ctx, 'refund_return_fee', 1);
      const x = await bought(ctx);
      const on = await check(ctx, sup, x);
      assert.deepEqual([on.fee_refund_minor, on.refund_minor, on.askalert_cost_minor], [5000, x.total + 5000, 4000]);
      await refund(ctx, sup, x);
      const rows = await db(ctx, 'select covers, amount_minor from public.refunds where payment_id = $1 order by covers', [x.payment]);
      assert.deepEqual(rows, [{ covers: 'price', amount_minor: x.total }, { covers: 'processing_fee', amount_minor: 5000 }]);
      await club.one(ctx, sup, 'select public.admin_mark_refunded_manually($1, $2, $3) as r', [x.payment, 'paid back by bank transfer', 'REF-456-FEE']);
      await setting(ctx, 'refund_return_fee', 0);
      const off = await bought(ctx);
      await refund(ctx, sup, off);
      assert.equal((await db(ctx, 'select 1 from public.refunds where payment_id = $1', [off.payment])).length, 1);
    },
  },
  {
    name: 'every rule is a super admin’s setting with limits and history',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const x = await bought(ctx);
      await setting(ctx, 'refund_window_hours', 0);
      assert.deepEqual((await check(ctx, sup, x)).reasons, ['window_over']);
      await setting(ctx, 'refund_window_hours', 48);
      await use(ctx, x, 'request');
      await setting(ctx, 'refund_only_unused', 0);
      assert.equal((await check(ctx, sup, x)).eligible, true);
      await setting(ctx, 'refund_only_unused', 1);
      await assert.rejects(() => setting(ctx, 'refund_window_hours', 721), /out_of_bounds/);
      const finance = await club.staff(ctx, 'admin_finance');
      await assert.rejects(() => club.one(ctx, finance, "select public.admin_save_plan_setting('refund_window_hours', 24, $1) as r", [WHY]), /permission_denied/);
      assert.ok((await db(ctx, "select 1 from public.price_changes where key like 'plan_setting:refund_%'")).length >= 4);
    },
  },
  {
    name: 'with second approval on, a large refund waits for a different person with a fresh code, and the plan runs until then',
    async run(ctx) {
      await ctx.admin.query("update public.payout_approval_settings set enabled = true, threshold_minor = 100000 where id = 'default'");
      const [asker, other] = [await club.staff(ctx, 'admin_finance'), await club.staff(ctx, 'admin_super')];
      const decide = 'select public.admin_decide_plan_refund($1, $2, $3) as r';
      const x = await bought(ctx);
      const asked = await refund(ctx, asker, x);
      assert.equal(asked.status, 'waiting_approval');
      assert.equal(await status(ctx, x), 'active');
      assert.equal((await db(ctx, 'select 1 from public.refunds where payment_id = $1', [x.payment])).length, 0);
      await assert.rejects(() => refund(ctx, other, x), /refund_already_asked/);
      await assert.rejects(() => fresh(ctx, asker, decide, [asked.request_id, 'approve', '']), /own_request/);
      await assert.rejects(() => club.one(ctx, other, decide, [asked.request_id, 'approve', '']), /fresh_code_required/);
      const ops = await club.staff(ctx, 'admin_operations');
      const listed = (await club.one(ctx, other, 'select public.admin_list_inspection_reviews() as r', [])).refunds.find((r) => r.id === asked.request_id);
      assert.deepEqual([listed.payment_id, listed.reason_code, listed.booking_id], [x.payment, 'plan_refund', null]);
      await assert.rejects(() => fresh(ctx, ops, 'select public.admin_decide_refund_request($1, $2, $3) as r', [asked.request_id, 'approve', 'looks fine to me']), /permission_denied/);
      assert.equal((await fresh(ctx, other, decide, [asked.request_id, 'approve', ''])).status, 'approved');
      assert.equal(await status(ctx, x), 'refunded');

      const y = await bought(ctx);
      const again = await refund(ctx, asker, y);
      await use(ctx, y, 'request');
      await assert.rejects(() => fresh(ctx, other, decide, [again.request_id, 'approve', '']), /goodwill_needed/);
      assert.equal((await club.one(ctx, other, decide, [again.request_id, 'reject', 'it was used meanwhile'])).status, 'rejected');
      assert.equal(await status(ctx, y), 'active');
      const trail = (await check(ctx, asker, y)).requests[0];
      assert.deepEqual([trail.status, trail.mine, trail.decision_note], ['rejected', true, 'it was used meanwhile']);
      await ctx.admin.query("update public.payout_approval_settings set enabled = false, threshold_minor = 10000000 where id = 'default'");
    },
  },
  {
    name: 'nobody else may look, ask or decide, and there is no way for the buyer to start one',
    async run(ctx) {
      const x = await bought(ctx);
      const people = [x.buyer, ...await Promise.all(['admin_operations', 'admin_support', 'admin_readonly'].map((r) => club.staff(ctx, r)))];
      for (const who of people) {
        await assert.rejects(() => check(ctx, who, x), /permission_denied/);
        await assert.rejects(() => refund(ctx, who, x, true), /permission_denied/);
        await assert.rejects(() => club.one(ctx, who, 'select public.admin_decide_plan_refund($1, $2, $3) as r', [x.payment, 'approve', WHY]), /permission_denied/);
        for (const fn of ['plan_refund_facts($1)', 'plan_refund_note($1)', "plan_refund_approve($1, '')", "service_complete_plan_refund($1, '')"]) {
          await assert.rejects(() => club.one(ctx, who, `select public.${fn} as r`, [x.payment]), /permission denied/);
        }
      }
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_plan_refund_check($1)', [x.payment])), /permission denied/);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await laterOff(ctx);
      await ctx.admin.query(club.migration(NAME, true));
      assert.equal((await db(ctx, "select 1 from pg_proc where proname in ('admin_refund_plan', 'plan_refund_facts', 'service_complete_plan_refund')")).length, 0);
      assert.equal((await db(ctx, "select 1 from public.subscriptions where status = 'refunded'")).length, 0);
      await ctx.admin.query(club.migration(NAME, false));
      await laterOn(ctx);
      const x = await bought(ctx);
      assert.equal((await refund(ctx, await club.staff(ctx, 'admin_super'), x)).status, 'approved');
    },
  },
  cleanup,
];
