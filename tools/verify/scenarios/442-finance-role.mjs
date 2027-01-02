import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld, newBuyer } from '../p13x-fixtures.mjs';
import { cleanup, job, one, payoutRow, setSwitch } from '../p35-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';

export const title = 'Finance role: every money duty it is given, and nothing else';

const staffUser = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const audited = async (ctx, who) =>
  (await ctx.admin.query('select distinct action from public.audit_log where actor = $1 order by action', [who.userId])).rows.map((r) => r.action);

/** Every function finance may call. Anything else must answer it exactly as it answers a buyer. */
/** For every member of staff, not about money: the names and photos beside what colleagues did. */
const OWN = ['staff_faces'];
const MONEY = [
  'admin_mark_payment_settled', 'admin_record_chargeback', 'admin_record_provider_fee_returned', 'admin_release_payout',
  'admin_retry_payout', 'admin_request_payout_status_check', 'admin_mark_payout_paid_manually', 'admin_claim_refund_send',
  'admin_refund_attempt', 'admin_mark_refunded_manually', 'admin_refund_queue', 'admin_list_payments', 'admin_search_payments',
  'admin_get_plan_catalog', 'admin_payment_links', 'admin_payment_summary', 'admin_payment_money', 'admin_payment_page', 'admin_payment_history',
  'admin_payment_payouts', 'admin_payment_refunds', 'admin_list_payouts', 'admin_payout_todo', 'admin_list_release_queue',
  'admin_payout_locks', 'admin_payout_route_counts', 'admin_payout_handling', 'admin_payout_staff', 'admin_provider_settlements',
  'admin_payout_reconciliation', 'admin_get_payout_method', 'admin_fees_report',
  'admin_list_notifications', 'admin_mark_notification_read', 'admin_mark_all_notifications_read', 'admin_list_my_roles',
  'admin_approve_payout', 'admin_reject_payout_approval', 'admin_cancel_payout_approval', 'admin_payout_approvals',
  // Money in wallets (Phase 14) and in Ivy Club (Phase 15).
  'admin_wallet_mismatches', 'admin_club_overview', 'admin_list_club_batches', 'admin_list_club_orders', 'admin_club_batch_money',
  'admin_add_club_cost', 'admin_club_order_evidence', 'admin_club_rates', 'admin_club_metrics',
  // Prices are money: finance reads them and changes nothing.
  'admin_get_pricing', 'admin_get_usage_settings', 'admin_list_price_groups', 'admin_plan_versions', 'admin_request_cost_report',
  // Plan refunds.
  'admin_plan_refund_check', 'admin_refund_plan', 'admin_decide_plan_refund',
  // Phase 17: the second person on a dispute refund, payouts in parts, and support cases about money (read and private note only).
  'admin_decide_dispute_proposal', 'admin_stuck_disputes', 'admin_get_staged_payout', 'admin_make_part_due',
  'admin_support_queue', 'admin_support_note',
  // Finance gives the prizes out (Prompt 166).
  'admin_prize_fulfil',
  // Money that came in late goes back by hand, and a booking paid twice (536).
  'admin_late_payments', 'admin_record_late_return', 'admin_clear_paid_twice',
  // The dashboard gives finance the money numbers only, and a vendor's records give finance the payments only (525 and 526).
  'admin_dashboard', 'admin_vendor_records',
  // The numbers on their own menu, what recruiting costs, and recruiter rewards, which finance pays (Prompt D).
  'admin_menu_counts', 'admin_supply_report', 'admin_list_recruit_sources', 'admin_recruiter_books', 'admin_recruiter_pay', 'admin_recruiter_rewards', 'admin_recruiter_setup',
  // A person's ID on the money screens, and "Find by ID" (Prompt F). Neither returns a name.
  'admin_record_people', 'admin_find_by_id',
  // Reading only: why a payout waits for a person, which is on the person's page and in the Trust center (538 and 539).
  'admin_account_mode', 'admin_account_view', 'admin_appeals', 'admin_trust_center', 'admin_trust_flag', 'admin_trust_settings',
  // Their own bell.
  'admin_notice_groups', 'admin_mark_notice_kind_read',
];

/** What this caller gets: 'ran', or the error. Whatever the call changes is rolled back. */
async function answer(ctx, who, sql) {
  const undo = new Error('undo');
  try {
    await ctx.as({ role: 'authenticated', sub: who.userId }, async (db) => {
      await db.query(sql);
      throw undo;
    });
  } catch (error) {
    return error === undo ? 'ran' : `${error.code} ${error.message}`;
  }
  return 'ran';
}

let txId = 9_900_000;
/** A paid live booking payment with a refund approved by a super admin and not yet sent. */
async function approvedRefund(ctx, sup) {
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1500000 });
  const { bookingId } = await choose(ctx, world, quote);
  const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
  const charge = await one(ctx, world.buyer, "select public.prepare_payment_charge($1, 'local') as r", [made.payment_id]);
  const cost = Math.round(charge.charge_minor * 0.0215);
  txId += 1;
  const paid = {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: charge.tx_ref, flw_ref: `FLW-${txId}`, amount: charge.charge_minor / 100,
    app_fee: cost / 100, merchant_fee: 0, payment_type: 'card', card: { country: 'NG' }, amount_settled: (charge.charge_minor - cost) / 100,
  };
  const args = applyArgs(readFlwVerify(paid), paid.tx_ref, `flutterwave:charge.completed:${txId}`);
  const keys = Object.keys(args);
  await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]));
  await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [made.payment_id]);
  await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops')", [made.payment_id]);
  return { world, bookingId, paymentId: made.payment_id };
}

export const tests = [
  {
    name: 'finance is answered like a buyer everywhere except the money functions',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const buyer = { userId: await newBuyer(ctx.admin) };
      const { rows } = await ctx.admin.query(
        `select p.proname, p.pronargs - p.pronargdefaults as needed,
                array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality a(t, n) order by n) as types
           from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
            and p.prosrc ~* 'admin_super|admin_readonly|is_admin|has_admin_role' order by 1`);
      const more = [];
      for (const f of rows.filter((r) => !MONEY.includes(r.proname) && !OWN.includes(r.proname))) {
        const sql = `select public.${f.proname}(${f.types.slice(0, f.needed).map((t) => `null::${t}`).join(', ')})`;
        const [mine, theirs] = [await answer(ctx, finance, sql), await answer(ctx, buyer, sql)];
        if (mine !== theirs) more.push(`${f.proname}: finance ${mine} / buyer ${theirs}`);
      }
      assert.ok(rows.length > 100, String(rows.length));
      assert.deepEqual(more, []);
    },
  },
  {
    name: 'payouts: finance releases and marks paid by hand, without touching the fee; others keep their rights',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const readonly = await staffUser(ctx, 'admin_readonly');
      const support = await staffUser(ctx, 'admin_support');
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const release = (who) => one(ctx, who, 'select public.admin_release_payout($1, $2) as r', [x.payoutId, 'test']);
      const manual = (who, fee = null, why = null) =>
        one(ctx, who, 'select public.admin_mark_payout_paid_manually($1, $2, $3, $4, $5) as r', [x.payoutId, 'paid from the company account', 'TRF-442-A', fee, why]);
      for (const who of [readonly, support]) await assert.rejects(() => release(who), /permission_denied|not_authori/);
      await release(finance);
      for (const who of [readonly, support, x.world.ops]) await assert.rejects(() => manual(who), /super_admin_required/);
      await assert.rejects(() => manual(finance, 100, 'agreed with vendor'), /super_admin_required/);
      await assert.rejects(() => manual(finance, null, 'agreed with vendor'), /super_admin_required/);
      await manual(finance);
      assert.equal((await payoutRow(ctx, x.payoutId)).status, 'paid');
      assert.ok((await audited(ctx, finance)).length >= 2, 'the release and the payment are recorded against the finance user');
    },
  },
  {
    name: 'payments: finance marks settled, records a returned fee and a chargeback',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const readonly = await staffUser(ctx, 'admin_readonly');
      const x = await job(ctx, { fee: true, finish: false });
      const calls = [
        ['select public.admin_mark_payment_settled($1, $2) as r', [x.paymentId, 'seen on the statement']],
        ['select public.admin_record_provider_fee_returned($1, $2) as r', [x.paymentId, 'seen on the statement']],
        ['select public.admin_record_chargeback($1, $2, $3, $4, $5) as r', [x.paymentId, 100000, 0, 'CB-442', 'card dispute']],
      ];
      for (const [sql, params] of calls) {
        for (const who of [readonly, x.world.ops]) await assert.rejects(() => call(ctx.as, who, sql, params), /permission_denied|not_authori/);
        await one(ctx, finance, sql, params);
      }
      assert.ok((await audited(ctx, finance)).length >= 2);
    },
  },
  {
    name: 'refunds: finance sends an approved one and marks one by hand; it cannot start or approve one',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const readonly = await staffUser(ctx, 'admin_readonly');
      const sup = await staffUser(ctx, 'admin_super');
      const a = await approvedRefund(ctx, sup);
      const claim = (who) => one(ctx, who, 'select public.admin_claim_refund_send($1) as r', [a.paymentId]);
      for (const who of [readonly, a.world.ops]) await assert.rejects(() => claim(who), /permission_denied/);
      const sent = await claim(finance);
      assert.equal(sent.ok, true, JSON.stringify(sent));
      const b = await approvedRefund(ctx, sup);
      const byHand = (who) => call(ctx.as, who, 'select public.admin_mark_refunded_manually($1, $2, $3)', [b.paymentId, 'paid back by transfer', 'TRF-442-R']);
      await assert.rejects(() => byHand(readonly), /permission_denied/);
      await byHand(finance);
      assert.ok((await audited(ctx, finance)).includes('refund_send_started'));
      await assert.rejects(
        () => call(ctx.as, finance, "select public.refund_booking_payment($1, 'dispute_resolution', 'test')", [a.paymentId]), /permission_denied|not_authori/);
      await assert.rejects(
        () => call(ctx.as, finance, "select public.admin_decide_refund_request($1, 'approved', 'test')", [randomUUID()]), /permission_denied|not_authori/);
    },
  },
  {
    name: 'finance reads the payment page without the buyer’s name, and the read is recorded',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const x = await job(ctx);
      const page = await one(ctx, finance, 'select public.admin_payment_page($1) as r', [x.paymentId]);
      assert.equal(page.people.buyer.name, 'Hidden');
      const found = await one(ctx, finance, 'select public.admin_search_payments(null) as r', []);
      assert.ok(found.rows.length > 0 && found.rows.every((r) => !r.buyer_name || r.buyer_name === 'Hidden'));
      const reads = await ctx.admin.query("select count(*)::int as n from public.audit_log where actor = $1", [finance.userId]);
      assert.ok(reads.rows[0].n > 0);
      await assert.rejects(() => call(ctx.as, finance, 'select public.admin_get_payment_provider_settings()'), /permission_denied|not_authori/);
      const direct = await ctx.as({ role: 'authenticated', sub: finance.userId }, (db) => db.query('select count(*)::int as n from public.payments'));
      assert.equal(direct.rows[0].n, 0, 'no direct table reads');
    },
  },
  {
    name: 'every read finance is given really runs for it',
    async run(ctx) {
      const finance = await staffUser(ctx, 'admin_finance');
      const { rows } = await ctx.admin.query(
        "select proname, pronargs - pronargdefaults as needed from pg_proc where pronamespace = 'public'::regnamespace and proname = any ($1)", [MONEY]);
      const refused = [];
      for (const f of rows) {
        const got = await answer(ctx, finance, `select public.${f.proname}(${Array(f.needed).fill('null').join(', ')})`);
        if (/42501|not_admin|permission_denied|not_authori/.test(got)) refused.push(`${f.proname}: ${got}`);
      }
      assert.deepEqual(refused, []);
    },
  },
  {
    name: 'only a super admin invites or assigns finance',
    async run(ctx) {
      const sup = await staffUser(ctx, 'admin_super');
      const finance = await staffUser(ctx, 'admin_finance');
      const service = async (sql, params) => (await svc(ctx.as, `select ${sql} as r`, params)).rows[0].r;
      const invite = (actor) =>
        service('public.staff_invitation_create($1, $2, $3, $4, $5)', [actor.userId, `${randomUUID()}@example.com`, 'admin_finance', '', randomUUID().replace(/-/g, '').padEnd(64, '0')]);
      assert.equal((await invite(sup)).ok, true);
      await assert.rejects(() => invite(finance), /not_authorised/);
      const other = await staffUser(ctx, 'admin_support');
      assert.equal((await service('public.staff_set_role($1, $2, $3)', [sup.userId, other.userId, 'admin_finance'])).ok, true);
      const list = await service('public.staff_list($1)', [sup.userId]);
      assert.equal(list.find((s) => s.user_id === other.userId).role, 'admin_finance');
    },
  },
  {
    name: 'the migration rolls back to four roles and goes on again',
    async run(ctx) {
      const sql = (kind, end) => readFileSync(new URL(`../../../supabase/${kind}/20261211000333_finance_role${end}`, import.meta.url), 'utf8');
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await assert.rejects(() => createAdmin(ctx.admin, 'admin_finance'), /user_roles_role_check/);
      await ctx.admin.query(sql('migrations', '.sql'));
      await createAdmin(ctx.admin, 'admin_finance');
    },
  },
  cleanup,
];
