/** Scenario 628: a refund Flutterwave has finished becomes Done by the check and by its message; a failure says why (migration 545). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerForLog, checkRefund, refundHttpStatus, refundWebhook, sendRefund } from '../../../supabase/functions/_shared/flw-refunds.ts';
import { applyArgs, readFlwVerify } from '../../../supabase/functions/_shared/flw-verify.ts';
import { createAdmin } from '../helpers.mjs';
import { addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';
import { svc } from '../p24x-fixtures.mjs';

export const title = 'Refund status: Done by the check and by the message, in either answer layout; a repeat changes nothing; a failure shows its reason; late refunds are marked';
export const ownDatabase = true;

const one = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const all = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows;
const live = (ctx, on) => ctx.admin.query("update public.payment_provider_settings set sandbox = $1 where id = 'default'", [!on]);

let refundId = 7000;
/** A stand-in for Flutterwave. `layout`: 'wrapped' puts the refund in `data`, 'bare' answers with the refund itself. Nothing leaves the machine. */
function provider(layout = 'wrapped') {
  const f = { rows: [], layout, down: null, byId: true, calls: [] };
  const reply = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  f.fetch = async (url, init = {}) => {
    const u = new URL(url);
    f.calls.push(`${init.method ?? 'GET'} ${u.pathname}`);
    if (f.down === 'network') throw new Error('no route');
    if (f.down) return reply(f.down[0], f.down[1]);
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      f.rows.push({ id: (refundId += 1), status: 'processing', comment: body.comments, amount_refunded: body.amount });
      if (f.lose) throw new Error('lost');
      return reply(200, { status: 'success', data: { id: f.rows.at(-1).id, status: 'processing' } });
    }
    const by = u.pathname.match(/\/refunds\/(\d+)$/)?.[1];
    if (!by && f.hidden) return reply(200, { status: 'success', data: [], meta: { page_info: { current_page: 1, total_pages: 1 } } });
    if (!by) return reply(200, { status: 'success', data: f.rows, meta: { page_info: { current_page: 1, total_pages: 1 } } });
    const found = f.byId && f.rows.find((r) => String(r.id) === by);
    if (!found) return reply(400, { status: 'error', message: 'Refund Id Not Found', data: null });
    return reply(200, f.layout === 'bare' ? found : { status: 'success', data: found });
  };
  return f;
}
const deps = (ctx, flw) => ({
  key: 'stub-key', fetch: flw.fetch,
  rpc: async (fn, args) => {
    const keys = Object.keys(args);
    return (await svc(ctx.as, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
  },
});

let txId = 9700000;
/** A paid Flutterwave payment whose approved refund was sent and is still Sending. */
async function sending(ctx, sup, flw) {
  await live(ctx, false);
  const world = await makeWorld(ctx);
  const { bookingId } = await choose(ctx, world, await addQuote(ctx, world, { type: 'fixed', amount: 1500000 }));
  const made = await one(ctx, world.buyer, "select public.create_booking_payment($1, 'service_payment', null) as r", [bookingId]);
  const charge = await one(ctx, world.buyer, "select public.prepare_payment_charge($1, 'local') as r", [made.payment_id]);
  txId += 1;
  const args = applyArgs(readFlwVerify({
    id: txId, status: 'successful', currency: 'NGN', tx_ref: charge.tx_ref, flw_ref: `FLW-${txId}`, amount: charge.charge_minor / 100, app_fee: 210, merchant_fee: 0,
    payment_type: 'card', card: { country: 'NG' }, amount_settled: charge.charge_minor / 100 - 210,
  }), charge.tx_ref, `flutterwave:charge.completed:${txId}`);
  const keys = Object.keys(args);
  await svc(ctx.as, `select public.service_apply_flutterwave_charge(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]));
  await ctx.admin.query("update public.payments set provider = 'flutterwave' where id = $1", [made.payment_id]);
  await call(ctx.as, sup, "select public.refund_booking_payment($1, 'dispute_resolution', 'agreed by ops')", [made.payment_id]);
  const claim = await one(ctx, sup, 'select public.admin_claim_refund_send($1) as r', [made.payment_id]);
  await sendRefund(deps(ctx, flw), claim);
  const attempt = () => one(ctx, sup, 'select public.admin_refund_attempt($1) as r', [claim.attempt_id]);
  assert.equal((await attempt()).state, 'sending');
  return { id: made.payment_id, buyer: world.buyer, claim, attempt, refund: flw.rows.at(-1) };
}
const queued = async (ctx, sup, id) => (await one(ctx, sup, 'select public.admin_refund_queue() as r', [])).open.find((q) => q.payment_id === id);
/** Everything a second message could change. */
const picture = async (ctx, c) => ({
  refunds: await all(ctx, 'select covers, status, amount_minor from public.refunds where payment_id = $1 order by covers', [c.id]),
  books: await all(ctx, 'select id from public.ledger_entries where payment_id = $1 order by id', [c.id]),
  told: (await all(ctx, "select id from public.notifications where user_id = $1 and event_type = 'payment.refund'", [String(c.buyer)])).length,
  attempt: await all(ctx, 'select state, finished_at, price_minor, processing_fee_minor from public.refund_attempts where payment_id = $1', [c.id]),
});
const quiet = async (work) => {
  const { log } = console;
  const lines = [];
  console.log = (line) => lines.push(String(line));
  try {
    await work();
  } finally {
    console.log = log;
  }
  return lines.filter((l) => l.includes('flutterwave_call')).map((l) => JSON.parse(l));
};

export async function setup(ctx) {
  return { boss: await createAdmin(ctx.admin, 'admin_super') };
}

export const tests = [
  {
    name: 'a refund that Flutterwave has finished becomes Done by the check, in both layouts and by the payment list when its number is not found',
    async run(ctx) {
      for (const [layout, byId] of [['wrapped', true], ['bare', true], ['bare', false]]) {
        const flw = provider(layout);
        const c = await sending(ctx, ctx.boss, flw);
        await live(ctx, true);
        assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).state, 'sending');
        c.refund.status = 'completed-bank-transfer';
        flw.byId = byId;
        const result = await checkRefund(deps(ctx, flw), await c.attempt());
        assert.deepEqual([result.state, refundHttpStatus(result)], ['sent', 200], `${layout} ${byId}`);
        const now = await picture(ctx, c);
        assert.ok(now.refunds.every((r) => r.status === 'succeeded'));
        assert.equal(now.told, 1);
        assert.equal(await queued(ctx, ctx.boss, c.id), undefined, 'no longer waiting');
      }
    },
  },
  {
    name: 'a refund message makes it Done, also when the answer to our request was lost; the same message again changes nothing',
    async run(ctx) {
      for (const lost of [false, true]) {
        const flw = provider('bare');
        flw.lose = lost;
        const c = await sending(ctx, ctx.boss, flw);
        await live(ctx, true);
        assert.equal((await c.attempt()).provider_refund_id, lost ? null : String(c.refund.id));
        c.refund.status = 'completed-mpgs';
        const message = { event: 'refund.completed', data: { id: c.refund.id, status: 'completed-mpgs' } };
        assert.equal(await refundWebhook(deps(ctx, flw), message), 'sent');
        const first = await picture(ctx, c);
        assert.deepEqual([first.attempt[0].state, first.told], ['sent', 1]);
        assert.equal(await refundWebhook(deps(ctx, flw), message), 'sent');
        assert.deepEqual(await picture(ctx, c), first);
      }
      const flw = provider();
      flw.rows.push({ id: 6999, status: 'completed-mpgs', comment: 'made in the dashboard' });
      assert.equal(await refundWebhook(deps(ctx, flw), { data: { id: 6999 } }), 'not_our_refund');
      flw.down = 'network';
      await assert.rejects(refundWebhook(deps(ctx, flw), { data: { id: 6999 } }), /refund_check_unreachable/, 'the queue tries again');
    },
  },
  {
    name: 'the real case of RCP-2026-000007: found by its number in the list without our words; or by the message Flutterwave sent, only when a person asks and everything agrees',
    async run(ctx) {
      const flw = provider();
      const c = await sending(ctx, ctx.boss, flw);
      await live(ctx, true);
      flw.byId = false;
      const words = c.refund.comment;
      // The list may leave the comment out: its number is enough, and it is one question to the payment's own list.
      Object.assign(c.refund, { comment: '', status: 'pending-bank-transfer' });
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).provider_status, 'pending-bank-transfer');

      flw.hidden = true;
      const lost = await checkRefund(deps(ctx, flw), await c.attempt(), true);
      assert.deepEqual([lost.code, lost.reason], ['could_not_check', 'number=http_400: Refund Id Not Found | list=not_in_list']);
      assert.equal((await queued(ctx, ctx.boss, c.id)).can_release, false, 'a refund with a number is never offered for sending again');

      const message = (over) => ctx.admin.query("insert into public.webhook_events (id, source, payload, received_at) values ($1, 'flutterwave', $2, clock_timestamp())",
        [`flutterwave:refund:${Math.random()}`, { id: c.refund.id, status: 'completed-bank-transfer', comments: words, AmountRefunded: c.claim.amount_minor / 100, ...over }]);
      await message({ id: 1 });
      await message({ comments: 'another reference' });
      await message({ AmountRefunded: 1 });
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt(), true)).code, 'could_not_check', 'each thing that differs is enough to leave it out');
      await message({});
      await message({ status: 'processing' });
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).code, 'could_not_check', 'timers and messages do not use it');
      flw.down = 'network';
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt(), true)).reason, 'unreachable', 'only after Flutterwave has answered');
      flw.down = null;
      const before = flw.calls.length;
      const result = await checkRefund(deps(ctx, flw), await c.attempt(), true);
      assert.deepEqual([result.state, result.provider_status, result.from_message], ['sent', 'completed-bank-transfer', true]);
      assert.ok(flw.calls.slice(before).every((l) => l.startsWith('GET')), 'nothing is sent');
      const now = await picture(ctx, c);
      assert.ok(now.refunds.every((r) => r.status === 'succeeded'));
      assert.equal(now.told, 1);
      await assert.rejects(call(ctx.as, ctx.boss, 'select public.service_refund_saved_message(gen_random_uuid())', []), /permission denied/);
    },
  },
  {
    name: 'a plain "completed" is Done in test mode only',
    async run(ctx) {
      const flw = provider('bare');
      const c = await sending(ctx, ctx.boss, flw);
      c.refund.status = 'completed';
      await live(ctx, true);
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).state, 'sending');
      await live(ctx, false);
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).state, 'sent');
    },
  },
  {
    name: 'a failed check keeps its reason and time, answers with a failure, and a later good check clears it; another refund is never mixed up',
    async run(ctx) {
      const flw = provider('bare');
      const c = await sending(ctx, ctx.boss, flw);
      await live(ctx, true);
      for (const [down, reason, retry] of [
        [[401, { status: 'error', message: 'Invalid authorization key' }], 'number=http_401: Invalid authorization key', false],
        [[502, '<html>Bad gateway</html>'], 'http_502', true], ['network', 'unreachable', true], [[200, 'hello'], 'number=answer_not_understood | payment=answer_not_understood | list=answer_not_understood', false],
      ]) {
        flw.down = down;
        const result = await checkRefund(deps(ctx, flw), await c.attempt());
        assert.deepEqual([result.ok, result.code, result.reason, result.retry, refundHttpStatus(result)], [false, 'could_not_check', reason, retry, 502]);
        const row = await queued(ctx, ctx.boss, c.id);
        assert.equal(row.last_error, reason);
        assert.ok(Date.now() - Date.parse(row.checked_at) < 60e3);
        assert.equal(row.can_release, false);
      }
      // Asked by a number, Flutterwave answers with somebody else's refund.
      flw.down = [200, { id: 1, status: 'completed-mpgs', comment: 'another one' }];
      assert.match((await checkRefund(deps(ctx, flw), await c.attempt())).reason, /^number=answer_not_understood/);
      flw.down = null;
      assert.equal((await checkRefund(deps(ctx, flw), await c.attempt())).state, 'sending');
      assert.equal((await queued(ctx, ctx.boss, c.id)).last_error, null);
    },
  },
  {
    name: 'every call leaves one log line with the endpoint, the status and a clean start of the answer',
    async run(ctx) {
      const flw = provider();
      let c;
      const sent = await quiet(async () => { c = await sending(ctx, ctx.boss, flw); });
      assert.deepEqual(sent.map((l) => [l.endpoint, l.http_status]), [['POST /transactions/{id}/refund', 200]]);
      flw.down = [400, { status: 'error', message: 'No', data: { customer: { name: 'Ada Obi' }, email: 'ada@example.com', note: 'card 5531 8866 5214 2950, FLWSECK_TEST-abc-X', pad: 'x'.repeat(500) } }];
      const lines = await quiet(async () => checkRefund(deps(ctx, flw), await c.attempt()));
      assert.equal(lines.length, flw.calls.length - 1, 'one line for each call');
      for (const l of lines) {
        assert.equal(l.http_status, 400);
        assert.ok(l.answer.length <= 300);
        assert.doesNotMatch(l.answer, /Ada|ada@|5531|2950|FLWSECK/);
      }
      assert.equal(answerForLog({ id: 7001, status: 'completed' }, ''), '{"id":7001,"status":"completed"}');
    },
  },
  {
    name: 'a refund waiting longer than the setting is marked, and only then',
    async run(ctx) {
      const c = await sending(ctx, ctx.boss, provider());
      const age = (hours) => ctx.admin.query('update public.refunds set created_at = now() - make_interval(hours => $2) where payment_id = $1', [c.id, hours]);
      assert.equal((await queued(ctx, ctx.boss, c.id)).stale, false);
      await age(25);
      assert.equal((await queued(ctx, ctx.boss, c.id)).stale, true);
      await one(ctx, ctx.boss, "select public.admin_save_usage_setting('refund_stale_hours', 48, 'Banks are slow this week') as r", []);
      assert.equal((await queued(ctx, ctx.boss, c.id)).stale, false);
      await age(49);
      assert.equal((await queued(ctx, ctx.boss, c.id)).stale, true);
    },
  },
  {
    name: 'the new helpers are for the server only, and the rollback puts the old ones back',
    async run(ctx) {
      for (const sql of ["select public.service_refund_attempt_by_reference('x')", 'select public.service_refund_checked(gen_random_uuid(), false, null)']) await assert.rejects(call(ctx.as, ctx.boss, sql, []), /permission denied/);
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000545_refund_status_tracking${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      const read = async () => (await all(ctx, "select p.oid::regprocedure::text as f, md5(replace(p.prosrc, chr(13), '')) as m from pg_proc p where p.proname ~ 'refund' and p.pronamespace = 'public'::regnamespace order by 1", []));
      const before = await read();
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.ok((await read()).some((r) => r.f === 'service_refund_checked(uuid,boolean)'));
      await ctx.admin.query(file('migrations', '.sql'));
      assert.deepEqual(await read(), before);
    },
  },
];
