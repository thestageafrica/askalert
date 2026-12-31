/**
 * Scenario 620: money that arrives after its invoice closed (migration 536).
 * Flutterwave is simulated. The link check is the real code from supabase/functions/_shared/payment-links.ts.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { addQuote, makeWorld, pay } from '../p13x-fixtures.mjs';
import { checkout, confirmPayment, finishWork, partsOff, partsOn, releasePart, row, rpc, staff, startWork } from '../p44-fixtures.mjs';
import { clearOldLinks, linkEnd, openPage } from '../../../supabase/functions/_shared/payment-links.ts';

export const title = 'Late payments: a closed payment stays closed, and an old page is checked before it is replaced';
export const ownDatabase = true;

const service = (ctx, sql, params) => ctx.as({ role: 'service_role', sub: null }, async (c) => (await c.query(sql, params)).rows[0]?.r);
const status = async (ctx, id) => (await row(ctx, 'select status::text from public.payments where id = $1', [id])).status;
const stage = async (ctx, id) => (await row(ctx, 'select current_stage from public.bookings where id = $1', [id])).current_stage;
const count = async (ctx, sql, params) => (await row(ctx, `select count(*)::int as n from ${sql}`, params)).n;
const prep = (ctx, w, id, group = 'local') => rpc(ctx, w.buyer, 'select public.prepare_payment_charge($1, $2) as r', [id, group]);
const rpcSql = (name, args) => [`select public.${name}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, Object.values(args)];
const CHARGE = `select public.service_apply_flutterwave_charge(p_tx_ref => $1, p_provider_ref => $2, p_provider_event_id => $3, p_amount_minor => $4, p_flw_status => $5, p_flw_tx_id => $6) as r`;
const chargeArgs = (a, flw = 'successful', id = Math.floor(Math.random() * 1e9) + 1) => [a.tx_ref, `flw-${id}`, `evt-${id}-${flw}`, a.charge_minor, flw, id];
const charge = async (ctx, ...x) => (await ctx.admin.query(CHARGE, chargeArgs(...x))).rows[0].r;
const lateRows = async (ctx, id) => (await ctx.admin.query('select * from public.late_payments where payment_id = $1 order by received_at', [id])).rows;
const open = (ctx, a, url = `https://pay.test/${a.tx_ref}`) => ctx.admin.query('update public.payment_attempts set checkout_url = $2 where id = $1', [a.attempt_id, url]);

/** One booking waiting for its job payment, with the attempt a Pay tap makes. */
async function waiting(ctx, start = 0) {
  const w = await makeWorld(ctx);
  await partsOn(ctx);
  const q = await addQuote(ctx, w, { type: 'fixed', amount: 10000000 });
  const c = await checkout(ctx, w, q.quoteId, start);
  await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [c.paymentId]);
  return { w, vendor: q.vendor, buyer: w.buyer, bookingId: c.bookingId, id: c.paymentId, a: await prep(ctx, w, c.paymentId) };
}
/** The same, after the buyer chose another split, so the first payment was replaced. */
async function replaced(ctx) {
  const x = await waiting(ctx, 40);
  await rpc(ctx, x.buyer, 'select public.buyer_choose_split($1, 0) as r', [x.bookingId]);
  const next = await pay(ctx, x.buyer, x.bookingId, 'service_payment', { confirm: false });
  return { ...x, next: next.payment_id, b: await prep(ctx, x.w, next.payment_id) };
}

/** Flutterwave, as far as the link check uses it. */
function flutterwave({ paid = {}, down = false, payOnDisable = null, refuseEnd = false } = {}) {
  const calls = [];
  const state = { paid: { ...paid }, closed: [], down };
  const reply = (http, body) => new Response(JSON.stringify(body), { status: http });
  const fetch = async (url, init) => {
    const path = String(url).replace('https://api.flutterwave.com/v3', '');
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push([path.split('?')[0], body]);
    if (state.down) throw new TypeError('network');
    if (path.startsWith('/transactions/verify_by_reference')) {
      const ref = decodeURIComponent(path.split('tx_ref=')[1]);
      const c = state.paid[ref];
      return c ? reply(200, { status: 'success', data: { id: c.id ?? 77, tx_ref: ref, flw_ref: `F-${ref.slice(-6)}`, status: 'successful', currency: 'NGN', amount: c.minor / 100 } })
        : reply(400, { status: 'error', message: 'No transaction was found for this id' });
    }
    if (path === '/payments/link/disable') {
      state.closed.push(body.link);
      if (payOnDisable) Object.assign(state.paid, payOnDisable);
      return reply(200, { status: 'success', message: 'LINK DISABLED', data: true });
    }
    if (path === '/payments') return refuseEnd && body.link_expiration ? reply(400, { status: 'error', message: 'invalid' }) : reply(200, { status: 'success', data: { link: 'https://pay.test/new' } });
    return reply(404, {});
  };
  return { fetch, calls, state };
}
const deps = (ctx, flw) => ({
  fetch: flw.fetch, key: 'test', log: () => {},
  rpc: async (name, args) => {
    try {
      return { data: await service(ctx, ...rpcSql(name, args)), error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  },
});
const check = async (ctx, flw, paymentId) => {
  const rows = (await ctx.admin.query("select id, tx_ref, checkout_url from public.payment_attempts where payment_id = $1 and link_closed_at is null and status <> 'completed' and checkout_url is not null", [paymentId])).rows;
  return clearOldLinks(deps(ctx, flw), paymentId, rows);
};
async function other(ctx, fn) {
  const { host, port, user, password, database } = ctx.admin.connectionParameters ?? ctx.admin;
  const client = new pg.Client({ host, port, user, password, database });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export const tests = [
  {
    name: 'late success after a replaced payment: written down once, one alert, one notice, and nothing moves',
    async run(ctx) {
      const x = await replaced(ctx);
      const before = await stage(ctx, x.bookingId);
      const late = chargeArgs(x.a);
      for (let i = 0; i < 2; i += 1) {
        const r = (await ctx.admin.query(CHARGE, late)).rows[0].r;
        assert.deepEqual([r.ok, r.reason], [false, 'late_payment']);
      }
      const rows = await lateRows(ctx, x.id);
      assert.deepEqual(rows.map((l) => [l.reason, l.status, l.amount_minor, String(l.flw_tx_id)]), [['closed', 'open', x.a.charge_minor, String(late[5])]]);
      assert.deepEqual([await status(ctx, x.id), await stage(ctx, x.bookingId)], ['cancelled', before]);
      assert.equal(await count(ctx, 'public.payouts where payment_id = $1', [x.id]), 0);
      assert.equal(await count(ctx, 'public.ledger_entries where payment_id = $1', [x.id]), 0);
      const { pay_number: number } = await row(ctx, 'select pay_number from public.payments where id = $1', [x.id]);
      const alert = await ctx.admin.query("select title, repeats, severity from public.admin_notifications where dedupe_key = 'late-payment:' || $1", [x.id]);
      assert.deepEqual([alert.rowCount, alert.rows[0].title, alert.rows[0].severity], [1, `Money came in late for ${number}`, 'critical']);
      const notice = await ctx.admin.query("select body from public.notifications where user_id = $1 and event_type = 'payment.late_received'", [x.buyer.userId ?? x.buyer]);
      assert.equal(notice.rowCount, 1);
      assert.match(notice.rows[0].body, /We received it and will return it\.$/);
      assert.ok(notice.rows[0].body.includes(number));
      const invoice = await rpc(ctx, x.buyer, 'select public.get_payment_invoice($1) as r', [x.id]);
      assert.deepEqual(invoice.late_payment, { amount_minor: x.a.charge_minor, returned: false });
      await service(ctx, 'select public.service_record_payment_mismatch($1, $2) as r', [x.a.tx_ref, 'late_payment']);
      assert.equal(await count(ctx, 'public.ops_payment_mismatches where payment_id = $1', [x.id]), 0);

      // The new payment is paid as usual, and is the only one with a payout.
      assert.equal((await charge(ctx, x.b)).ok, true);
      assert.deepEqual([await status(ctx, x.next), await status(ctx, x.id)], ['paid', 'cancelled']);
      assert.equal(await count(ctx, 'public.booking_paid_twice where booking_id = $1', [x.bookingId]), 0);

      // A second real charge on the closed payment joins the same alert.
      await ctx.admin.query("update public.payment_attempts set status = 'failed' where id = $1", [x.a.attempt_id]);
      await charge(ctx, x.a);
      const again = await ctx.admin.query("select repeats from public.admin_notifications where dedupe_key = 'late-payment:' || $1", [x.id]);
      assert.deepEqual([again.rowCount, again.rows[0].repeats - alert.rows[0].repeats, (await lateRows(ctx, x.id)).length], [1, 1, 2]);
    },
  },
  {
    name: 'late success after an expired invoice',
    async run(ctx) {
      const x = await waiting(ctx);
      await ctx.admin.query("update public.payments set expires_at = timezone('utc', now()) - interval '1 minute', status = 'pending' where id = $1", [x.id]);
      await ctx.admin.query('select public.expire_stale_invoices()');
      const before = await stage(ctx, x.bookingId);
      assert.equal((await charge(ctx, x.a)).reason, 'late_payment');
      assert.deepEqual([await status(ctx, x.id), await stage(ctx, x.bookingId), (await lateRows(ctx, x.id)).length], ['expired', before, 1]);
    },
  },
  {
    name: 'a failed answer never reopens a cancelled, expired, refunded or paid payment, and still fails an open one',
    async run(ctx) {
      const x = await replaced(ctx);
      for (const s of ['cancelled', 'expired', 'refunded', 'partially_refunded', 'paid']) {
        await ctx.admin.query('update public.payments set status = $2 where id = $1', [x.id, s]);
        const r = await charge(ctx, x.a, 'failed');
        assert.deepEqual([r.ok, r.reason, await status(ctx, x.id)], [false, 'flw_status_not_successful', s]);
      }
      assert.equal(await count(ctx, "public.notifications where dedupe_key = 'payment.failed:' || $1", [x.id]), 0);
      assert.equal((await lateRows(ctx, x.id)).length, 0);
      await ctx.admin.query("update public.payments set status = 'cancelled' where id = $1", [x.id]);
      await charge(ctx, x.b, 'failed');
      assert.equal(await status(ctx, x.next), 'failed');
      // A failed open payment can still be paid.
      assert.equal((await charge(ctx, x.b)).ok, true);
      assert.equal(await status(ctx, x.next), 'paid');
    },
  },
  {
    name: 'two payments arriving together: one is paid, the other goes on the list, whichever comes first',
    async run(ctx) {
      const x = await replaced(ctx);
      await ctx.admin.query("update public.payments set status = 'processing', cancelled_at = null, failed_reason = null where id = $1", [x.id]);
      const answers = await other(ctx, (one) => other(ctx, (two) => Promise.all([one.query(CHARGE, chargeArgs(x.a)), two.query(CHARGE, chargeArgs(x.b))])));
      assert.deepEqual(answers.map((r) => r.rows[0].r.reason ?? 'paid').sort(), ['late_payment', 'paid']);
      assert.deepEqual([await status(ctx, x.id), await status(ctx, x.next)].sort(), ['cancelled', 'paid']);
      assert.equal(await count(ctx, 'public.late_payments where payment_id = any($1)', [[x.id, x.next]]), 1);
      assert.equal(await count(ctx, 'public.payouts where booking_id = $1 and payment_id = (select payment_id from public.late_payments where payment_id = any($2))', [x.bookingId, [x.id, x.next]]), 0);
      assert.equal(await count(ctx, 'public.booking_paid_twice where booking_id = $1', [x.bookingId]), 0);
    },
  },
  {
    name: 'two payments marked paid some other way: an alert at once, payouts wait, and staff clear it',
    async run(ctx) {
      const x = await replaced(ctx);
      const [finance, ops, support] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_operations'), await staff(ctx, 'admin_support')];
      await confirmPayment(ctx, x.next);
      assert.equal(await count(ctx, 'public.booking_paid_twice where booking_id = $1', [x.bookingId]), 0);
      await ctx.admin.query("update public.payments set status = 'paid' where id = $1", [x.id]);
      const twice = await row(ctx, 'select id, stage from public.booking_paid_twice where booking_id = $1 and cleared_at is null', [x.bookingId]);
      assert.equal(twice.stage, 'job');
      assert.equal(await count(ctx, "public.admin_notifications where dedupe_key = 'paid-twice:' || $1 and severity = 'critical'", [twice.id]), 1);

      await startWork(ctx, x);
      await finishWork(ctx, x);
      await ctx.admin.query("update public.payments set settled_at = timezone('utc', now()) where booking_id = $1", [x.bookingId]);
      await ctx.admin.query("update public.payouts set eligible_at = timezone('utc', now()) - interval '1 hour' where booking_id = $1", [x.bookingId]);
      const payout = (await row(ctx, "select id from public.payouts where booking_id = $1 and status = 'pending' limit 1", [x.bookingId])).id;
      await assert.rejects(() => releasePart(ctx, ops, payout), /booking_paid_twice/);
      await assert.rejects(() => ctx.admin.query("update public.payouts set status = 'processing' where id = $1", [payout]), /booking_paid_twice/);

      const list = await rpc(ctx, ops, 'select public.admin_late_payments() as r');
      assert.equal(list.twice.find((t) => t.id === twice.id).payments.length, 2);
      const clear = (who, note = 'Refunded the extra payment') => rpc(ctx, who, 'select public.admin_clear_paid_twice($1, $2) as r', [twice.id, note]);
      for (const who of [ops, support, x.buyer]) await assert.rejects(() => clear(who), /permission_denied/);
      await assert.rejects(() => clear(finance, ' '), /reason_required/);
      assert.equal((await clear(finance)).ok, true);
      assert.equal((await clear(finance)).idempotent, true);
      await releasePart(ctx, ops, payout).catch((e) => assert.doesNotMatch(e.message, /booking_paid_twice/));
      assert.equal(await count(ctx, "public.audit_log where action = 'paid_twice_cleared' and record_id = $1", [twice.id]), 1);
    },
  },
  {
    name: 'staff record the return: finance only, with a real reference, and it sends no money',
    async run(ctx) {
      const x = await replaced(ctx);
      await charge(ctx, x.a);
      const [finance, ops, support] = [await staff(ctx, 'admin_finance'), await staff(ctx, 'admin_operations'), await staff(ctx, 'admin_support')];
      const id = (await lateRows(ctx, x.id))[0].id;
      await assert.rejects(() => rpc(ctx, support, 'select public.admin_late_payments() as r'), /permission_denied/);
      await assert.rejects(() => rpc(ctx, x.buyer, 'select public.admin_late_payments() as r'), /permission_denied/);
      const mine = (await rpc(ctx, ops, 'select public.admin_late_payments() as r')).open.find((l) => l.id === id);
      assert.equal(mine.amount_minor, x.a.charge_minor);
      const record = (who, ref = 'RFD-88', note = 'Refunded in the dashboard') => rpc(ctx, who, 'select public.admin_record_late_return($1, $2, $3) as r', [id, ref, note]);
      for (const who of [ops, support, x.buyer]) await assert.rejects(() => record(who), /permission_denied/);
      await assert.rejects(() => record(finance, '0123456789'), /reference_required/);
      await assert.rejects(() => record(finance, 'RFD-88', ''), /reason_required/);
      const refunds = await count(ctx, 'public.refunds', []);
      assert.equal((await record(finance)).ok, true);
      assert.equal((await record(finance, 'RFD-99')).idempotent, true);
      const [l] = await lateRows(ctx, x.id);
      assert.deepEqual([l.status, l.return_reference, l.returned_by, await status(ctx, x.id), await count(ctx, 'public.refunds', [])], ['returned', 'RFD-88', finance.userId, 'cancelled', refunds]);
      const invoice = await rpc(ctx, x.buyer, 'select public.get_payment_invoice($1) as r', [x.id]);
      assert.equal(invoice.late_payment.returned, true);
      assert.equal(await count(ctx, "public.audit_log where action = 'late_payment_returned' and record_id = $1", [id]), 1);
    },
  },
  {
    name: 'an open payment page: the change is refused until the page was checked and closed',
    async run(ctx) {
      const x = await waiting(ctx, 40);
      await open(ctx, x.a);
      const change = () => rpc(ctx, x.buyer, 'select public.buyer_choose_split($1, 0) as r', [x.bookingId]);
      const plan = async () => (await row(ctx, 'select payout_plan->>$2 as p from public.bookings where id = $1', [x.bookingId, 'split'])).p;
      await assert.rejects(change, new RegExp(`link_check_needed:${x.id}`));
      await assert.rejects(() => rpc(ctx, x.buyer, 'select public.cancel_payment_invoice($1) as r', [x.id]), /invoice_not_cancellable|link_check_needed/);
      assert.deepEqual([await status(ctx, x.id), await plan()], ['processing', 'true']);

      // Flutterwave cannot be reached: nothing changes, and the change is still refused.
      assert.equal(await check(ctx, flutterwave({ down: true }), x.id), 'unreachable');
      await assert.rejects(change, /link_check_needed/);
      assert.deepEqual([await status(ctx, x.id), await plan()], ['processing', 'true']);

      // Not paid: the page is closed, asked before and after, and the change goes through.
      const flw = flutterwave();
      assert.equal(await check(ctx, flw, x.id), 'clear');
      assert.deepEqual(flw.calls.map((c) => c[0]), ['/transactions/verify_by_reference', '/payments/link/disable', '/transactions/verify_by_reference']);
      assert.deepEqual([await status(ctx, x.id), (await row(ctx, 'select status from public.payment_attempts where id = $1', [x.a.attempt_id])).status], ['pending_payment', 'timed_out']);
      await change();
      const next = await pay(ctx, x.buyer, x.bookingId, 'service_payment', { confirm: false });
      assert.notEqual(next.payment_id, x.id);
      assert.deepEqual([await status(ctx, x.id), await status(ctx, next.payment_id)], ['cancelled', 'pending']);
    },
  },
  {
    name: 'the old page was already paid, or is paid while it is being closed: that payment is kept',
    async run(ctx) {
      for (const during of [false, true]) {
        const x = await waiting(ctx, 40);
        await open(ctx, x.a);
        const paid = { [x.a.tx_ref]: { minor: x.a.charge_minor, id: Math.floor(Math.random() * 1e9) + 1 } };
        assert.equal(await check(ctx, flutterwave(during ? { payOnDisable: paid } : { paid }), x.id), 'paid');
        assert.equal(await status(ctx, x.id), 'paid');
        await assert.rejects(() => rpc(ctx, x.buyer, 'select public.buyer_choose_split($1, 0) as r', [x.bookingId]));
        await assert.rejects(() => pay(ctx, x.buyer, x.bookingId, 'service_payment', { confirm: false }), /already_paid|not_allowed|wrong_stage/);
        assert.equal(await count(ctx, 'public.payments where booking_id = $1', [x.bookingId]), 1);
      }
    },
  },
  {
    name: 'a new invoice after an expired one asks about the old page first; staff and the clock are never stopped',
    async run(ctx) {
      const x = await waiting(ctx);
      await open(ctx, x.a);
      await ctx.admin.query("update public.payments set status = 'expired', expires_at = timezone('utc', now()) - interval '1 minute' where id = $1", [x.id]);
      const renew = () => rpc(ctx, x.buyer, 'select public.renew_expired_payment($1) as r', [x.id]);
      await assert.rejects(renew, new RegExp(`link_check_needed:${x.id}`));
      // It was paid late: the buyer is told, and the next try makes the new invoice.
      const paid = { [x.a.tx_ref]: { minor: x.a.charge_minor } };
      assert.equal(await check(ctx, flutterwave({ paid }), x.id), 'late');
      assert.equal((await lateRows(ctx, x.id)).length, 1);
      const made = await renew();
      assert.deepEqual([await status(ctx, made.payment_id), await status(ctx, x.id)], ['pending', 'expired']);

      const y = await waiting(ctx);
      await open(ctx, y.a);
      await ctx.admin.query("update public.payments set status = 'cancelled' where id = $1", [y.id]);
      assert.equal(await status(ctx, y.id), 'cancelled');
    },
  },
  {
    name: 'double tap: one tap opens the page, the other waits for it; a failed start is free again',
    async run(ctx) {
      const x = await waiting(ctx);
      const both = await Promise.all([prep(ctx, x.w, x.id), prep(ctx, x.w, x.id)]);
      assert.deepEqual([both[0].attempt_id, both[1].attempt_id], [x.a.attempt_id, x.a.attempt_id]);
      const START = "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false), public.service_payment_link_start($1) as r";
      const taps = await other(ctx, (one) => other(ctx, (two) => Promise.all([one, two].map(async (c) => {
        await c.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)");
        return (await c.query(START, [x.a.attempt_id])).rows[0].r.state;
      }))));
      assert.deepEqual(taps.sort(), ['go', 'wait']);
      // While a page is opening, a change is refused as well.
      await assert.rejects(() => rpc(ctx, x.buyer, 'select public.buyer_choose_split($1, 40) as r', [x.bookingId]), /link_check_needed/);
      const begin = () => service(ctx, 'select public.service_payment_link_start($1) as r', [x.a.attempt_id]);
      const opened = (url) => service(ctx, 'select public.service_payment_link_opened($1, $2, now()) as r', [x.a.attempt_id, url]);
      await opened(null);
      assert.equal((await begin()).state, 'go');
      assert.equal(await opened('https://pay.test/one'), true);
      assert.deepEqual(await begin(), { state: 'ready', checkout_url: 'https://pay.test/one' });
      await ctx.admin.query("update public.payments set status = 'cancelled' where id = $1", [x.id]);
      assert.equal((await begin()).state, 'closed');
      assert.equal(await opened('https://pay.test/one'), false);
      for (const fn of ['service_payment_link_start($1)', 'service_payment_link_closed($1)', 'service_payment_link_opened($1, null, null)']) {
        await assert.rejects(() => rpc(ctx, x.buyer, `select public.${fn} as r`, [x.a.attempt_id]), /permission denied/);
      }
    },
  },
  {
    name: 'every payment page gets an end time, and a refused end time never stops a payment',
    async run(ctx) {
      const now = new Date('2026-12-31T10:00:00Z');
      assert.deepEqual(linkEnd(now, null), { endsAt: '2026-12-31T11:00:00.000Z', fields: { link_expiration: '2026-12-31T12:00:00', configurations: { session_duration: 60 } } });
      assert.equal(linkEnd(now, '2026-12-31T10:10:00').fields.configurations.session_duration, 10);
      assert.equal(linkEnd(now, '2026-12-31T10:10:00+00:00').endsAt, '2026-12-31T10:10:00.000Z');
      assert.equal(linkEnd(now, '2027-01-07T10:00:00').fields.configurations.session_duration, 60);
      const good = flutterwave();
      const end = linkEnd(now, null);
      assert.deepEqual(await openPage(deps(ctx, good), { tx_ref: 'a' }, end), { link: 'https://pay.test/new', endsAt: end.endsAt, http: 200 });
      assert.equal(good.calls[0][1].configurations.session_duration, 60);
      const odd = flutterwave({ refuseEnd: true });
      assert.deepEqual(await openPage(deps(ctx, odd), { tx_ref: 'a' }, end), { link: 'https://pay.test/new', endsAt: null, http: 200 });
      assert.deepEqual([odd.calls.length, 'link_expiration' in odd.calls[1][1]], [2, false]);
      const down = flutterwave({ down: true });
      assert.deepEqual([(await openPage(deps(ctx, down), { tx_ref: 'a' }, end)).link, down.calls.length], [null, 1]);
      await partsOff(ctx);
    },
  },
];
