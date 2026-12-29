import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
export const title = 'Ivy Club uncollected goods: off does nothing; on reminds twice, lists the order for staff, and staff extend, contact or close with a record';

const DAY = 86400000;
const NAME = '20261211000437_club_uncollected_goods';
const run = async (ctx, at) => (await ctx.admin.query('select public.club_run_uncollected($1) as r', [at])).rows[0].r;
/** Noon in Lagos, `days` after the order became ready. */
const noon = (days, ready) => { const d = new Date(ready.getTime() + days * DAY + 3600000); d.setUTCHours(11, 0, 0, 0); return d < new Date(ready.getTime() + days * DAY) ? new Date(d.getTime() + DAY) : d; };
const listed = async (ctx, who, id, status = '') => (await club.one(ctx, who, "select public.admin_club_list('orders', $1) as r", [status ? { status } : {}])).rows.find((r) => r.id === id);
const act = (ctx, who, id, action, note = 'Spoke to the hub', days = null) => club.one(ctx, who, 'select public.admin_club_uncollected_act($1, $2, $3, $4) as r', [id, action, note, days]);
const pickup = async (ctx, id) => (await ctx.admin.query('select * from public.club_pickups where order_id = $1', [id])).rows[0];
const set = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
/** Move the whole pickup into the past, so the last day was `ago` days ago. */
const late = async (ctx, made, ago) => {
  await ctx.admin.query('update public.club_pickups set deadline = now() - make_interval(days => $2) where order_id = $1', [made.order.order_id, ago]);
};
async function cleanup(ctx) {
  await club.flip(ctx, 'club_uncollected_policy', false);
  for (const [k, v] of [['club_collect_days', 14], ['club_collect_reminder_1_days', 7], ['club_collect_reminder_2_days', 12], ['club_storage_fee_day', 0]]) await set(ctx, k, v);
  await club.clubOff(ctx);
}

export const tests = [
  {
    name: 'switched off (as installed): no reminder, no case, 14 days, the list as before, and staff cannot act',
    async run(ctx) {
      assert.equal((await ctx.admin.query("select enabled from public.feature_switches where key = 'club_uncollected_policy'")).rows[0].enabled, false);
      await set(ctx, 'club_collect_days', 30);
      const made = await club.delivered(ctx, { collect: false });
      const id = made.order.order_id;
      const ready = (await pickup(ctx, id)).deadline.getTime() - Date.now();
      assert.ok(Math.abs(ready - 14 * DAY) < 60000, 'the window is still 14 days');
      const told = (await club.notices(ctx, made.me)).length;
      for (const day of [8, 13, 40]) assert.deepEqual(await run(ctx, new Date(Date.now() + day * DAY)), { reminders: 0, cases: 0 });
      assert.equal((await club.notices(ctx, made.me)).length, told);
      const row = await listed(ctx, made.sup, id);
      assert.deepEqual([row.status, 'uncollected' in row], ['paid', false]);
      assert.match(await club.refusedFor(ctx, made.sup, "select public.admin_club_uncollected_act($1, 'close', 'any note') as r", [id]), /policy_off/);
    },
  },
  {
    name: 'on: one reminder on each of the two days, by day only, and none once it is collected',
    async run(ctx) {
      await club.flip(ctx, 'club_uncollected_policy', true);
      await set(ctx, 'club_collect_days', 20);
      const made = await club.delivered(ctx, { collect: false });
      const id = made.order.order_id;
      const k = await pickup(ctx, id);
      const ready = new Date(k.deadline.getTime() - 20 * DAY);
      assert.ok(Math.abs(ready.getTime() - Date.now()) < 60000, 'the window comes from the setting');
      const reminders = async () => (await club.notices(ctx, made.me, 'Please collect your order')).length;
      await run(ctx, noon(5, ready));
      assert.equal(await reminders(), 0);
      const night = noon(8, ready); night.setUTCHours(23);
      await run(ctx, night);
      assert.equal(await reminders(), 0, 'not at night');
      for (let i = 0; i < 2; i += 1) await run(ctx, noon(8, ready));
      assert.equal(await reminders(), 1);
      for (let i = 0; i < 2; i += 1) await run(ctx, noon(13, ready));
      const found = await club.notices(ctx, made.me, 'Please collect your order');
      assert.equal(found.length, 2);
      assert.match(found[1].body, /Scenario lamp is ready\. Collect it by \d+ \w+ \d{4}\. Your code is on your order\./);
      assert.ok(!found[1].body.includes(k.code), 'the code is never in the notice');
      const other = await club.delivered(ctx);
      await run(ctx, noon(13, ready));
      assert.equal((await club.notices(ctx, other.me, 'Please collect your order')).length, 0);
    },
  },
  {
    name: 'after the last day the order is "Not collected" for staff, still paid, never charged, and can still be collected',
    async run(ctx) {
      await club.flip(ctx, 'club_uncollected_policy', true);
      await set(ctx, 'club_storage_fee_day', 50000);
      const made = await club.delivered(ctx, { collect: false });
      const id = made.order.order_id;
      await late(ctx, made, 3);
      const payments = async () => (await ctx.admin.query('select count(*)::int as n from public.payments where user_id = $1', [made.me.userId]).catch(() => ctx.admin.query('select count(*)::int as n from public.payments'))).rows[0].n;
      const before = await payments();
      await run(ctx, new Date());
      await run(ctx, new Date());
      const row = await listed(ctx, made.sup, id, 'uncollected');
      assert.deepEqual([row.status, row.uncollected.days, row.uncollected.fee_minor, row.uncollected.contacts], ['uncollected', 3, 150000, 0]);
      assert.equal(await listed(ctx, made.sup, id, 'paid'), undefined);
      assert.equal((await club.row(ctx, 'club_orders', id)).status, 'paid');
      assert.equal(await payments(), before);
      const { code } = await pickup(ctx, id);
      assert.deepEqual(await club.one(ctx, made.sup, 'select public.admin_club_collect($1, $2) as r', [id, code]), { ok: true });
      assert.equal((await listed(ctx, made.sup, id)).status, 'collected');
      assert.match(await club.refusedFor(ctx, made.sup, "select public.admin_club_uncollected_act($1, 'close', 'any note') as r", [id]), /case_not_open/);
    },
  },
  {
    name: 'staff extend, contact and close, each with a note and a record; an extended order comes back, a closed one does not',
    async run(ctx) {
      await club.flip(ctx, 'club_uncollected_policy', true);
      const made = await club.delivered(ctx, { collect: false });
      const id = made.order.order_id;
      const ops = await club.staff(ctx, 'admin_operations');
      await late(ctx, made, 1);
      await run(ctx, new Date());
      for (const role of ['admin_support', 'admin_readonly', 'admin_finance']) assert.match(await club.refusedFor(ctx, await club.staff(ctx, role), "select public.admin_club_uncollected_act($1, 'close', 'any note') as r", [id]), /permission_denied/);
      await assert.rejects(act(ctx, made.me, id, 'close'), /permission_denied/);
      await assert.rejects(act(ctx, ops, id, 'close', ' '), /note_required/);
      await assert.rejects(act(ctx, ops, id, 'extend'), /days_invalid/);
      await assert.rejects(act(ctx, ops, id, 'sell'), /invalid_action/);
      await act(ctx, ops, id, 'contact');
      await assert.rejects(act(ctx, ops, id, 'contact'), /contacted_today/);
      assert.equal((await club.notices(ctx, made.me, 'Your order is still waiting for you')).length, 1);
      await act(ctx, ops, id, 'extend', 'Member is travelling', 10);
      assert.ok(Math.abs((await pickup(ctx, id)).deadline.getTime() - Date.now() - 10 * DAY) < 60000);
      assert.equal((await club.notices(ctx, made.me, 'You have more time to collect')).length, 1);
      assert.equal((await listed(ctx, ops, id)).status, 'paid');
      assert.equal((await run(ctx, new Date())).cases, 0);
      await late(ctx, made, 1);
      await run(ctx, new Date());
      assert.equal((await listed(ctx, ops, id)).status, 'uncollected');
      await act(ctx, ops, id, 'close', 'Agreed with the member');
      await run(ctx, new Date());
      assert.deepEqual([(await listed(ctx, ops, id)).status, (await listed(ctx, ops, id)).uncollected.note], ['uncollected_closed', 'Agreed with the member']);
      const log = (await ctx.admin.query("select action, payload ->> 'reason' as reason from public.audit_log where record_id = $1 and action like 'club_uncollected_%' order by created_at", [id])).rows;
      assert.deepEqual(log.map((r) => r.action), ['club_uncollected_contact', 'club_uncollected_extend', 'club_uncollected_close']);
      assert.ok(log.every((r) => r.reason));
      // Turning it off hides the cases again.
      await club.flip(ctx, 'club_uncollected_policy', false);
      assert.equal((await listed(ctx, ops, id)).status, 'paid');
    },
  },
  {
    name: 'only the server runs it, the table is closed, and the rollback leaves the order as it was',
    async run(ctx) {
      const made = await club.delivered(ctx, { collect: false });
      for (const who of [made.me, made.sup]) {
        assert.match(await club.refusedFor(ctx, who, 'select public.club_run_uncollected() as r'), /permission denied/);
        assert.match(await club.refusedFor(ctx, who, 'select count(*) as r from public.club_uncollected'), /permission denied/);
      }
      await ctx.admin.query(club.migration(NAME, true));
      try {
        assert.equal((await listed(ctx, made.sup, made.order.order_id)).status, 'paid');
      } finally {
        await ctx.admin.query(club.migration(NAME, false));
      }
      assert.equal((await listed(ctx, made.sup, made.order.order_id)).status, 'paid');
    },
  },
].map((t) => ({ ...t, async run(ctx) { try { await t.run(ctx); } finally { await cleanup(ctx); } } }));
