import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { svc } from '../p24x-fixtures.mjs';
import { addQuote, call, choose, makeWorld, sumBy } from '../p13x-fixtures.mjs';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';
import { checkRefund, sendRefund } from '../../../supabase/functions/_shared/flw-refunds.ts';
import { buyerMoneyLine } from '../../../apps/web/src/lib/app/closed-booking-remote.ts';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Approved refunds: sent once, checked, confirmed before the buyer is told';

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const all = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows;
const sent = async (ctx, userId) =>
  (await all(ctx, "select body from public.notifications where user_id = $1 and event_type = 'payment.refund'", [String(userId)])).map((n) => n.body);
const refunds = (ctx, id) => all(ctx, 'select id, covers, amount_minor, status from public.refunds where payment_id = $1 order by covers', [id]);
const attempts = (ctx, id) => all(ctx, 'select * from public.refund_attempts where payment_id = $1 order by created_at', [id]);
const age = (ctx, id) => ctx.admin.query("update public.refund_attempts set created_at = created_at - interval '2 hours' where payment_id = $1", [id]);

/** A stand-in for Flutterwave's refund endpoints. Nothing leaves the machine. */
function provider() {
  const f = { rows: [], posts: 0, mode: 'ok' };
  const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
  f.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (init.method === 'POST') {
      f.posts += 1;
      if (f.mode === 'reject') return reply(400, { status: 'error', message: 'Insufficient balance' });
      if (f.mode === 'lost') throw new Error('timeout');
      const body = JSON.parse(init.body);
      const row = { id: 5000 + f.rows.length, status: 'completed', comment: body.comments, amount_refunded: body.amount };
      f.rows.push(row);
      if (f.mode === 'timeout') throw new Error('timeout');
      return reply(200, { status: 'success', data: { id: row.id, status: row.status } });
    }
    const by = u.pathname.match(/\/refunds\/(\d+)$/);
    if (by) return reply(200, { status: 'success', data: f.rows.find((r) => String(r.id) === by[1]) });
    return reply(200, { status: 'success', data: f.rows, meta: { page_info: { current_page: 1, total_pages: f.rows.length ? 1 : 0 } } });
  };
  return f;
}

function deps(ctx, flw) {
  return {
    key: 'stub-key',
    fetch: flw.fetch,
    rpc: async (fn, args) => {
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      return (await svc(ctx.as, sql, keys.map((k) => args[k]))).rows[0].r;
    },
  };
}

let txId = 9500000;
/** A paid live booking payment with an approved, unsent refund. */
async function approved(ctx, sup) {
  await ctx.admin.query("update public.payment_provider_settings set sandbox = true where id = 'default'");
  const world = await makeWorld(ctx);
  const quote = await addQuote(ctx, world, { type: 'fixed', amount: 1500000 });
  const { bookingId } = await choose(ctx, world, quote);
  const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
  const charge = await one(ctx, world.buyer, "select public.prepare_payment_charge($1, 'local') as r", [made.payment_id]);
  const cost = Math.round(charge.charge_minor * 0.0215);
  txId += 1;
  const answer = {
    id: txId, status: 'successful', currency: 'NGN', tx_ref: charge.tx_ref, flw_ref: `FLW-${txId}`, amount: charge.charge_minor / 100,
    app_fee: cost / 100, merchant_fee: 0, payment_type: 'card', card: { country: 'NG' }, amount_settled: (charge.charge_minor - cost) / 100,
  };
  const args = applyArgs(readFlwVerify(answer), answer.tx_ref, `flutterwave:charge.completed:${txId}`);
  const keys = Object.keys(args);
  await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]));
  // The harness payments are sandbox ones, which finish by themselves. Make this one a live Flutterwave payment.
  await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [made.payment_id]);
  // Live mode: there a plain "completed" is not paid out yet. Scenario 628 covers test mode.
  await ctx.admin.query("update public.payment_provider_settings set sandbox = false where id = 'default'");
  await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops')", [made.payment_id]);
  const payment = (await all(ctx, 'select * from public.payments where id = $1', [made.payment_id]))[0];
  return { world, id: made.payment_id, payment, total: charge.charge_minor };
}

const claim = (ctx, sup, id) => one(ctx, sup, 'select public.admin_claim_refund_send($1) as r', [id]);
const queue = (ctx, who) => one(ctx, who, 'select public.admin_refund_queue() as r', []);
const mine = async (ctx, sup, id) => (await queue(ctx, sup)).open.find((q) => q.payment_id === id);

export const tests = [
  {
    name: 'a double press sends once; the buyer is told only when the money is confirmed; repeats change nothing',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await approved(ctx, sup);
      const flw = provider();
      const rows = await refunds(ctx, c.id);
      assert.deepEqual(rows.map((r) => [r.covers, r.status]), [['price', 'processing'], ['processing_fee', 'processing']], 'the fee goes back by default');
      assert.equal(rows[0].amount_minor + rows[1].amount_minor, c.total);
      assert.equal((await mine(ctx, sup, c.id)).state, 'approved');

      const [a, b] = await Promise.all([claim(ctx, sup, c.id), claim(ctx, sup, c.id)]);
      const [won, lost] = a.ok ? [a, b] : [b, a];
      assert.deepEqual([won.ok, lost.ok, lost.code], [true, false, 'already_sending']);
      assert.equal(won.amount_minor, c.total);
      assert.equal((await sendRefund(deps(ctx, flw), won)).state, 'sending', '"completed" is not paid');
      assert.equal(flw.posts, 1);
      assert.equal(flw.rows[0].amount_refunded, c.total / 100);
      assert.equal(flw.rows[0].comment, won.reference);
      assert.equal((await claim(ctx, sup, c.id)).code, 'already_sending');
      assert.equal((await sent(ctx, c.world.buyer)).length, 0, 'not told yet');
      await assert.rejects(() => call(ctx.as, sup, "select public.admin_mark_refunded_manually($1, 'sent by bank', 'REF-1')", [c.id]), /send_in_progress/);

      flw.rows[0].status = 'completed-bank-transfer';
      const current = await one(ctx, sup, 'select public.admin_refund_attempt($1) as r', [won.attempt_id]);
      assert.equal((await checkRefund(deps(ctx, flw), current)).state, 'sent');
      const books = () => all(ctx, 'select account, debit_minor, credit_minor from public.ledger_entries where payment_id = $1 and refund_id is not null', [c.id]);
      const after = await books();
      // The same webhook twice, and a late check, change nothing.
      for (let i = 0; i < 2; i += 1) await checkRefund(deps(ctx, flw), { ...current, state: 'sending' });
      assert.equal((await books()).length, after.length);
      assert.equal(flw.posts, 1);
      const told = await sent(ctx, c.world.buyer);
      assert.equal(told.length, 1);
      assert.match(told[0], /has been sent/);
      assert.deepEqual((await refunds(ctx, c.id)).map((r) => r.status), ['succeeded', 'succeeded']);
      assert.equal((await all(ctx, 'select status from public.payments where id = $1', [c.id]))[0].status, 'refunded');

      assert.equal(sumBy(after, 'booking_funds', 'credit_minor'), c.total);
      assert.equal(sumBy(after, 'processing_fee_income', 'debit_minor'), c.payment.processing_fee_minor);
      const sums = (await all(ctx, 'select sum(debit_minor)::int d, sum(credit_minor)::int c from public.ledger_entries where payment_id = $1', [c.id]))[0];
      assert.equal(sums.d, sums.c);
      const [done] = await attempts(ctx, c.id);
      assert.deepEqual(
        [done.price_minor, done.processing_fee_minor, done.provider_fee_kept_minor],
        [c.payment.amount_minor, c.payment.processing_fee_minor, c.payment.provider_cost_minor],
      );
      // Everything went back, so the margin is what the provider kept.
      const report = await one(ctx, sup, 'select public.admin_payment_margin_report() as r', []);
      assert.equal(report.negative_margin.find((m) => m.payment_id === c.id).margin_minor, -c.payment.provider_cost_minor);
    },
  },
  {
    name: 'a refused send is Approved again with the reason; only a super admin may send or mark',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const c = await approved(ctx, sup);
      const flw = provider();
      for (const who of [ops, c.world.buyer]) {
        await assert.rejects(() => claim(ctx, who, c.id), /permission_denied/);
        await assert.rejects(() => call(ctx.as, who, "select public.admin_mark_refunded_manually($1, 'sent by bank', 'REF-1')", [c.id]), /permission_denied/);
      }
      await assert.rejects(() => queue(ctx, c.world.buyer), /permission_denied/);
      await assert.rejects(() => call(ctx.as, sup, "select public.service_refund_provider_status(gen_random_uuid(), '1', 'completed-mpgs')", []), /permission denied/);

      flw.mode = 'reject';
      const result = await sendRefund(deps(ctx, flw), await claim(ctx, sup, c.id));
      assert.deepEqual([result.code, result.state, result.reason], ['send_failed', 'approved', 'Insufficient balance']);
      const row = await mine(ctx, sup, c.id);
      assert.deepEqual([row.state, row.last_failure], ['approved', 'Insufficient balance']);
      assert.deepEqual((await refunds(ctx, c.id)).map((r) => r.status), ['processing', 'processing']);
      assert.equal((await sent(ctx, c.world.buyer)).length, 0);

      flw.mode = 'ok';
      await sendRefund(deps(ctx, flw), await claim(ctx, sup, c.id));
      assert.equal(flw.posts, 2);
      assert.equal(flw.rows.length, 1);
    },
  },
  {
    name: 'a timeout stays Sending and is never resent; the check finds what the provider took',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await approved(ctx, sup);
      const flw = provider();
      flw.mode = 'timeout';
      const first = await claim(ctx, sup, c.id);
      assert.deepEqual(await sendRefund(deps(ctx, flw), first), { ok: false, state: 'sending', code: 'no_clear_answer', reason: 'unreachable' });
      assert.equal((await claim(ctx, sup, c.id)).code, 'already_sending', 'a retry after a timeout does not send');
      await assert.rejects(() => call(ctx.as, sup, "select public.admin_release_unsent_refund($1, 'looked at dashboard')", [first.attempt_id]), /check_status_first/);

      assert.equal((await svc(ctx.as, 'select public.service_refunds_to_check() as r')).rows[0].r.some((a) => a.attempt_id === first.attempt_id), false);
      await age(ctx, c.id);
      const due = (await svc(ctx.as, 'select public.service_refunds_to_check() as r')).rows[0].r.find((a) => a.attempt_id === first.attempt_id);
      assert.ok(due, 'due after the waiting time');
      assert.equal((await checkRefund(deps(ctx, flw), due)).state, 'sending');
      flw.rows[0].status = 'completed-mpgs';
      const next = await one(ctx, sup, 'select public.admin_refund_attempt($1) as r', [first.attempt_id]);
      assert.equal(next.provider_refund_id, String(flw.rows[0].id));
      assert.equal((await checkRefund(deps(ctx, flw), next)).state, 'sent');
      assert.equal(flw.posts, 1);
      assert.equal((await sent(ctx, c.world.buyer)).length, 1);
    },
  },
  {
    name: 'a request that never arrived can be released after a check; one that turns up late is adopted, not sent again',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      for (const late of [false, true]) {
        const c = await approved(ctx, sup);
        const flw = provider();
        flw.mode = 'lost';
        const first = await claim(ctx, sup, c.id);
        await sendRefund(deps(ctx, flw), first);
        await age(ctx, c.id);
        const attempt = await one(ctx, sup, 'select public.admin_refund_attempt($1) as r', [first.attempt_id]);
        assert.equal((await checkRefund(deps(ctx, flw), attempt)).code, 'not_found_at_provider');
        assert.equal((await mine(ctx, sup, c.id)).can_release, true);
        await call(ctx.as, sup, "select public.admin_release_unsent_refund($1, 'not in the dashboard')", [first.attempt_id]);
        assert.equal((await mine(ctx, sup, c.id)).state, 'approved');

        flw.mode = 'ok';
        if (late) flw.rows.push({ id: 7777, status: 'completed-bank-transfer', comment: first.reference });
        const before = flw.posts;
        const result = await sendRefund(deps(ctx, flw), await claim(ctx, sup, c.id));
        assert.equal(flw.posts - before, late ? 0 : 1);
        assert.equal(result.state, late ? 'sent' : 'sending');
      }
    },
  },
  {
    name: 'a list that cannot be read to the end proves nothing',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await approved(ctx, sup);
      const flw = provider();
      flw.mode = 'lost';
      const first = await claim(ctx, sup, c.id);
      await sendRefund(deps(ctx, flw), first);
      await age(ctx, c.id);
      const blind = { ...deps(ctx, flw), fetch: async () => ({ ok: true, status: 200, text: async () => '{"status":"success","data":[]}' }) };
      const attempt = await one(ctx, sup, 'select public.admin_refund_attempt($1) as r', [first.attempt_id]);
      assert.equal((await checkRefund(blind, attempt)).code, 'could_not_check');
      assert.equal((await mine(ctx, sup, c.id)).can_release, false);
    },
  },
  {
    name: 'marked by hand: reason and reference, audited, idempotent, buyer told once; settings, fee switch and the to-do count',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const c = await approved(ctx, sup);
      const before = await queue(ctx, ops);
      assert.equal(before.count, before.open.length);
      assert.ok(before.count >= 1 && before.oldest_approved_at);
      const mark = (reason, ref) => one(ctx, sup, 'select public.admin_mark_refunded_manually($1, $2, $3) as r', [c.id, reason, ref]);
      await assert.rejects(() => mark('ok', 'REF-99'), /reason_required/);
      await assert.rejects(() => mark('sent from the dashboard', ''), /reference_required/);
      await assert.rejects(() => mark('sent from the dashboard', 'acct 0123456789'), /reference_required/);
      assert.equal((await mark('sent from the dashboard', 'DASH-4471')).state, 'sent');
      assert.equal((await mark('sent from the dashboard', 'DASH-4471')).idempotent, true);
      await assert.rejects(() => claim(ctx, sup, c.id).then((r) => assert.equal(r.code, 'nothing_to_send') || Promise.reject(new Error('nothing'))), /nothing/);
      assert.equal((await sent(ctx, c.world.buyer)).length, 1);
      assert.equal((await all(ctx, "select count(*)::int n from public.audit_log where action = 'refund_marked_manual' and payload->>'reference' = 'DASH-4471'"))[0].n, 1);
      assert.equal((await queue(ctx, sup)).count, before.count - 1);

      const set = (who, include, minutes) =>
        call(ctx.as, who, 'select public.admin_set_refund_settings($1, $2, $3)', [include, minutes, 'owner asked']);
      await assert.rejects(() => set(ops, false, 30), /permission_denied/);
      await assert.rejects(() => set(sup, false, 1), /out_of_bounds/);
      try {
        await set(sup, false, 45);
        assert.equal((await queue(ctx, sup)).check_after_minutes, 45);
        const d = await approved(ctx, sup);
        assert.deepEqual((await refunds(ctx, d.id)).map((r) => r.covers), ['price']);
      } finally {
        await set(sup, true, 30);
      }
      const e = await approved(ctx, sup);
      const rules = (await one(ctx, e.world.buyer, 'select public.get_refund_rules($1) as r', [e.id])).rules.join(' ');
      assert.match(rules, /processing fee is refunded\./);
      assert.equal(buyerMoneyLine({ state: 'refund_on_its_way' }, String), 'Approved. Your refund is being processed.');
    },
  },
  {
    name: 'the rollback runs, restores the old behaviour, and the migration applies again',
    async run(ctx) {
      const sql = (kind, name) => readFileSync(new URL('../../../supabase/' + kind + '/20261211000295_send_approved_refunds' + name, import.meta.url), 'utf8');
      const state = async () =>
        (await all(ctx, "select to_regclass('public.refund_attempts') is null as gone, (select title_tmpl from public.notification_templates where event_key = 'payment.refund') as title, (select count(*)::int from pg_proc where proname like 'service_complete_refund%' and prosrc like '%refund_one_notice%') as patched"))[0];
      await laterOff(ctx);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.deepEqual(await state(), { gone: true, title: 'Refund issued', patched: 0 });
      await ctx.admin.query(sql('migrations', '.sql'));
      await laterOn(ctx);
      assert.deepEqual(await state(), { gone: false, title: 'Your refund has been sent', patched: 2 });
    },
  },
];
