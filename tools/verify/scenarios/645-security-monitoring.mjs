/** Scenario 645: the security log, detectors, blocks, the staff list and the emergency button (migration 560). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, service, verify } from '../p45-fixtures.mjs';

export const title = 'Security: nothing while off, detectors that only alert, blocks that grow and end, staff never locked out, the emergency button, roles and the audit log';
export const ownDatabase = true;

const WHY = 'Checked by hand';
const turn = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
const note = (ctx, kind, ip = '', device = '', key = '', user = null, details = {}) => service(ctx, 'select public.security_note($1, $2, $3, $4, $5, $6) as r', [kind, ip, device, key, user, JSON.stringify(details)]);
const blocked = (ctx, ip, device = null, user = null, phone = null) => service(ctx, 'select public.security_blocked($1, $2, $3, $4) as r', [ip, device, user, phone]);
const call = (ctx, who, fn, ...args) => rpc(ctx, who, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args);
const events = async (ctx, kind) => (await ctx.admin.query('select * from public.security_events where kind = $1 order by id', [kind])).rows;
const fromIp = (ctx, who, ip, sql, args = []) => ctx.as({ role: 'authenticated', sub: who.userId, aal: 'aal2' }, async (c) => {
  await c.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'cf-connecting-ip': ip, 'x-forwarded-for': '9.9.9.9' })]);
  return (await c.query(sql, args)).rows[0]?.r;
});

export async function setup(ctx) {
  return { boss: await createAdmin(ctx.admin, 'admin_super'), support: await createAdmin(ctx.admin, 'admin_support'), money: await createAdmin(ctx.admin, 'admin_finance') };
}

export const tests = [
  {
    name: 'off: nothing is written, nobody is blocked, and a sign-up goes through',
    async run(ctx) {
      for (let i = 0; i < 12; i += 1) await note(ctx, 'failed_sign_in', '41.58.1.1', 'dev', 'k');
      assert.deepEqual(await row(ctx, 'select (select count(*) from public.security_marks)::int as m, (select count(*) from public.security_events)::int as e'), { m: 0, e: 0 });
      assert.equal(await blocked(ctx, '41.58.1.1'), false);
      assert.deepEqual(await service(ctx, 'select public.hook_before_user_created($1) as r', [JSON.stringify({ metadata: { ip_address: '41.58.1.1' }, user: {} })]), {});
    },
  },
  {
    name: 'who may look: a super admin, and staff who were given it; the bell only says no to the others',
    async run(ctx) {
      await turn(ctx, 'security_monitor_enabled', true);
      assert.deepEqual(await call(ctx, ctx.support, 'admin_security_bell'), { allowed: false });
      await assert.rejects(call(ctx, ctx.support, 'admin_security_events'), /permission_denied/);
      await assert.rejects(call(ctx, ctx.support, 'admin_set_security_access', ctx.support.userId, true, WHY), /permission_denied/);
      await call(ctx, ctx.boss, 'admin_set_security_access', ctx.support.userId, true, WHY);
      const bell = await call(ctx, ctx.support, 'admin_security_bell');
      assert.deepEqual([bell.allowed, bell.unread, bell.items[0].kind, bell.items[0].staff], [true, 1, 'staff_change', true], 'the permission itself is an event');
      await call(ctx, ctx.support, 'admin_security_seen');
      assert.equal((await call(ctx, ctx.support, 'admin_security_bell')).unread, 0);
      assert.equal((await call(ctx, ctx.boss, 'admin_security_bell')).unread, 1, 'each person has their own number');
      await assert.rejects(ctx.as({ role: 'authenticated', sub: ctx.boss.userId, aal: 'aal2' }, (c) => c.query('select 1 from public.security_events')), /permission denied/, 'nobody reads the table directly');
      await assert.rejects(call(ctx, ctx.support, 'security_note', 'reset'), /denied/);
    },
  },
  {
    name: 'detectors: enough tries make one event that counts up, and alert only blocks nobody',
    async run(ctx) {
      for (let i = 0; i < 10; i += 1) await note(ctx, 'failed_sign_in', '41.58.1.2', 'dev-a', 'account-a');
      const [one, ...more] = await events(ctx, 'sign_in_account');
      assert.deepEqual([more.length, one.times, one.severity, one.details.count, one.ip], [0, 3, 'medium', 10, '41.58.1.2']);
      assert.equal(await blocked(ctx, '41.58.1.2', 'dev-a'), false);
      for (let i = 0; i < 5; i += 1) await note(ctx, 'bad_webhook', '5.5.5.5', '', '', null, { from: 'flutterwave', body: 'secret' });
      assert.deepEqual((await events(ctx, 'bad_webhook'))[0].details, { from: 'flutterwave', count: 5, minutes: 10 }, 'only the provider is kept');
      for (let i = 0; i < 20; i += 1) await note(ctx, 'error', '', '', 'auth-sign-in');
      assert.equal((await events(ctx, 'error_spike'))[0].details.where, 'auth-sign-in');
      const join = (ip) => service(ctx, 'select public.hook_before_user_created($1) as r', [JSON.stringify({ metadata: { ip_address: ip }, user: {} })]);
      for (let i = 0; i < 10; i += 1) assert.deepEqual(await join('2a02:1:2:3::' + i), {});
      assert.equal((await events(ctx, 'sign_up_ip'))[0].group_key, '2a02:1:2:3::/64', 'one home is one address');
    },
  },
  {
    name: 'what the database sees: a new staff role, a download, a switch, a refused admin sign-in and a fast buyer',
    async run(ctx) {
      const late = await createAdmin(ctx.admin, 'admin_super');
      assert.equal((await events(ctx, 'staff_change')).at(-1).severity, 'critical');
      await ctx.admin.query("update public.user_roles set status = 'suspended' where user_id = $1 and role = 'admin_super'", [late.userId]);
      await call(ctx, ctx.boss, 'admin_set_feature_switch', 'window_prompt_enabled', true, WHY);
      const [change] = await events(ctx, 'key_setting');
      assert.deepEqual([change.user_id, change.staff, change.details.key, change.details.enabled], [ctx.boss.userId, true, 'window_prompt_enabled', true]);
      await ctx.admin.query("insert into public.audit_log (actor, action, table_name) values ($1, 'club_exported', 'club_members')", [ctx.boss.userId]);
      assert.equal((await events(ctx, 'bulk_export')).length, 1);
      const buyer = await person(ctx);
      await fromIp(ctx, buyer, '6.6.6.6', 'select public.security_admin_refused() as r');
      await fromIp(ctx, ctx.boss, '6.6.6.7', 'select public.security_admin_refused() as r');
      const tries = await events(ctx, 'admin_attempt');
      assert.deepEqual([tries.length, tries[0].ip], [1, '6.6.6.6'], 'the address Cloudflare gives, not one the caller wrote');
    },
  },
  {
    name: 'auto-block: only with both the rule and the switch; 15 minutes, then an hour; never staff or a listed address',
    async run(ctx) {
      await assert.rejects(call(ctx, ctx.support, 'admin_security_rule', 'reset_flood', 3, 60, 'block', WHY), /permission_denied/);
      await assert.rejects(call(ctx, ctx.boss, 'admin_security_rule', 'staff_change', 1, 1, 'block', WHY), /alert_only/);
      await call(ctx, ctx.boss, 'admin_security_rule', 'reset_flood', 3, 60, 'block', WHY);
      const flood = async (ip) => { for (let i = 0; i < 3; i += 1) await note(ctx, 'reset', ip); };
      await flood('7.7.7.1');
      assert.equal(await blocked(ctx, '7.7.7.1'), false, 'the switch is off');
      await turn(ctx, 'security_auto_block_enabled', true);
      await flood('7.7.7.1');
      assert.equal(await blocked(ctx, '7.7.7.1'), true);
      assert.match((await service(ctx, 'select public.hook_before_user_created($1) as r', [JSON.stringify({ metadata: { ip_address: '7.7.7.1' }, user: {} })])).error.message, /contact/);
      const mins = async () => (await row(ctx, "select round(extract(epoch from expires_at - created_at) / 60)::int as m from public.security_blocklist where value = '7.7.7.1' order by created_at desc limit 1")).m;
      assert.equal(await mins(), 15);
      assert.equal(await blocked(ctx, '7.7.7.1', null, ctx.support.userId), false, 'staff are not stopped by a detector');
      await ctx.admin.query("update public.security_blocklist set created_at = created_at - interval '20 minutes', expires_at = expires_at - interval '20 minutes'");
      assert.equal(await blocked(ctx, '7.7.7.1'), false, 'it ends by itself');
      await flood('7.7.7.1');
      assert.equal(await mins(), 60);
      await call(ctx, ctx.boss, 'admin_security_allow', 'ip', '7.7.7.2', 'Office');
      await flood('7.7.7.2');
      assert.equal(await blocked(ctx, '7.7.7.2'), false);
      assert.equal(await call(ctx, ctx.support, 'admin_security_stop_auto', WHY), 1, 'the emergency button opens all of them');
      assert.equal(await blocked(ctx, '7.7.7.1'), false);
      assert.equal((await row(ctx, "select enabled from public.feature_switches where key = 'security_auto_block_enabled'")).enabled, false);
    },
  },
  {
    name: 'blocks by staff: limits on who and how long, a request and a WhatsApp message stop, and the last super admin never is',
    async run(ctx) {
      const buyer = await person(ctx, { verified: true });
      await assert.rejects(call(ctx, ctx.support, 'admin_security_block', 'user', buyer.userId, null, WHY), /permission_denied/, 'for good is for a super admin');
      await assert.rejects(call(ctx, ctx.support, 'admin_security_block', 'user', ctx.money.userId, 60, WHY), /staff_protected/);
      await assert.rejects(call(ctx, ctx.boss, 'admin_security_block', 'user', ctx.boss.userId, 60, WHY), /not_yourself/);
      await assert.rejects(call(ctx, ctx.boss, 'admin_security_block', 'ip', 'not-an-ip', 60, WHY), /value_invalid/);
      await assert.rejects(call(ctx, ctx.boss, 'admin_security_block', 'ip', '7.7.7.2', 60, WHY), /on_allowlist/);
      await assert.rejects(call(ctx, ctx.boss, 'admin_security_block', 'user', buyer.userId, 60, 'no'), /reason_required/);
      const id = await call(ctx, ctx.support, 'admin_security_block', 'user', buyer.userId, 60, WHY);
      const ask = () => call(ctx, buyer, 'buyer_create_request', 'x', 'y');
      await assert.rejects(ask(), /blocked_for_now/);
      const { rows: [w] } = await ctx.admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash, user_id) values ($1, $2, $3) on conflict do nothing returning id', ['+2349000000777', 'h777', buyer.userId]);
      const first = await service(ctx, 'select public.account_whatsapp_check($1) as r', [w.id]);
      assert.deepEqual([first.state, /contact/.test(first.notice)], ['suspended', true]);
      assert.equal((await service(ctx, 'select public.account_whatsapp_check($1) as r', [w.id])).notice, undefined, 'said once');
      await call(ctx, ctx.support, 'admin_security_unblock', id, WHY);
      await assert.rejects(ask(), (e) => !/blocked_for_now/.test(e.message));
      await call(ctx, ctx.support, 'admin_security_block', 'phone', '0900 000 0777', 60, WHY);
      assert.equal(await blocked(ctx, '', null, null, '+2349000000777'), true);
      const setup = await call(ctx, ctx.support, 'admin_security_setup');
      assert.deepEqual([setup.blocks.find((b) => b.type === 'phone' && b.live).value, setup.people], ['•••• 0777', []]);
      // Another super admin may be blocked while one stays; the last one never.
      const other = await createAdmin(ctx.admin, 'admin_super');
      await call(ctx, ctx.boss, 'admin_security_block', 'user', other.userId, 60, WHY);
      assert.equal(await blocked(ctx, '', null, other.userId), true);
      await assert.rejects(call(ctx, other, 'request_second_step'), /account_blocked/);
      await assert.rejects(call(ctx, other, 'admin_security_block', 'user', ctx.boss.userId, 60, WHY), /staff_protected/);
      await call(ctx, ctx.boss, 'admin_security_block', 'ip', '8.8.4.4', 60, WHY);
      await fromIp(ctx, ctx.boss, '8.8.4.4', 'select public.request_second_step() as r');
      await assert.rejects(fromIp(ctx, ctx.money, '8.8.4.4', 'select public.request_second_step() as r'), /account_blocked/);
    },
  },
  {
    name: 'acknowledge and resolve, all of it in the audit log, and 90 days later it is gone',
    async run(ctx) {
      const list = await call(ctx, ctx.support, 'admin_security_events', 'open', null, null, 1);
      assert.ok(list.rows.length > 3 && list.total >= list.rows.length);
      const ids = list.rows.slice(0, 2).map((e) => e.id);
      assert.equal(await call(ctx, ctx.support, 'admin_security_decide', ids, 'acknowledged', ''), 2);
      assert.equal(await call(ctx, ctx.support, 'admin_security_decide', ids, 'resolved', 'It was us'), 2);
      await assert.rejects(call(ctx, ctx.support, 'admin_security_decide', ids, 'open', ''), /decision_invalid/);
      const { rows } = await ctx.admin.query("select distinct action from public.audit_log where action like 'security%' order by 1");
      assert.deepEqual(rows.map((r) => r.action), ['security_allow_added', 'security_auto_stopped', 'security_block_added', 'security_block_removed', 'security_event_acknowledged', 'security_event_resolved', 'security_rule_changed']);
      await ctx.admin.query("update public.security_events set last_at = now() - interval '91 days'");
      await ctx.admin.query("update public.security_marks set at = now() - interval '3 days'");
      await service(ctx, 'select public.security_cleanup() as r');
      assert.deepEqual(await row(ctx, 'select (select count(*) from public.security_marks)::int as m, (select count(*) from public.security_events)::int as e'), { m: 0, e: 0 });
    },
  },
  {
    name: 'the rollback works with blocks in place, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000560_security_monitoring${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await verify(ctx, await person(ctx));
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal(await blocked(ctx, '1.1.1.1'), false);
    },
  },
];
