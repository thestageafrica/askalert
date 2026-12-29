/** Scenario 579: the staff side of Plug Track. Who may do what, the budget warning, the code lookup and the export. */
import assert from 'node:assert/strict';
import { rpc, row, staff as createAdmin, withSetting } from '../p44-fixtures.mjs';
import { activeFriend, brief, clearedFriend, person, placed, plugOn, referralOf, referrer, refresh } from '../p45-fixtures.mjs';

export const title = 'Plug Track: admin console';
const ROLES = ['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly'];
export const setup = async (ctx) => {
  await plugOn(ctx);
  const staff = {};
  for (const role of ROLES) staff[role] = await createAdmin(ctx, role);
  return { staff };
};
const list = (ctx, who, args = '') => rpc(ctx, who, `select public.admin_plug_referrals(${args}) as r`);
const audit = async (ctx, action, id) => (await ctx.admin.query('select payload from public.audit_log where action = $1 and ($2::text is null or record_id::text = $2) order by created_at', [action, id])).rows.map((r) => r.payload);
/** Every key and value in what came back, flat. */
const flat = (value, key = '') => value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => flat(v, Array.isArray(value) ? key : k)) : [[key, value]];

export const tests = [
  {
    name: 'each role gets what it needs and no more',
    async run(ctx) {
      const { staff } = ctx;
      const none = '00000000-0000-4000-8000-000000000000';
      const may = {
        'admin_plug_referrals()': ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'],
        'admin_plug_reviews()': ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'],
        'admin_plug_rewards()': ROLES,
        'admin_plug_report()': ROLES,
        "admin_plug_export('rewards')": ROLES,
        "admin_plug_export('referrals')": ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'],
        "admin_plug_find_code('ABCDEFGH')": ['admin_super', 'admin_operations', 'admin_support'],
        [`admin_plug_revoke_code('${none}', 'a reason')`]: ['admin_super', 'admin_operations', 'admin_support'],
        [`admin_plug_review('${none}', true, 'a reason')`]: ['admin_super', 'admin_operations', 'admin_support'],
        [`admin_plug_end_referral('${none}', 'a reason')`]: ['admin_super', 'admin_operations'],
        "admin_save_usage_setting('plug_budget', 5, 'a reason that is long')": ['admin_super'],
        "admin_set_feature_switch('plug_enabled', true, 'a reason')": ['admin_super'],
      };
      const refused = async (who, call) => {
        try { await rpc(ctx, who, `select public.${call} as r`); return false; } catch (e) { return /permission_denied|super_admin_required/.test(e.message); }
      };
      const before = (await row(ctx, "select value_minor as v from public.price_settings where key = 'plug_budget'")).v;
      for (const [call, roles] of Object.entries(may)) {
        for (const role of ROLES) assert.equal(await refused(staff[role], call), !roles.includes(role), `${role} ${call}`);
        assert.equal(await refused(await person(ctx), call), true, `a customer: ${call}`);
        await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query(`select public.${call}`)), /permission/);
      }
      await ctx.admin.query("update public.price_settings set value_minor = $1 where key = 'plug_budget'", [before]);
    },
  },
  {
    name: 'a budget change needs a reason, stays inside its limits and writes who, what and why',
    async run(ctx) {
      const { staff } = ctx;
      const save = (value, why) => rpc(ctx, staff.admin_super, "select public.admin_save_usage_setting('plug_budget', $1, $2) as r", [value, why]);
      const old = (await row(ctx, "select value_minor as v from public.price_settings where key = 'plug_budget'")).v;
      await assert.rejects(save(old + 100, 'short'), /reason_required/);
      await assert.rejects(save(-1, 'A long enough reason'), /out_of_bounds/);
      await save(old + 100, 'More people are joining');
      assert.deepEqual((await audit(ctx, 'price_changed', null)).filter((p) => p.key === 'plug_budget').at(-1), { key: 'plug_budget', old: String(old), new: String(old + 100), reason: 'More people are joining' });
      await rpc(ctx, staff.admin_super, "select public.admin_undo_usage_setting('plug_budget', 'Back to what it was') as r");
    },
  },
  {
    name: 'the budget warns at 80 percent, once, and says stopped when it is used up',
    async run(ctx) {
      const { staff } = ctx;
      const state = async () => (await rpc(ctx, staff.admin_finance, 'select public.admin_plug_rewards() as r')).budget;
      const told = async () => (await row(ctx, "select count(*)::int as n from public.admin_notifications where entity_id = 'plug_budget_80'")).n;
      const spent = Number((await row(ctx, 'select spent_minor as n from public.plug_budget')).n);
      const before = await told();
      // The next reward is worth 200 naira.
      const budget = Math.ceil(((spent + 20000) * 100) / 85);
      await withSetting(ctx, 'plug_budget', budget, async () => {
        await refresh(ctx, await referrer(ctx));
        assert.deepEqual(await state(), { budget_minor: budget, spent_minor: spent + 20000, level: 'warning' });
        assert.equal(await told(), before + 1);
        await ctx.admin.query('update public.plug_budget set spent_minor = spent_minor + 1');
        assert.equal(await told(), before + 1, 'not a second time');
        await ctx.admin.query('update public.plug_budget set spent_minor = $1', [budget]);
        assert.equal((await state()).level, 'stopped');
        const late = await referrer(ctx);
        await refresh(ctx, late);
        assert.deepEqual(await brief(ctx, late), [], 'nothing more is given');
        await ctx.admin.query('update public.plug_budget set spent_minor = $1, short_since = null', [spent + 20000]);
      });
      assert.equal((await state()).level, 'ok');
    },
  },
  {
    name: 'the code lookup gives status and counts, never who it belongs to; a revoked code stops working',
    async run(ctx) {
      const { staff } = ctx;
      const find = (code, who = staff.admin_support) => rpc(ctx, who, 'select public.admin_plug_find_code($1) as r', [code]);
      const a = await referrer(ctx);
      await placed(ctx, a, 'JOINED');
      await placed(ctx, a, 'CLEARED');
      const out = await find(` ${a.code.slice(0, 4).toLowerCase()}-${a.code.slice(4)}`);
      assert.deepEqual(Object.keys(out).sort(), ['cleared', 'code_id', 'created_at', 'ended', 'flagged', 'found', 'joined', 'mode', 'revoked_at', 'status']);
      assert.deepEqual([out.found, out.status, out.joined, out.cleared], [true, 'ACTIVE', 2, 1]);
      const text = JSON.stringify(out);
      for (const secret of [a.userId, a.phone, a.code, 'Plug Person', '@']) assert.ok(!text.includes(secret));
      assert.deepEqual(await find('ZZZZ2222'), { found: false });
      assert.deepEqual(await find("'; drop table x"), { found: false });
      await rpc(ctx, staff.admin_support, 'select public.admin_plug_revoke_code($1, $2) as r', [out.code_id, 'Shared on a public page']);
      assert.equal((await find(a.code)).status, 'REVOKED');
      assert.equal((await row(ctx, 'select (public.plug_code_find($1)).id as id', [a.code])).id, null);
      assert.deepEqual(await audit(ctx, 'plug_code_revoked', out.code_id), [{ reason: 'Shared on a public page' }]);
      await assert.rejects(rpc(ctx, staff.admin_support, 'select public.admin_plug_revoke_code($1, $2) as r', [out.code_id, 'Again please']), /already_ended/);
    },
  },
  {
    name: 'the list filters by status, flag, side and Lagos day, with ids only',
    async run(ctx) {
      const { staff } = ctx;
      const a = await referrer(ctx);
      const f = await placed(ctx, a, 'VERIFIED');
      // Half past midnight in Lagos on 2 March is still 1 March in UTC.
      await ctx.admin.query("update public.plug_referrals set created_at = '2026-03-01 23:30+00', review_flag = true, review_reason_code = 'burst' where invitee_user_id = $1", [f.userId]);
      const ids = async (args) => (await list(ctx, staff.admin_readonly, args)).rows.map((r) => r.invitee_id);
      assert.deepEqual(await ids("p_from => '2026-03-02', p_to => '2026-03-02'"), [f.userId]);
      assert.deepEqual(await ids("p_from => '2026-03-01', p_to => '2026-03-01'"), []);
      assert.deepEqual(await ids("'VERIFIED', 'burst', 'buyer', '2026-03-01', '2026-03-03'"), [f.userId]);
      for (const other of ["'JOINED', null, null", "null, 'ring', null", "null, null, 'vendor'"]) assert.deepEqual(await ids(`${other}, '2026-03-01', '2026-03-03'`), []);
      const text = JSON.stringify(await list(ctx, staff.admin_readonly));
      for (const secret of [f.phone, a.phone, a.code, 'Plug Person', '@plug.test'].filter(Boolean)) assert.ok(!text.includes(secret));
    },
  },
  {
    name: 'staff can end an invite with a reason; its rewards go back and the audit row has ids and values only',
    async run(ctx) {
      const { staff } = ctx;
      const a = await referrer(ctx);
      const f = await activeFriend(ctx, a.code);
      const r = await referralOf(ctx, f);
      assert.ok((await brief(ctx, a)).includes('2 CREDIT VESTED'));
      const end = (why) => rpc(ctx, staff.admin_operations, 'select public.admin_plug_end_referral($1, $2) as r', [r.id, why]);
      await assert.rejects(end('no'), /reason_required/);
      assert.equal((await end('Both accounts are one person')).status, 'REJECTED');
      assert.ok((await brief(ctx, a)).includes('2 CREDIT CLAWED_BACK'));
      assert.deepEqual(await audit(ctx, 'plug_referral_ended', r.id), [{ from: 'ACTIVE', to: 'REJECTED', reason: 'Both accounts are one person' }]);
      await assert.rejects(end('Both accounts are one person'), /already_ended/);
    },
  },
  {
    name: 'the reports count each stage, set cost against commission, and say where sign-ups came from',
    async run(ctx) {
      const { staff } = ctx;
      const report = () => rpc(ctx, staff.admin_finance, "select public.admin_plug_report((now() at time zone 'Africa/Lagos')::date - 1, null) as r");
      const one = await report();
      const a = await referrer(ctx);
      const f = await clearedFriend(ctx, a.code);
      const two = await report();
      assert.deepEqual(two.funnel.map((n, i) => n - one.funnel[i]), [1, 1, 1, 1, 1, 1]);
      assert.deepEqual([...two.funnel].sort((x, y) => y - x), two.funnel, 'no stage is larger than the one before it');
      const paid = (await row(ctx, 'select sum(commission_minor)::int as n from public.payments where booking_id = $1', [f.x.bookingId])).n;
      assert.ok(paid > 0);
      assert.equal(two.cleared_commission_minor - one.cleared_commission_minor, paid);
      const given = (await row(ctx, "select sum(value_minor)::int as n from public.plug_rewards where user_id = any ($1) and status in ('VESTED', 'USED')", [[a.userId, f.userId]])).n;
      assert.equal(two.reward_cost_minor - one.reward_cost_minor, given);
      assert.equal(two.sources.TYPED - one.sources.TYPED, 1);
      assert.ok(two.sign_ups > one.sign_ups);
      assert.ok(two.flagged <= two.joined);
    },
  },
  {
    name: 'the export has no account id, name, number or email, and is written down',
    async run(ctx) {
      const { staff } = ctx;
      const people = new Set((await ctx.admin.query('select referrer_user_id::text as id from public.plug_referrals union select invitee_user_id::text from public.plug_referrals')).rows.map((r) => r.id).filter(Boolean));
      const allowed = {
        referrals: ['cleared_at', 'created_at', 'end_reason', 'flag', 'id', 'joined_at', 'mode', 'source', 'status'],
        rewards: ['at', 'event', 'id', 'kind', 'mode', 'reward_id', 'step', 'value_minor'],
      };
      for (const [kind, keys] of Object.entries(allowed)) {
        const out = await rpc(ctx, staff.admin_super, 'select public.admin_plug_export($1) as r', [kind]);
        assert.ok(out.length > 0);
        for (const r of out) assert.deepEqual(Object.keys(r).sort(), keys);
        for (const [, v] of flat(out)) {
          assert.ok(!people.has(v), 'no account id');
          // A whole number, because three digits of it can also turn up inside a random row id.
          assert.ok(!/@|\+234|(?<!\d)234\d{10}(?!\d)/.test(String(v)), 'no email or phone number');
        }
        assert.deepEqual((await audit(ctx, 'plug_exported', null)).filter((p) => p.kind === kind).at(-1), { kind, rows: out.length });
      }
    },
  },
];
