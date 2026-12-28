import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { makeWorld } from '../p13x-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Cost per request counts AI calls and sent WhatsApp messages; wallets that do not add up are listed for super admin and finance';

const NAME = '20261211000379_plan_restore_and_cost_report';
const report = (ctx, who, period = 'day') => club.one(ctx, who, 'select public.admin_request_cost_report($1) as r', [period]);
const mismatches = (ctx, who) => club.one(ctx, who, 'select public.admin_wallet_mismatches() as r', []);
const phone = () => '+23480' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
let n = 0;
async function identity(ctx) {
  return (await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, md5($1)) returning id', [phone()])).rows[0].id;
}
async function send(ctx, who, payload, status = 'sent') {
  const { rows } = await ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3::jsonb, 'queued') returning id",
    [who, `scn455:${Date.now()}:${(n += 1)}`, JSON.stringify({ kind: 'text', body: 'hello', ...payload })]);
  await ctx.admin.query('update public.whatsapp_outbox set status = $2 where id = $1', [rows[0].id, status]);
  return rows[0].id;
}
const refusedFor = async (ctx, call) => {
  for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) await assert.rejects(async () => call(await club.staff(ctx, role)), /permission_denied/);
  await assert.rejects(async () => call(await club.buyer(ctx)), /permission_denied/);
};

export const tests = [
  {
    name: 'sent messages are counted once per request by what the message carries; unsent ones are not; the rest are counted apart',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const req = (await ctx.admin.query('select id, request_ref from public.requests order by created_at desc limit 1')).rows[0];
      const sent = async () => (await ctx.admin.query('select coalesce(sum(sent), 0)::int as n from public.whatsapp_sent_counts where request_id = $1', [req.id])).rows[0].n;
      const start = await sent();
      const who = await identity(ctx);
      const first = await send(ctx, who, { requestId: req.id });
      await ctx.admin.query("update public.whatsapp_outbox set status = 'sent' where id = $1", [first]);
      if (req.request_ref) await send(ctx, who, { templateValues: { request_ref: req.request_ref } });
      await send(ctx, who, { requestId: req.id }, 'failed');
      assert.equal((await sent()) - start, req.request_ref ? 2 : 1);
      const finance = await club.staff(ctx, 'admin_finance');
      const apart = (await report(ctx, finance)).unlinked_whatsapp;
      await send(ctx, who, { requestId: 'not-an-id' });
      await send(ctx, who, { requestId: '00000000-0000-4000-8000-000000000455' });
      assert.equal((await report(ctx, finance)).unlinked_whatsapp - apart, 2);
      const cols = (await ctx.admin.query("select column_name from information_schema.columns where table_name = 'whatsapp_sent_counts' order by 1")).rows.map((r) => r.column_name);
      assert.deepEqual(cols, ['day', 'request_id', 'sent']);
      assert.ok(w);
    },
  },
  {
    name: 'the report gives counts and averages by day and month next to the extra-request price, to super admin and finance only',
    async run(ctx) {
      const finance = await club.staff(ctx, 'admin_finance');
      const before = (await report(ctx, finance)).rows[0] ?? { requests: 0, ai_calls: 0 };
      await makeWorld(ctx);
      const req = (await ctx.admin.query("select id from public.requests where status <> 'draft' order by created_at desc limit 1")).rows[0].id;
      for (const cost of [300, 500]) {
        await ctx.admin.query("insert into public.ai_call_log (role, model, outcome, cost_kobo, request_id) values ('intake', 'scenario', 'ok', $1, $2)", [cost, req]);
      }
      await ctx.admin.query("insert into public.ai_call_log (role, model, outcome) values ('intake', 'scenario', 'ok')");
      const day = await report(ctx, await club.staff(ctx, 'admin_super'));
      const today = day.rows[0];
      assert.ok(today.requests > before.requests);
      assert.equal(today.ai_calls, before.ai_calls + 2);
      assert.equal(today.ai_per_request, Math.round((today.ai_calls / today.requests) * 10) / 10);
      assert.equal(today.whatsapp_requests, today.requests);
      assert.equal(today.whatsapp_per_request, Math.round((today.whatsapp_sent / today.requests) * 10) / 10);
      assert.ok(day.unlinked_ai_calls >= 1);
      assert.match(day.whatsapp_counted_from, /^\d{4}-\d\d-\d\d$/);
      const price = (await ctx.admin.query("select public.price_of('buyer_extra_request') as p")).rows[0].p;
      assert.equal(day.extra_request_minor, price);
      assert.match((await report(ctx, finance, 'month')).rows[0].period, /-01$/);

      // A request from before counting began shows no WhatsApp figure, not a zero.
      await ctx.admin.query("update public.requests set created_at = now() - interval '10 days' where id = $1", [req]);
      const old = (await report(ctx, finance)).rows.at(-1);
      assert.deepEqual([old.whatsapp_requests, old.whatsapp_sent, old.whatsapp_per_request], [0, null, null]);
      await assert.rejects(() => report(ctx, finance, 'week'), /period_unknown/);
      await refusedFor(ctx, (who) => report(ctx, who));
      await assert.rejects(() => ctx.as({ role: 'authenticated', sub: finance.userId }, (c) => c.query('select * from public.whatsapp_sent_counts')), /permission denied/);
    },
  },
  {
    name: 'a wallet that does not add up is listed by record id, each look is recorded, and nobody else may look',
    async run(ctx) {
      const finance = await club.staff(ctx, 'admin_finance');
      const good = await club.buyer(ctx);
      const bad = await club.buyer(ctx);
      for (const who of [good, bad]) {
        await ctx.admin.query("select public.credit_ledger_apply($1, 'vendor', 'grant', 5000, 'scenario', $2, null, '{}'::jsonb)", [who.userId, `scn455:${who.userId}`]);
      }
      await ctx.admin.query("update public.credit_wallets set balance_minor = 4000 where user_id = $1 and mode = 'vendor'", [bad.userId]);
      const list = await mismatches(ctx, finance);
      assert.deepEqual(list.filter((w) => [good.userId, bad.userId].includes(w.user_id)), [{ user_id: bad.userId, mode: 'vendor', balance_minor: 4000, ledger_minor: 5000 }]);
      const looks = await ctx.admin.query("select count(*)::int as n from public.audit_log where actor = $1 and action = 'staff_read' and table_name = 'wallet_mismatches'", [finance.userId]);
      assert.equal(looks.rows[0].n, 1);
      assert.equal((await ctx.admin.query("select balance_minor from public.credit_wallets where user_id = $1 and mode = 'vendor'", [bad.userId])).rows[0].balance_minor, 4000);
      await refusedFor(ctx, (who) => mismatches(ctx, who));
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_wallet_mismatches()')), /permission denied/);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration(NAME, true));
      const left = await ctx.admin.query("select proname from pg_proc where proname in ('admin_restore_plan_version', 'admin_plan_versions', 'admin_request_cost_report', 'whatsapp_count_sent', 'whatsapp_message_request')");
      assert.equal(left.rowCount, 0);
      await send(ctx, await identity(ctx), {});
      assert.deepEqual(typeof (await mismatches(ctx, await club.staff(ctx, 'admin_operations'))), 'object');
      await ctx.admin.query(club.migration(NAME, false));
      assert.ok((await report(ctx, await club.staff(ctx, 'admin_finance'))).whatsapp_counted_from);
    },
  },
  cleanup,
];
