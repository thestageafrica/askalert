import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = "A person's plan on their admin page: extend, end and adjust credit, super admin only, with a reason and an audit row";

const REASON = 'Support case, agreed with the owner';
const starter = async (ctx, userId) => (await ctx.admin.query(
  "select public.plan_apply($1, 'plan_buyer_starter', 1, '{\"term_minor\":300000,\"paid_minor\":300000}'::jsonb, null) as r", [userId])).rows[0].r.subscription_id;
const sub = async (ctx, id) => (await ctx.admin.query('select * from public.subscriptions where id = $1', [id])).rows[0];
const audits = async (ctx, user, action) => (await ctx.admin.query('select actor, payload from public.audit_log where record_id = $1 and action = $2', [user, action])).rows;
const DAY = 86400000;

export const tests = [
  {
    name: 'extending moves the end, and a renewal waiting behind it, by the same days',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const sup = await club.staff(ctx, 'admin_super');
      const first = await starter(ctx, who.userId);
      const before = await sub(ctx, first);
      await ctx.admin.query(`insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
        select user_id, plan_id, version, mode, ends_at, ends_at + interval '30 days', 'scheduled' from public.subscriptions where id = $1`, [first]);
      const r = await club.one(ctx, sup, "select public.admin_extend_plan($1, 'buyer', 5, $2) as r", [who.userId, REASON]);
      assert.equal(new Date(r.ends_at) - before.ends_at, 5 * DAY);
      const waiting = (await ctx.admin.query("select starts_at, ends_at from public.subscriptions where user_id = $1 and status = 'scheduled'", [who.userId])).rows[0];
      assert.equal(+waiting.starts_at, +(await sub(ctx, first)).ends_at);
      assert.equal(waiting.ends_at - waiting.starts_at, 30 * DAY);
      const [row] = await audits(ctx, who.userId, 'admin.extend_plan');
      assert.deepEqual([row.actor, row.payload.days, row.payload.reason], [sup.userId, 5, REASON]);
      for (const days of [0, 366, null]) {
        await assert.rejects(() => club.one(ctx, sup, "select public.admin_extend_plan($1, 'buyer', $2, $3) as r", [who.userId, days, REASON]), /days_invalid/);
      }
    },
  },
  {
    name: 'ending puts the person on the free allowance, keeps the history and names the staff member',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const sup = await club.staff(ctx, 'admin_super');
      const id = await starter(ctx, who.userId);
      await club.one(ctx, sup, "select public.admin_end_plan($1, 'buyer', $2) as r", [who.userId, REASON]);
      const row = await sub(ctx, id);
      assert.deepEqual([row.status, row.ended_by, row.ended_reason], ['ended_by_staff', sup.userId, REASON]);
      const page = await club.one(ctx, sup, "select public.admin_user_plan($1, 'buyer') as r", [who.userId]);
      assert.equal(page.rows.find((r) => r.id === id).status, 'ended_by_staff');
      assert.ok(page.rows.some((r) => r.free && r.status === 'active'));
      assert.equal((await audits(ctx, who.userId, 'admin.end_plan')).length, 1);
      await assert.rejects(() => club.one(ctx, sup, "select public.admin_end_plan($1, 'buyer', $2) as r", [who.userId, REASON]), /no_paid_plan/);
    },
  },
  {
    name: 'credit goes up and down through the ledger, never below zero, with the staff id shown',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const sup = await club.staff(ctx, 'admin_super');
      const adjust = (amount) => club.one(ctx, sup, "select public.admin_adjust_credit($1, 'buyer', $2, $3) as r", [who.userId, amount, REASON]);
      const balance = async () => club.one(ctx, sup, "select public.admin_wallet_ledger($1, 'buyer') as r", [who.userId]);
      const start = (await balance()).balance_minor;
      await adjust(50000);
      await adjust(-20000);
      const ledger = await balance();
      assert.equal(ledger.balance_minor, start + 30000);
      assert.deepEqual(ledger.rows.slice(0, 2).map((r) => r.staff_id), [sup.userId, sup.userId]);
      await assert.rejects(() => adjust(-90000000));
      for (const amount of [0, 150, null]) await assert.rejects(() => adjust(amount), /amount_invalid/);
      assert.equal((await balance()).balance_minor, start + 30000);
      assert.equal((await audits(ctx, who.userId, 'admin.adjust_credit')).length, 2);
    },
  },
  {
    name: 'only a super admin, only with a reason of 10 characters; the older credit and end-plan functions too',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const sup = await club.staff(ctx, 'admin_super');
      await starter(ctx, who.userId);
      const calls = [
        "select public.admin_extend_plan($1, 'buyer', 5, $2) as r", "select public.admin_end_plan($1, 'buyer', $2) as r",
        "select public.admin_adjust_credit($1, 'buyer', 10000, $2) as r", "select public.admin_grant_credits($1, 'buyer', 100, $2) as r",
        "select public.admin_revoke_credits($1, 'buyer', 100, $2) as r", "select public.admin_void_credits($1, 'buyer', 100, $2) as r",
        "select public.admin_revoke_plan($1, 'buyer', $2) as r",
      ];
      const others = [who];
      for (const role of ['admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) others.push(await club.staff(ctx, role));
      for (const sql of calls) {
        for (const person of others) await assert.rejects(() => club.one(ctx, person, sql, [who.userId, REASON]), /permission_denied/, sql);
        await assert.rejects(() => club.one(ctx, sup, sql, [who.userId, 'too short']), /reason_required/, sql);
        await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query(sql, [who.userId, REASON])), /permission denied/);
      }
      for (const person of [others[0], others[2]]) {
        await assert.rejects(() => club.one(ctx, person, "select public.admin_user_plan($1, 'buyer') as r", [who.userId]), /permission_denied/);
        await assert.rejects(() => club.one(ctx, person, 'select public.admin_plan_summary() as r', []), /permission_denied/);
      }
      const seen = await club.one(ctx, others[4], "select public.admin_user_plan($1, 'buyer') as r", [who.userId]);
      assert.equal(seen.rows.find((r) => !r.free).price_paid_minor, 300000);
    },
  },
  {
    name: 'the dashboard summary counts plans and carries no person or amount',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const read = () => club.one(ctx, sup, 'select public.admin_plan_summary() as r', []);
      const before = await read();
      const who = await club.buyer(ctx);
      const id = await starter(ctx, who.userId);
      await ctx.admin.query("update public.subscriptions set ends_at = now() + interval '3 days' where id = $1", [id]);
      const mid = await read();
      const count = (s) => s.active.reduce((sum, a) => sum + a.count, 0);
      assert.equal(count(mid), count(before) + 1);
      assert.equal(mid.ending_7_days, before.ending_7_days + 1);
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '30 days', ends_at = now() - interval '1 day' where id = $1", [id]);
      assert.equal((await read()).ended_30_days, before.ended_30_days + 1);
      assert.doesNotMatch(JSON.stringify(mid), new RegExp(`${who.userId}|minor`));
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000375_admin_subscriptions', true));
      const gate = async () => (await ctx.admin.query("select pg_get_functiondef('public.admin_grant_credits(uuid,text,integer,text)'::regprocedure) as d")).rows[0].d;
      assert.doesNotMatch(await gate(), /plan_staff_gate/);
      await ctx.admin.query(club.migration('20261211000375_admin_subscriptions'));
      assert.match(await gate(), /plan_staff_gate/);
    },
  },
  cleanup,
];
