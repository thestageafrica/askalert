/** Scenario 636: the one notice that tells buyers Export is open (migration 552). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Export is open, for buyers who asked: off by default, the exact number, once each, inside the app only';

const TITLE = 'Ivy Club Export is open';
const tell = (ctx, who, expected = null) => club.one(ctx, who, 'select public.admin_export_open_buyer_notice($1::integer) as r', [expected]);
const asks = async (ctx) => {
  const who = await club.buyer(ctx);
  await ctx.admin.query('insert into public.club_export_watchers (user_id) values ($1)', [who.userId]);
  return who;
};
const count = async (ctx, sql, params) => (await ctx.admin.query(`select count(*)::int as n from ${sql}`, params)).rows[0].n;

export const tests = [
  {
    name: 'nothing leaves while the switch is off, and only people who may open the list can look',
    async run(ctx) {
      const buyer = await asks(ctx);
      const boss = await club.staff(ctx, 'admin_super');
      const helper = await club.staff(ctx, 'admin_support');
      const first = await tell(ctx, boss);
      assert.deepEqual([first.on, first.sent, first.waiting >= 1], [false, 0, true]);
      await assert.rejects(tell(ctx, boss, first.waiting), /export_notice_off/);
      for (const who of [helper, buyer]) await assert.rejects(tell(ctx, who), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_export_open_buyer_notice()')), /permission denied/);
      await club.one(ctx, boss, "select public.admin_set_export_interest_access($1, true, 'Tells the buyers') as r", [helper.userId]);
      assert.equal((await tell(ctx, helper)).waiting, first.waiting);
      assert.equal((await club.notices(ctx, buyer, TITLE)).length, 0);
    },
  },
  {
    name: 'it goes once to each buyer who asked, never by push or WhatsApp, and not again after stop and ask again',
    async run(ctx) {
      const buyer = await asks(ctx);
      const leaving = await asks(ctx);
      await ctx.admin.query('update public.profiles set deletion_requested_at = now() where id = $1', [leaving.userId]);
      const boss = await club.staff(ctx, 'admin_super');
      await club.flip(ctx, 'export_open_buyer_notice', true);
      const { waiting } = await tell(ctx, boss);
      await assert.rejects(tell(ctx, boss, waiting + 1), /count_changed/);
      const outside = () => count(ctx, '(select user_id::text u from public.push_event_deliveries) p where u = $1', [buyer.userId]);
      const messages = () => count(ctx, 'public.whatsapp_outbox');
      const was = [await outside(), await messages()];
      const sent = await tell(ctx, boss, waiting);
      assert.deepEqual([sent.sent, sent.failed, sent.waiting], [waiting, 0, 0]);
      assert.deepEqual([await outside(), await messages()], was);
      const mine = await ctx.admin.query('select mode, url, body from public.notifications where user_id = $1 and title = $2', [buyer.userId, TITLE]);
      assert.deepEqual(mine.rows, [{ mode: 'buyer', url: '/app/club/', body: 'You asked us to tell you when Export opens. Open Ivy Club to see the products.' }]);
      assert.equal((await club.notices(ctx, leaving, TITLE)).length, 0);
      await ctx.admin.query('delete from public.club_export_watchers where user_id = $1', [buyer.userId]);
      await ctx.admin.query('insert into public.club_export_watchers (user_id) values ($1)', [buyer.userId]);
      assert.equal((await tell(ctx, boss)).waiting, 0);
      await assert.rejects(tell(ctx, boss, 0), /count_changed/);
      const log = (await ctx.admin.query("select payload from public.audit_log where actor = $1 and action = 'export_open_buyer_notice_sent'", [boss.userId])).rows;
      assert.deepEqual(log.map((l) => l.payload), [{ sent: waiting, failed: 0 }]);
      await club.flip(ctx, 'export_open_buyer_notice', false);
    },
  },
  {
    name: 'the Export card no longer says the suppliers are verified',
    async run(ctx) {
      assert.equal(await count(ctx, "public.club_settings where intro ~* 'verified' or headline ~* 'verified'"), 0);
    },
  },
  cleanup,
];
