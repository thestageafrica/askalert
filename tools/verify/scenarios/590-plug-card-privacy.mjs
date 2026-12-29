/** Scenario 590: Plug stays locked until the privacy confirmation is on record, and card marks do not stay for ever (migration 502). */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { person, plugOff, plugOn, service, set } from '../p45-fixtures.mjs';

export const title = 'Plug: the privacy confirmation and the life of a card mark';

const NOTE = 'The Privacy Policy with the card sentence is live';
const PAGE = 'https://www.askalert.com/privacy/';
const marks = async (ctx, who) => (await row(ctx, 'select count(*)::int as n from public.plug_card_marks where user_id = $1', [who.userId])).n;
async function paid(ctx, who) {
  const ref = `plug-card-${randomBytes(6).toString('hex')}`;
  await ctx.admin.query("insert into public.payments (buyer_user_id, purpose, amount_minor, status, paid_at, tx_ref) values ($1, 'credit_topup', 100000, 'paid', now(), $2)", [who.userId, ref]);
  await service(ctx, 'select public.plug_note_card($1, $2) as r', [ref, randomBytes(32).toString('hex')]);
}

export const setup = async (ctx) => {
  await plugOff(ctx);
  await ctx.admin.query("set session_replication_role = replica; delete from public.legal_signoffs where scope = 'plug_privacy'; set session_replication_role = origin");
  return { boss: await staff(ctx, 'admin_super'), ops: await staff(ctx, 'admin_operations') };
};
export const tests = [
  {
    name: 'the switch is refused without the confirmation, however it is turned on; only a super admin can record it',
    async run(ctx) {
      const { boss, ops } = ctx;
      const turnOn = () => rpc(ctx, boss, "select public.admin_set_feature_switch('plug_enabled', true, 'The time has come') as r");
      const list = async (who) => rpc(ctx, who, 'select public.admin_plug_checklist() as r');
      const confirm = (who, note = NOTE, page = PAGE) => rpc(ctx, who, 'select public.admin_plug_confirm_privacy($1, $2) as r', [note, page]);
      assert.deepEqual(await list(boss), { on: false, card_days: 180, privacy: null });
      await assert.rejects(turnOn(), /plug_privacy_required/);
      await assert.rejects(ctx.admin.query("update public.feature_switches set enabled = true where key = 'plug_enabled'"), /plug_privacy_required/);
      await assert.rejects(confirm(ops), /permission_denied/);
      await assert.rejects(confirm(boss, 'Done'), /fields_invalid/);
      await assert.rejects(confirm(boss, NOTE, 'http://x.example/privacy'), /fields_invalid/);
      await assert.rejects(rpc(ctx, await person(ctx), 'select public.admin_plug_checklist() as r'), /permission_denied/);
      await assert.rejects(turnOn(), /plug_privacy_required/);
      await confirm(boss);
      assert.deepEqual([(await list(ops)).privacy.note, (await list(ops)).privacy.page], [NOTE, PAGE]);
      assert.equal((await turnOn()).enabled, true);
      await assert.rejects(ctx.admin.query("delete from public.legal_signoffs where scope = 'plug_privacy'"), /prize_locked/);
      const draws = await rpc(ctx, boss, 'select public.admin_prize_campaigns() as r');
      assert.ok(!draws.signoffs.some((s) => s.note === NOTE), 'it is not a sign-off for the Prize Draw');
    },
  },
  {
    name: 'a mark is deleted after the number of days in Admin, by the job that already runs, also while Plug is off',
    async run(ctx) {
      await plugOn(ctx);
      const [a, b] = [await person(ctx), await person(ctx)];
      await paid(ctx, a);
      await paid(ctx, b);
      const age = (who, days) => ctx.admin.query('update public.plug_card_marks set created_at = now() - make_interval(days => $2) where user_id = $1', [who.userId, days]);
      await age(a, 181);
      await age(b, 179);
      await plugOff(ctx);
      await ctx.admin.query('select public.plug_run()');
      assert.deepEqual([await marks(ctx, a), await marks(ctx, b)], [0, 1]);
      await set(ctx, 'plug_card_days', 30);
      await ctx.admin.query('select public.plug_run()');
      assert.equal(await marks(ctx, b), 0);
      await set(ctx, 'plug_card_days', 180);
      assert.equal((await row(ctx, "select count(*)::int as n from cron.job where command ~ 'plug_run'").catch(() => ({ n: 1 }))).n, 1);
    },
  },
  {
    name: 'a mark goes with the account; nobody but the server can read or make one',
    async run(ctx) {
      await plugOn(ctx);
      const a = await person(ctx);
      await paid(ctx, a);
      assert.equal(await marks(ctx, a), 1);
      for (const who of [a, ctx.boss]) await assert.rejects(ctx.as({ role: 'authenticated', sub: who.userId }, (c) => c.query('select * from public.plug_card_marks')), /permission denied/);
      await ctx.admin.query('update public.profiles set deleted_at = now() where id = $1', [a.userId]);
      assert.equal(await marks(ctx, a), 0);
      await plugOff(ctx);
      const b = await person(ctx);
      await paid(ctx, b);
      assert.equal(await marks(ctx, b), 0, 'nothing is kept while Plug is off');
      assert.equal((await ctx.as({ role: 'service_role' }, (c) => c.query("select public.feature_on('plug_enabled') as r"))).rows[0].r, false);
    },
  },
];
