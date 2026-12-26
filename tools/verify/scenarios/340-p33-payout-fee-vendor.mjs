import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { asAnon, svc } from '../p24x-fixtures.mjs';
import { JOB, booking, call, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';
import { addBank } from '../p35-fixtures.mjs';
import { transferOutcome } from '../../../supabase/functions/process-jobs/payout-transfers.ts';

export const title = 'Payout fee: the vendor pays it, small payouts carry over, snapshots, notices, screens and margin';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];
const rpc = async (ctx, who, sql, params) => (await call(ctx.as, who, sql, params)).rows[0].r;
const RANGES = [
  { up_to_minor: 500000, fee_minor: 1075, stamp_duty_minor: 0, confirmed: false },
  { up_to_minor: 5000000, fee_minor: 2688, stamp_duty_minor: 0, confirmed: false },
  { up_to_minor: null, fee_minor: 5375, stamp_duty_minor: 0, confirmed: false },
];
const setFees = (ctx, who, ranges = RANGES, min = 0, pct = 50, reason = 'fee test') =>
  call(ctx.as, who, 'select public.admin_set_payout_fee_settings($1::jsonb, $2, $3, $4)', [JSON.stringify(ranges), min, pct, reason]);
const setSwitch = (ctx, on) =>
  ctx.admin.query("update public.payment_provider_settings set staged_strategies_enabled = $1, sandbox = true where id = 'default'", [on])
    .then(() => ctx.admin.query("update public.booking_policy_settings set default_payout_method = $1 where id = 'default'", [on ? 'automatic' : 'manual']));
const withSwitch = (run) => async (ctx) => {
  await setSwitch(ctx, true);
  try {
    await run(ctx);
  } finally {
    await setSwitch(ctx, false);
  }
};
const payoutRow = (ctx, id) => one(ctx, 'select * from public.payouts where id = $1', [id]);
const claim = async (ctx) => (await svc(ctx.as, 'select * from public.service_payout_transfer_claim(50, 60)')).rows;
const notices = async (ctx, key) => (await ctx.admin.query('select * from public.notifications where dedupe_key = $1', [key])).rows;

/** A vendor with a real booking, whose profile the direct payout rows below reuse. */
async function vendorWorld(ctx) {
  const w = await makeWorld(ctx);
  const x = await fixedBookingInService(ctx, w, JOB);
  const profile = await one(ctx, 'select vendor_profile_id as id from public.bookings where id = $1', [x.bookingId]);
  const ops = await createAdmin(ctx.admin, 'admin_operations');
  await addBank(ctx, x.vendor);
  return { w, x, ops, profileId: profile.id, vendor: x.vendor };
}
async function payout(ctx, c, amount, method = 'transfer') {
  const r = await one(ctx, `insert into public.payouts (vendor_profile_id, amount_minor, currency, status, method, eligible_at)
    values ($1, $2, 'NGN', 'pending', $3, timezone('utc', now()) - interval '1 minute') returning id`, [c.profileId, amount, method]);
  return r.id;
}
const release = (ctx, c, id) => rpc(ctx, c.ops, "select public.admin_release_payout($1, 'test') as r", [id]);
const earning = async (ctx, c, id) => (await rpc(ctx, c.vendor, 'select public.vendor_list_earnings() as r')).find((e) => e.id === id);

export const tests = [
  {
    name: 'each range takes its fee off what is sent, the books balance, and direct-split payouts are untouched',
    run: withSwitch(async (ctx) => {
      const c = await vendorWorld(ctx);
      for (const [amount, fee] of [[500000, 1075], [500001, 2688], [5000000, 2688], [5000001, 5375]]) {
        const id = await payout(ctx, c, amount);
        assert.equal((await release(ctx, c, id)).status, 'processing');
        const sent = (await claim(ctx)).find((r) => r.payout_id === id);
        assert.equal(sent.amount_minor, amount - fee, String(amount));
        const p = await payoutRow(ctx, id);
        assert.deepEqual([p.amount_minor, p.payout_fee_minor, p.carried_in_minor], [amount, fee, 0]);
        await svc(ctx.as, 'select public.service_mark_payout_paid($1, null)', [id]);
        const l = await one(ctx, `select sum(debit_minor)::int d, sum(credit_minor)::int c,
            sum(credit_minor - debit_minor) filter (where account = 'vendor_paid')::int sent,
            sum(credit_minor) filter (where account = 'payout_fee_recovered')::int fee
          from public.ledger_entries where payout_id = $1`, [id]);
        assert.deepEqual([l.d - l.c, l.sent, l.fee], [0, amount - fee, fee]);
      }
      // With the switch on every new payout is a transfer, so the direct one is made with it off.
      await setSwitch(ctx, false);
      const split = await payout(ctx, c, 500000, 'direct_split');
      await release(ctx, c, split);
      const p = await payoutRow(ctx, split);
      // Migration 287: the vendor pays the bank cost on this route too.
      assert.ok(p.fee_snapshot && p.payout_fee_minor > 0);
    }),
  },
  {
    name: 'a small payout waits, the vendor is told once, and it goes out with the next one for one fee',
    run: withSwitch(async (ctx) => {
      const c = await vendorWorld(ctx);
      const small = await payout(ctx, c, 2000);
      const held = await release(ctx, c, small);
      assert.deepEqual([held.status, held.reason], ['pending', 'below_minimum']);
      await release(ctx, c, small);
      const told = await notices(ctx, `payout_below_min:${small}`);
      assert.equal(told.length, 1);
      assert.match(told[0].body, /Your balance is below the minimum payout/);
      assert.equal((await earning(ctx, c, small)).below_minimum, true);

      const next = await payout(ctx, c, 600000);
      assert.equal((await release(ctx, c, next)).status, 'processing');
      const lead = await payoutRow(ctx, next);
      assert.deepEqual([lead.carried_in_minor, lead.payout_fee_minor], [2000, 2688]);
      assert.equal((await payoutRow(ctx, small)).carried_by, next);
      const sent = (await claim(ctx)).filter((r) => [small, next].includes(r.payout_id));
      assert.deepEqual(sent.map((r) => [r.payout_id, r.amount_minor]), [[next, 602000 - 2688]]);

      // A failed send gives the carried payout back and takes no fee.
      await svc(ctx.as, "select public.service_mark_payout_failed($1, 'bad_account')", [next]);
      const back = await payoutRow(ctx, small);
      assert.deepEqual([back.status, back.carried_by], ['pending', null]);
      assert.deepEqual([(await payoutRow(ctx, next)).payout_fee_minor, (await payoutRow(ctx, next)).carried_in_minor], [0, 0]);
      await call(ctx.as, c.ops, 'select public.admin_retry_payout($1)', [next]);
      await release(ctx, c, next);
      await svc(ctx.as, 'select public.service_mark_payout_paid($1, null)', [next]);
      assert.deepEqual([(await payoutRow(ctx, small)).status, (await payoutRow(ctx, next)).status], ['paid', 'paid']);
      const net = await one(ctx, `select sum(credit_minor - debit_minor)::int n from public.ledger_entries
         where account = 'vendor_paid' and payout_id = any($1)`, [[small, next]]);
      assert.equal(net.n, 602000 - 2688);
    }),
  },
  {
    name: 'the minimum payout holds, and the automatic run combines what was carried',
    run: withSwitch(async (ctx) => {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      try {
        await setFees(ctx, sup, RANGES, 1000000);
        const c = await vendorWorld(ctx);
        const a = await payout(ctx, c, 600000);
        const b = await payout(ctx, c, 700000);
        await ctx.admin.query("update public.payouts set eligible_at = eligible_at - interval '1 hour' where id = $1", [a]);
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'automatic'");
        await svc(ctx.as, 'select public.release_due_payouts()');
        const rows = [await payoutRow(ctx, a), await payoutRow(ctx, b)];
        assert.deepEqual(rows.map((r) => r.status), ['processing', 'processing']);
        assert.equal(rows[0].carried_by, b);
        assert.equal(rows[1].carried_in_minor, 600000);
      } finally {
        await ctx.admin.query("update public.booking_policy_settings set payout_release_mode = 'manual'");
        await setFees(ctx, sup);
      }
    }),
  },
  {
    name: 'a change to the table applies to new payouts only',
    run: withSwitch(async (ctx) => {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const c = await vendorWorld(ctx);
      const old = await payout(ctx, c, 600000);
      try {
        await setFees(ctx, sup, [{ up_to_minor: null, fee_minor: 9000, stamp_duty_minor: 5000, confirmed: false }]);
        const fresh = await payout(ctx, c, 600000);
        await release(ctx, c, old);
        await release(ctx, c, fresh);
        assert.equal((await payoutRow(ctx, old)).payout_fee_minor, 2688);
        const f = await payoutRow(ctx, fresh);
        assert.deepEqual([f.payout_fee_minor, f.stamp_duty_minor], [9000, 5000]);
      } finally {
        await setFees(ctx, sup);
      }
    }),
  },
  {
    name: 'vendor, admin and notices show gross, fee and net, with no commission or buyer on the vendor side',
    run: withSwitch(async (ctx) => {
      const c = await vendorWorld(ctx);
      const id = await payout(ctx, c, 1000000);
      const before = await earning(ctx, c, id);
      assert.deepEqual([before.gross_minor, before.payout_fee_minor, before.net_minor, before.fee_estimated], [1000000, 2688, 997312, true]);
      const queue = (await rpc(ctx, c.ops, "select public.admin_list_release_queue('all') as r")).rows.find((r) => r.id === id);
      assert.deepEqual([queue.gross_minor, queue.payout_fee_minor, queue.net_minor], [1000000, 2688, 997312]);
      await release(ctx, c, id);
      await svc(ctx.as, 'select public.service_mark_payout_paid($1, null)', [id]);
      for (const key of [`payout_processing:${id}`, `payout_paid:${id}`]) {
        const [n] = await notices(ctx, key);
        assert.match(n.body, /₦10,000(\.00)? .*Payout fee: ₦26\.88.*You receive ₦9,973\.12/, n.body);
        assert.equal(n.data.payout_fee_minor, 2688);
        assert.equal(n.data.amount_minor, 997312);
        assert.doesNotMatch(n.body, /commission|buyer|escrow|held|protected/i);
      }
      const after = await earning(ctx, c, id);
      assert.deepEqual([after.net_minor, after.fee_estimated], [997312, false]);
      assert.doesNotMatch(Object.keys(after).join(), /commission|buyer|budget/i);
      // Migration 290: signed-in users no longer call the old detail function; the earnings list carries the figures.
      assert.deepEqual([after.gross_minor, after.payout_fee_minor], [1000000, 2688]);
    }),
  },
  {
    name: 'a real booking payout takes the transfer path and sends the net; the margin list includes fee and stamp duty',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      await setSwitch(ctx, true);
      try {
        const w = await makeWorld(ctx);
        const x = await fixedBookingInService(ctx, w, JOB);
        await addBank(ctx, x.vendor);
        let b = await booking(ctx.admin, x.bookingId);
        await call(ctx.as, x.vendor, 'select public.booking_vendor_mark_job_done($1,$2)', [x.bookingId, b.state_version]);
        b = await booking(ctx.admin, x.bookingId);
        await call(ctx.as, w.buyer, 'select public.booking_buyer_confirm_job_done($1,$2)', [x.bookingId, b.state_version]);
        const po = await one(ctx, 'select * from public.payouts where booking_id = $1', [x.bookingId]);
        assert.equal(po.method, 'transfer');
        await call(ctx.as, w.ops, "select public.admin_release_payout($1, 'test')", [po.id]);
        const sent = (await claim(ctx)).find((r) => r.payout_id === po.id);
        const fee = po.amount_minor <= 500000 ? 1075 : po.amount_minor <= 5000000 ? 2688 : 5375;
        assert.equal(sent.amount_minor, po.amount_minor - fee);
        await svc(ctx.as, 'select public.service_mark_payout_paid($1, null)', [po.id]);
        const margin = async () => Number((await svc(ctx.as,
          "select margin_minor from public.payment_margin_rows(timezone('utc', now()) - interval '1 day', timezone('utc', now()) + interval '1 minute') where payment_id = $1",
          [po.payment_id])).rows[0].margin_minor);
        // The vendor paid the fee, so it costs AskAlert nothing.
        const base = await margin();
        // The provider charged more than the table, and stamp duty: the difference is AskAlert's loss.
        await svc(ctx.as, 'select public.service_record_payout_actual_fee($1, $2)', [po.reference, fee + 700]);
        assert.equal(await margin(), base - 700);
        await ctx.admin.query('update public.payouts set stamp_duty_cost_minor = 5000 where id = $1', [po.id]);
        assert.equal(await margin(), base - 5700);
        const report = await rpc(ctx, sup, 'select public.admin_payment_margin_report() as r');
        assert.equal(report.negative_margin.some((m) => m.payment_id === po.payment_id), base - 5700 < 0);
      } finally {
        await setSwitch(ctx, false);
      }
    },
  },
  {
    name: 'the transfer answer carries its fee in kobo',
    async run() {
      const out = transferOutcome(200, { status: 'success', data: { id: 7, status: 'NEW', fee: 26.875 } });
      assert.deepEqual([out.outcome, out.feeMinor], ['queued', 2688]);
    },
  },
  {
    name: 'only a super admin changes the table, inside bounds, with an audit row; anon cannot reach it',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const c = await vendorWorld(ctx);
      for (const who of [ops, c.vendor, c.w.buyer]) await assert.rejects(() => setFees(ctx, who), /permission_denied/);
      await assert.rejects(() => asAnon(ctx.as, "select public.admin_set_payout_fee_settings('[]'::jsonb, 0, 50, 'x')"), /permission denied/);
      await assert.rejects(() => asAnon(ctx.as, 'select public.admin_get_payout_fee_settings()'), /permission denied/);
      await assert.rejects(() => call(ctx.as, c.vendor, 'select public.payout_fee_apply(gen_random_uuid())'), /permission denied/);
      await assert.rejects(() => setFees(ctx, sup, RANGES, 0, 50, ''), /reason_required/);
      const bad = [
        [[], 0, 50], [[{ up_to_minor: null, fee_minor: 100001, stamp_duty_minor: 0 }], 0, 50],
        [[{ up_to_minor: 5, fee_minor: 1, stamp_duty_minor: 0 }], 0, 50], [RANGES, -1, 50], [RANGES, 0, 0],
        [[RANGES[1], RANGES[0], RANGES[2]], 0, 50],
      ];
      for (const [r, min, pct] of bad) await assert.rejects(() => setFees(ctx, sup, r, min, pct), /out_of_bounds/);
      await setFees(ctx, sup, RANGES, 100, 40, 'provider letter');
      try {
        const a = await one(ctx, "select actor, payload from public.audit_log where table_name = 'payout_fee_settings' order by created_at desc limit 1");
        assert.equal(a.actor, sup.userId);
        assert.deepEqual([a.payload.old.fee_share_limit_pct, a.payload.new.fee_share_limit_pct, a.payload.reason], [50, 40, 'provider letter']);
      } finally {
        await setFees(ctx, sup);
      }
    },
  },
  {
    name: 'the rollback of 280 runs and the migration applies again',
    async run(ctx) {
      const file = (dir, n) => readFileSync(new URL(`../../../supabase/${dir}/${n}`, import.meta.url), 'utf8');
      // Run inside a transaction that is undone: a connection that saw the columns dropped keeps a stale row type.
      await ctx.admin.query('begin');
      try {
        const found = async () => (await one(ctx, "select to_regprocedure('public.payout_fee_apply(uuid)') f")).f;
        // The later layer over the release and queue functions comes off first and goes back last.
        await ctx.admin.query(file('rollbacks', '20261211000292_payout_fee_note.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000289_payout_handling_record.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000288_payout_method_choice.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000287_payout_fee_on_every_route.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000285_payout_release_clarity.down.sql'));
        await ctx.admin.query(file('rollbacks', '20261211000280_payout_fee_vendor.down.sql'));
        assert.equal(await found(), null);
        await ctx.admin.query(file('migrations', '20261211000280_payout_fee_vendor.sql'));
        await ctx.admin.query(file('migrations', '20261211000285_payout_release_clarity.sql'));
        await ctx.admin.query(file('migrations', '20261211000287_payout_fee_on_every_route.sql'));
        await ctx.admin.query(file('migrations', '20261211000288_payout_method_choice.sql'));
        await ctx.admin.query(file('migrations', '20261211000289_payout_handling_record.sql'));
        await ctx.admin.query(file('migrations', '20261211000292_payout_fee_note.sql'));
        assert.notEqual(await found(), null);
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
