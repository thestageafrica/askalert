import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, payoutRow, setSwitch } from '../p35-fixtures.mjs';
import { runPayoutStatusChecks, runPayoutTransfers } from '../../../supabase/functions/process-jobs/payout-transfers.ts';
import { missingWords, transferBlockText } from '../../../apps/admin/src/lib/release-queue.ts';

export const title = 'Paying a payout by bank transfer or by hand, and never twice';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const superAdmin = async (ctx) => ({ userId: (await createAdmin(ctx.admin, 'admin_super')).userId });
const releaseBy = (ctx, x, route) => one(ctx, x.world.ops, 'select public.admin_release_payout($1, $2, $3) as r', [x.payoutId, 'test', route]);
const manual = (ctx, who, x) =>
  one(ctx, who, 'select public.admin_mark_payout_paid_manually($1, $2, $3) as r', [x.payoutId, 'paid from the company account', 'TRF-350']);
const setMethod = (ctx, who, method, reason = 'owner decision') =>
  one(ctx, who, 'select public.admin_set_payout_method($1, $2) as r', [method, reason]);
const queueRow = async (ctx, x) =>
  (await one(ctx, x.world.ops, "select public.admin_list_release_queue('all') as r", [])).rows.find((r) => r.id === x.payoutId);
const switchOnly = (ctx, on, sandbox = true) =>
  ctx.admin.query("update public.payment_provider_settings set staged_strategies_enabled = $1, sandbox = $2, flutterwave_hold_confirmed = false, legal_opinion_on_file = false where id = 'default'", [on, sandbox]);
const event = async (ctx, x, status) => (await dbRow(ctx, 'select public.service_payout_transfer_event($1, $2, $3) as r', [x.reference, status, '1'])).r;
const lines = async (ctx, x) =>
  JSON.stringify((await ctx.admin.query(
    'select account, debit_minor, credit_minor, memo_code from public.ledger_entries where payout_id = $1 order by account, debit_minor, credit_minor',
    [x.payoutId])).rows);
const clearQueue = (ctx) => ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");

/** The job client, backed by the test database. */
const client = (ctx) => ({
  async rpc(name, args) {
    const keys = Object.keys(args);
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
    const set = name === 'service_payout_transfer_claim' || name === 'service_payout_status_due';
    const { rows } = await ctx.admin.query(set ? `select * from public.${name}(${list})` : `select public.${name}(${list}) as r`, keys.map((k) => args[k]));
    return { data: set ? rows : rows[0].r, error: null };
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { sandbox: true } }) }) }) }),
});
/** Runs a worker with recorded provider answers; nothing leaves the machine. */
async function stubbed(ctx, run, answer) {
  const realFetch = globalThis.fetch;
  const realDeno = globalThis.Deno;
  const sends = [];
  globalThis.Deno = { env: { get: () => 'stub-key' } };
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (body) sends.push(body.reference);
    const a = answer(String(url), body);
    return { ok: a.status < 300, status: a.status, json: async () => a.body };
  };
  try {
    return { result: await run(client(ctx), () => {}), sends };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.Deno = realDeno;
  }
}
const said = (status, data) => () => ({ status, body: { status: 'success', data } });
const timeout = () => {
  throw new Error('timeout');
};

async function withSwitch(ctx, run) {
  await clearQueue(ctx);
  await setSwitch(ctx, true);
  try {
    await run();
  } finally {
    await setSwitch(ctx, false);
  }
}

export const tests = [
  {
    name: 'default is Manual; Automatic is refused while a condition is missing, named with a link; super admin with a reason, audited',
    async run(ctx) {
      await clearQueue(ctx);
      await setSwitch(ctx, false);
      const x = await job(ctx);
      const sup = await superAdmin(ctx);
      const get = () => one(ctx, sup, 'select public.admin_get_payout_method() as r', []);
      assert.deepEqual(await get(), { method: 'manual', effective: 'manual', missing: ['transfer_switch'] });
      await assert.rejects(() => setMethod(ctx, sup, 'automatic'), /automatic_unavailable: transfer_switch/);
      await switchOnly(ctx, true, false);
      await assert.rejects(() => setMethod(ctx, sup, 'automatic'), /hold_confirmed, legal_opinion/);
      assert.equal(missingWords((await get()).missing).length, 2);
      await switchOnly(ctx, true);
      await assert.rejects(() => setMethod(ctx, x.world.ops, 'automatic'), /super_admin_required/);
      await assert.rejects(() => setMethod(ctx, sup, 'automatic', 'no'), /reason_required/);
      await setMethod(ctx, sup, 'automatic');
      assert.equal((await get()).effective, 'transfer');
      // A condition that lapses later makes the effective route manual again.
      await switchOnly(ctx, false);
      assert.equal((await get()).effective, 'manual');
      await setMethod(ctx, sup, 'manual');
      const audit = await dbRow(ctx, "select count(*)::int as n from public.audit_log where action = 'payout_method_changed'", []);
      assert.ok(audit.n >= 2);
      assert.match(source('apps/admin/src/components/payments/payout-method.tsx'), /href="\/payments\/#provider-settings"/);
      await assert.rejects(() => call(ctx.as, x.vendor, 'select public.admin_get_payout_method()'), /permission_denied/);
    },
  },
  {
    name: 'each button gives its route; no button given follows the setting; the card says why transfer is off',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        await ctx.admin.query("update public.booking_policy_settings set default_payout_method = 'manual' where id = 'default'");
        const a = await job(ctx);
        const b = await job(ctx);
        const c = await job(ctx);
        assert.equal(a.method, 'direct_split', 'default Manual: a new payout is not a transfer');
        assert.equal((await queueRow(ctx, a)).transfer_block, null);
        assert.equal((await releaseBy(ctx, a, 'transfer')).route, 'transfer');
        assert.equal((await releaseBy(ctx, b, 'manual')).route, 'manual');
        assert.equal((await releaseBy(ctx, c, null)).route, 'manual');
        const claimed = (await ctx.admin.query('select payout_id from public.service_payout_transfer_claim(10, 60)')).rows;
        assert.deepEqual(claimed.map((r) => r.payout_id), [a.payoutId]);

        const d = await job(ctx, { bank: false });
        assert.equal((await queueRow(ctx, d)).transfer_block, 'bank');
        await assert.rejects(() => releaseBy(ctx, d, 'transfer'), /bank_missing/);
        const e = await job(ctx);
        await ctx.admin.query(`update public.payouts set fee_snapshot = jsonb_set(fee_snapshot, '{min_payout_minor}', '900000000') where id = $1`, [e.payoutId]);
        assert.equal((await queueRow(ctx, e)).transfer_block, 'below_minimum');
        assert.match(transferBlockText('below_minimum'), /minimum payout/);
      });
      await setSwitch(ctx, false);
      const f = await job(ctx);
      assert.equal((await queueRow(ctx, f)).transfer_block, 'off');
      await assert.rejects(() => releaseBy(ctx, f, 'transfer'), /transfer_off/);
    },
  },
  {
    name: 'automatic: success is paid; a refusal returns to Ready with the reason and can then be paid by hand',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        const ok = await job(ctx);
        await releaseBy(ctx, ok, 'transfer');
        await stubbed(ctx, runPayoutTransfers, said(200, { id: 11, status: 'SUCCESSFUL' }));
        assert.equal((await payoutRow(ctx, ok.payoutId)).status, 'paid');

        const bad = await job(ctx);
        await releaseBy(ctx, bad, 'transfer');
        await stubbed(ctx, runPayoutTransfers, () => ({ status: 400, body: { status: 'error', message: 'Insufficient funds in your wallet' } }));
        const back = await payoutRow(ctx, bad.payoutId);
        assert.deepEqual([back.status, back.transfer_unsure, back.failure_reason], ['pending', false, 'The Flutterwave balance is too low to send it.']);
        // Nothing is retried by itself.
        const again = await stubbed(ctx, runPayoutTransfers, said(200, { id: 12, status: 'SUCCESSFUL' }));
        assert.equal(again.sends.length, 0);
        await releaseBy(ctx, bad, 'manual');
        await manual(ctx, await superAdmin(ctx), bad);
        const paid = await payoutRow(ctx, bad.payoutId);
        assert.deepEqual([paid.status, paid.method], ['paid', 'direct_split']);
      });
    },
  },
  {
    name: 'timeout: cannot be paid by hand, retries with the same reference, and the status check finishes it',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        const x = await job(ctx);
        await releaseBy(ctx, x, 'transfer');
        const first = await stubbed(ctx, runPayoutTransfers, timeout);
        const sup = await superAdmin(ctx);
        await assert.rejects(() => manual(ctx, sup, x), /transfer_already_sent/);
        await ctx.admin.query('update public.payouts set next_attempt_at = null where id = $1', [x.payoutId]);
        const second = await stubbed(ctx, runPayoutTransfers, () => ({ status: 400, body: { status: 'error', message: 'Duplicate reference' } }));
        assert.deepEqual(second.sends, first.sends);
        await ctx.admin.query("update public.payouts set status_checked_at = now() - interval '20 minutes' where id = $1", [x.payoutId]);
        await stubbed(ctx, runPayoutStatusChecks, said(200, [{ reference: x.reference, status: 'SUCCESSFUL' }]));
        assert.equal((await payoutRow(ctx, x.payoutId)).status, 'paid');
      });
    },
  },
  {
    name: 'retries used up without an answer: by hand stays blocked, resending keeps the reference, a late success is recorded once',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        const x = await job(ctx);
        await releaseBy(ctx, x, 'transfer');
        await ctx.admin.query(`update public.payouts set attempts =
          (select payout_transfer_max_attempts - 1 from public.booking_policy_settings where id = 'default') where id = $1`, [x.payoutId]);
        const first = await stubbed(ctx, runPayoutTransfers, timeout);
        assert.equal((await payoutRow(ctx, x.payoutId)).status, 'failed');
        await one(ctx, x.world.ops, 'select public.admin_retry_payout($1) as r', [x.payoutId]);
        assert.equal((await queueRow(ctx, x)).transfer_unconfirmed, true);
        await assert.rejects(() => releaseBy(ctx, x, 'manual'), /transfer_unconfirmed/);
        await assert.rejects(async () => manual(ctx, await superAdmin(ctx), x), /transfer_already_sent/);
        await releaseBy(ctx, x, 'transfer');
        const second = await stubbed(ctx, runPayoutTransfers, timeout);
        assert.deepEqual(second.sends, first.sends);
        await event(ctx, x, 'SUCCESSFUL');
        assert.equal((await payoutRow(ctx, x.payoutId)).status, 'paid');

        // The same, but the success arrives while the payout is waiting to be released again.
        const y = await job(ctx);
        await releaseBy(ctx, y, 'transfer');
        await ctx.admin.query(`update public.payouts set attempts =
          (select payout_transfer_max_attempts - 1 from public.booking_policy_settings where id = 'default') where id = $1`, [y.payoutId]);
        await stubbed(ctx, runPayoutTransfers, timeout);
        await one(ctx, y.world.ops, 'select public.admin_retry_payout($1) as r', [y.payoutId]);
        await event(ctx, y, 'SUCCESSFUL');
        const paid = await payoutRow(ctx, y.payoutId);
        assert.deepEqual([paid.status, paid.method], ['paid', 'transfer']);
        const once = await lines(ctx, y);
        await event(ctx, y, 'SUCCESSFUL');
        assert.equal(await lines(ctx, y), once);
      });
    },
  },
  {
    name: 'no double transfer: double press, a second route, two workers, and the same webhook twice',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        const x = await job(ctx);
        await releaseBy(ctx, x, 'transfer');
        assert.equal((await releaseBy(ctx, x, 'transfer')).idempotent, true);
        assert.equal((await releaseBy(ctx, x, 'manual')).route, 'transfer');
        const first = await stubbed(ctx, runPayoutTransfers, said(200, { id: 21, status: 'NEW' }));
        const second = await stubbed(ctx, runPayoutTransfers, said(200, { id: 22, status: 'NEW' }));
        assert.deepEqual([first.sends.length, second.sends.length], [1, 0]);
        await event(ctx, x, 'SUCCESSFUL');
        const once = await lines(ctx, x);
        await event(ctx, x, 'SUCCESSFUL');
        assert.equal(await lines(ctx, x), once);
        await assert.rejects(async () => manual(ctx, await superAdmin(ctx), x), /payout_already_paid/);
      });
    },
  },
  {
    name: 'both routes give the same fee and ledger lines, and the day counts them apart',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        const counts = async (x) => (await one(ctx, x.world.ops, 'select public.admin_payout_route_counts() as r', []))
          .reduce((t, d) => [t[0] + d.by_transfer, t[1] + d.by_hand], [0, 0]);
        const auto = await job(ctx);
        const hand = await job(ctx);
        const before = await counts(auto);
        await releaseBy(ctx, auto, 'transfer');
        await stubbed(ctx, runPayoutTransfers, said(200, { id: 31, status: 'SUCCESSFUL' }));
        await releaseBy(ctx, hand, 'manual');
        await manual(ctx, await superAdmin(ctx), hand);
        const [a, b] = [await payoutRow(ctx, auto.payoutId), await payoutRow(ctx, hand.payoutId)];
        assert.ok(a.payout_fee_minor > 0);
        assert.equal(b.payout_fee_minor, a.payout_fee_minor);
        assert.equal(await lines(ctx, hand), await lines(ctx, auto));
        const after = await counts(auto);
        assert.deepEqual([after[0] - before[0], after[1] - before[1]], [1, 1]);
      });
    },
  },
  {
    name: 'automatic release follows the default: Manual sends nothing',
    async run(ctx) {
      await withSwitch(ctx, async () => {
        await ctx.admin.query("update public.booking_policy_settings set default_payout_method = 'manual', payout_release_mode = 'automatic' where id = 'default'");
        try {
          const x = await job(ctx);
          await ctx.admin.query('select public.release_due_payouts()');
          const p = await payoutRow(ctx, x.payoutId);
          assert.deepEqual([p.status, p.method], ['processing', 'direct_split']);
          const run = await stubbed(ctx, runPayoutTransfers, said(200, { id: 41, status: 'NEW' }));
          assert.equal(run.sends.length, 0);
        } finally {
          await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual' where id = 'default'");
        }
      });
    },
  },
  {
    name: 'the rollback of 288 runs and the migration applies again',
    async run(ctx) {
      const has = async () => (await dbRow(ctx, "select to_regprocedure('public.admin_release_payout(uuid,text,text)') is not null as n", [])).n;
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000292_payout_fee_note.down.sql'));
        await ctx.admin.query(source('supabase/rollbacks/20261211000289_payout_handling_record.down.sql'));
        await ctx.admin.query(source('supabase/rollbacks/20261211000288_payout_method_choice.down.sql'));
        assert.equal(await has(), false);
        await ctx.admin.query(source('supabase/migrations/20261211000288_payout_method_choice.sql'));
        assert.equal(await has(), true);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
  cleanup,
];
