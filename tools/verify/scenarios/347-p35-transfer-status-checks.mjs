import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, payoutRow, release, setSwitch } from '../p35-fixtures.mjs';
import { runPayoutStatusChecks } from '../../../supabase/functions/process-jobs/payout-transfers.ts';

export const title = 'Sent payouts: status check, refused sends, returned money';

const ARGS = { service_payout_status_due: ['p_limit'], service_payout_transfer_event: ['p_reference', 'p_status', 'p_provider_id'] };

/** The job client, backed by the test database. */
const client = (ctx) => ({
  async rpc(name, args) {
    const keys = ARGS[name];
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
    const from = name === 'service_payout_status_due' ? `select * from public.${name}(${list})` : `select public.${name}(${list}) as r`;
    const { rows } = await ctx.admin.query(from, keys.map((k) => args[k]));
    return { data: name === 'service_payout_status_due' ? rows : rows[0].r, error: null };
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { sandbox: true } }) }) }) }),
});

/** Runs the check with a recorded provider answer per reference; nothing leaves the machine. */
async function check(ctx, answers) {
  const realFetch = globalThis.fetch;
  const realDeno = globalThis.Deno;
  const asked = [];
  const logs = [];
  globalThis.Deno = { env: { get: () => 'stub-key' } };
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const hit = answers.find((a) => String(url).endsWith(`/${a.id}`) || String(url).includes(encodeURIComponent(a.reference)));
    return { ok: Boolean(hit), json: async () => ({ status: 'success', data: { reference: hit.reference, status: hit.status } }) };
  };
  try {
    return { result: await runPayoutStatusChecks(client(ctx), (l) => logs.push(l)), asked, logs };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.Deno = realDeno;
  }
}

async function sent(ctx, providerId) {
  const x = await job(ctx);
  await release(ctx, x);
  await ctx.admin.query("select public.service_payout_transfer_result($1, 'queued', $2, null)", [x.payoutId, providerId]);
  return x;
}
/** Only the payouts of this test are due. */
const age = async (ctx, ids) => {
  await ctx.admin.query("update public.payouts set status_checked_at = now() where status = 'processing'");
  await ctx.admin.query("update public.payouts set status_checked_at = now() - interval '20 minutes' where id = any($1)", [ids]);
};

export const tests = [
  {
    name: 'success is paid, failure goes back to ready with the reason, pending waits, and nothing young is asked',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const ok = await sent(ctx, '7001');
        const bad = await sent(ctx, '7002');
        const slow = await sent(ctx, '7003');
        const all = [ok, bad, slow];
        await ctx.admin.query("update public.payouts set status_checked_at = now() where status = 'processing'");
        assert.equal((await check(ctx, [])).result.checked, 0, 'younger than the set minutes');
        await age(ctx, all.map((x) => x.payoutId));
        const answers = [['7001', ok, 'SUCCESSFUL'], ['7002', bad, 'FAILED'], ['7003', slow, 'PENDING']]
          .map(([id, x, status]) => ({ id, reference: x.reference, status }));
        const { result, logs } = await check(ctx, answers);
        assert.deepEqual(result, { checked: 3, paid: 1, failed: 1, waiting: 1 });
        assert.equal((await payoutRow(ctx, ok.payoutId)).status, 'paid');
        const back = await payoutRow(ctx, bad.payoutId);
        assert.deepEqual([back.status, back.released_at, back.provider_transfer_id], ['pending', null, null]);
        assert.equal(back.failure_reason, 'Flutterwave refused the transfer.');
        assert.equal((await payoutRow(ctx, slow.payoutId)).status, 'processing');
        assert.doesNotMatch(JSON.stringify(logs), /amount|account|name/i);

        // The automatic release leaves a refused payout for a person.
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic' where id = 'default'");
        await ctx.admin.query('select public.release_due_payouts()');
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual' where id = 'default'");
        assert.equal((await payoutRow(ctx, bad.payoutId)).status, 'pending');
        assert.equal((await release(ctx, bad)).status, 'processing');
        assert.equal((await payoutRow(ctx, bad.payoutId)).failure_reason, null);

        // Check status asks at once, and only for a sent transfer.
        await one(ctx, slow.world.ops, 'select public.admin_request_payout_status_check($1) as r', [slow.payoutId]);
        assert.equal((await check(ctx, [{ id: '7003', reference: slow.reference, status: 'SUCCESSFUL' }])).result.paid, 1);
        await assert.rejects(() => call(ctx.as, bad.world.ops, 'select public.admin_request_payout_status_check($1)', [bad.payoutId]), /nothing_to_check/);
        await assert.rejects(() => call(ctx.as, bad.vendor, 'select public.admin_request_payout_status_check($1)', [bad.payoutId]), /permission_denied/);
        await assert.rejects(() => call(ctx.as, bad.vendor, 'select * from public.service_payout_status_due(5)'), /permission denied/);
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'an answer about another transfer is ignored, and a duplicate answer is looked up by our reference',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const x = await sent(ctx, 'duplicate');
        await age(ctx, [x.payoutId]);
        const other = await check(ctx, [{ id: 'none', reference: x.reference, status: 'SUCCESSFUL' }]);
        assert.match(other.asked[0], /transfers\?reference=/);
        assert.equal(other.result.paid, 1);
        const y = await sent(ctx, '7100');
        await age(ctx, [y.payoutId]);
        const wrong = await check(ctx, [{ id: '7100', reference: 'someone-else', status: 'SUCCESSFUL' }]);
        assert.equal(wrong.result.waiting, 1);
        assert.equal((await payoutRow(ctx, y.payoutId)).status, 'processing');
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'money returned after paid alerts the admins once and leaves the books alone',
    async run(ctx) {
      await setSwitch(ctx, true);
      try {
        const x = await sent(ctx, '7200');
        const event = async (s) => (await dbRow(ctx, "select public.service_payout_transfer_event($1, $2, '7200') as r", [x.reference, s])).r;
        await event('SUCCESSFUL');
        const before = (await dbRow(ctx, 'select count(*)::int as n from public.ledger_entries where payout_id = $1', [x.payoutId])).n;
        assert.equal((await event('REVERSED')).alert, 'returned_after_paid');
        await event('REVERSED');
        const po = await payoutRow(ctx, x.payoutId);
        assert.equal(po.status, 'paid');
        assert.ok(po.returned_at);
        const alerts = await dbRow(ctx, "select count(*)::int as n from public.admin_notifications where entity_id = $1 and title = 'A paid payout came back'", [x.payoutId]);
        assert.ok(alerts.n >= 1);
        assert.equal((await dbRow(ctx, 'select count(*)::int as n from public.ledger_entries where payout_id = $1', [x.payoutId])).n, before);
        const sup = (await createAdmin(ctx.admin, 'admin_super')).userId;
        assert.equal((await one(ctx, sup, 'select public.admin_set_payout_status_check_minutes(30) as r', [])).minutes, 30);
        await assert.rejects(() => call(ctx.as, x.world.ops, 'select public.admin_set_payout_status_check_minutes(5)'), /super_admin_required/);
        await ctx.admin.query("update public.booking_policy_settings set payout_status_check_minutes = 15 where id = 'default'");
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'the rollbacks of 285 and 284 run and both migrations apply again',
    async run(ctx) {
      const sql = (name, down) => readFileSync(new URL(`../../../supabase/${down ? 'rollbacks' : 'migrations'}/${name}${down ? '.down' : ''}.sql`, import.meta.url), 'utf8');
      const layers = ['20261211000284_settlement_visible', '20261211000285_payout_release_clarity',
        '20261211000286_provider_settlement_is_payment_in', '20261211000287_payout_fee_on_every_route',
        '20261211000288_payout_method_choice', '20261211000289_payout_handling_record',
        '20261211000292_payout_fee_note'];
      const found = async () => (await dbRow(ctx, "select to_regproc('public.admin_mark_payout_paid_manually') a, to_regprocedure('public.payment_settlement_info(uuid)') b"));
      // Inside a transaction that is undone, so this connection keeps no stale definitions.
      await ctx.admin.query('begin');
      try {
        for (const l of [...layers].reverse()) await ctx.admin.query(sql(l, true));
        assert.deepEqual(await found(), { a: null, b: null });
        for (const l of layers) await ctx.admin.query(sql(l, false));
        assert.ok((await found()).a);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
