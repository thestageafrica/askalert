/** Scenario 640: the Audit log page reads the log a page at a time: staff rows by default, one line an hour for repeated checks, filters on the server (migration 554). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Audit log page: only people by default, system checks folded by the hour, filters, search, pages, roles; it changes no row';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000554_audit_log_page${end}`, import.meta.url), 'utf8');
const DAY = '2026-06-10';
const at = (time) => `${DAY}T${time}+01:00`;
const WINDOW = { from: at('00:00:00'), to: '2026-06-11T00:00:00+01:00' };
const page = (ctx, who, p = {}) => rpc(ctx, who, 'select public.admin_audit_page($1::jsonb) as r', [JSON.stringify({ ...WINDOW, ...p })]);

export const setup = async (ctx) => {
  const { admin, as } = ctx;
  const boss = await createAdmin(admin, 'admin_super');
  const ops = await createAdmin(admin, 'admin_operations');
  const vendor = await createVendor(admin, as, { status: 'approved' });
  const buyer = await newBuyer(admin);
  const email = (await row(ctx, 'select email from auth.users where id = $1', [boss.userId])).email;
  await admin.query("update public.vendor_profiles set business_name = 'Iconberg Enterprises' where id = $1", [vendor.profileId]);
  const add = (actor, action, table, time, payload = {}, record = null) => admin.query('insert into public.audit_log (actor, action, table_name, record_id, payload, created_at) values ($1, $2, $3, $4, $5, $6)', [actor, action, table, record, payload, at(time)]);
  const payment = randomUUID();
  await add(boss.userId, 'feature_switch_changed', 'feature_switches', '09:00:00', { key: 'club_payments', enabled: true });
  await add(email, 'admin.grant_plan', 'subscriptions', '09:10:00', { reason: 'Thank you 100%' }, buyer);
  await add(ops.userId, 'staff_read', 'payment_record', '09:20:00', {}, payment);
  await add(vendor.userId, 'vendor_document_uploaded', 'vendor_documents', '09:30:00', { kind: 'id' });
  await add(buyer, 'account_deletion_requested', 'profiles', '09:40:00', {}, buyer);
  await add('someone@buyers.test', 'vendor_whatsapp_start_link', 'vendor_whatsapp_link_codes', '09:45:00');
  for (const actor of ['system', 'service', 'scheduled run', 'cancel_link', 'admin']) await add(actor, 'media_retention_delete', 'message_media', '09:50:00');
  // Two hours of checks: the same numbers, except one change at 10:30 and back to zero at 11:15.
  await admin.query(`insert into public.audit_log (actor, action, table_name, record_id, payload, created_at)
    select 'system', 'watchdog_run', 'watchdog_runs', gen_random_uuid(), jsonb_build_object('lifecycle_stuck', case when g < 30 then 2 when g < 75 then 3 else 0 end, 'unpaid_bookings', 0, 'source', 'watchdog', 'record_ref', g::text), $1::timestamptz + make_interval(mins => g) from generate_series(0, 119) g`, [at('10:00:00')]);
  await admin.query(`insert into public.audit_log (actor, action, table_name, record_id, payload, created_at)
    select 'system', 'watchdog_second_wave', 'requests', case when g % 2 = 0 then $2::uuid else $3::uuid end, '{"source":"watchdog"}', $1::timestamptz + make_interval(secs => g) from generate_series(0, 99) g`, [at('12:00:00'), randomUUID(), randomUUID()]);
  return { boss, ops, vendor, buyer, email, payment };
};
const actions = (r) => r.rows.map((x) => x.action);

export const tests = [
  {
    name: 'by default only what people did, newest first, with who they are; the system is one number',
    async run(ctx) {
      const r = await page(ctx, ctx.ops);
      assert.deepEqual(actions(r), ['vendor_whatsapp_start_link', 'account_deletion_requested', 'vendor_document_uploaded', 'staff_read', 'admin.grant_plan', 'feature_switch_changed']);
      assert.deepEqual(r.rows.map((x) => x.by), ['person', 'person', 'vendor', 'staff', 'staff', 'staff']);
      assert.deepEqual([r.rows[0].actor, r.rows[0].who, r.rows[1].who], ['s***@buyers.test', null, null], 'a buyer is not named and their email is masked');
      assert.deepEqual([r.rows[2].who, r.rows[4].who, r.rows[5].who], ['Iconberg Enterprises', ctx.email, ctx.email]);
      assert.deepEqual([r.next, r.system], [null, 225]);
      assert.deepEqual(r.people.map((p) => p.id).sort(), [ctx.boss.userId, ctx.ops.userId].sort(), 'only staff are in the list of people');
      const today = await rpc(ctx, ctx.ops, 'select public.admin_audit_page() as r');
      assert.ok(today.rows.every((x) => x.by !== 'system' && Date.parse(x.at) > Date.now() - 86_400_000));
    },
  },
  {
    name: 'the system view folds each hour into one line, and a run with something new stands alone',
    async run(ctx) {
      const r = await page(ctx, ctx.boss, { view: 'system' });
      const lines = r.rows.map((x) => [x.action, x.n, x.payload.lifecycle_stuck ?? x.records]);
      assert.deepEqual(lines.slice(0, 5), [['watchdog_second_wave', 100, 2], ['watchdog_run', 60, 0], ['watchdog_run', 58, 3], ['watchdog_run', 1, 3], ['watchdog_run', 1, 2]]);
      assert.equal(lines.reduce((n, l) => n + l[1], 0), 225, 'every row is counted once');
      assert.equal(r.rows.filter((x) => x.action === 'media_retention_delete').length, 5);
      assert.ok(r.rows.every((x) => x.by === 'system'));
      const all = await page(ctx, ctx.boss, { view: 'all' });
      assert.equal(all.rows.length, r.rows.length + 6);
    },
  },
  {
    name: 'kinds, people, search and the old exact fields narrow it on the server',
    async run(ctx) {
      const find = async (p) => actions(await page(ctx, ctx.ops, p));
      assert.deepEqual(await find({ actions: ['staff_read', 'x'] }), ['staff_read']);
      assert.equal((await find({ not_actions: ['staff_read'] })).length, 5);
      assert.deepEqual(await find({ person: ctx.boss.userId }), ['admin.grant_plan', 'feature_switch_changed'], 'by number and by email');
      assert.deepEqual(await find({ action: 'DOCUMENT' }), ['vendor_document_uploaded']);
      assert.deepEqual(await find({ table: 'subscriptions' }), ['admin.grant_plan']);
      assert.deepEqual(await find({ q: 'iconberg' }), ['vendor_document_uploaded']);
      assert.deepEqual(await find({ q: ctx.payment.slice(0, 13) }), ['staff_read']);
      assert.deepEqual(await find({ q: '100%' }), ['admin.grant_plan']);
      assert.deepEqual(await find({ q: '%%' }), [], 'a percent sign is only a percent sign');
      assert.deepEqual(await find({ q: 'turned on', said: ['feature_switch_changed'] }), ['feature_switch_changed']);
      assert.deepEqual(await find({ q: 'payment record', said_opened: ['payment_record'] }), ['staff_read']);
      const one = await page(ctx, ctx.ops, { view: 'all', from: '2020-01-01', to: undefined, record: ctx.payment });
      assert.deepEqual(actions(one), ['staff_read']);
      await ctx.admin.query("insert into public.audit_log (actor, action, table_name, payload, created_at) values ($1, 'price_changed', 'price_settings', '{\"key\":\"extra_chat_message\",\"old\":5,\"new\":200}', $2)", [ctx.boss.userId, at('08:00:00')]);
      const price = (await page(ctx, ctx.ops, { actions: ['price_changed'] })).rows[0];
      assert.equal(price.unit, 'naira');
      assert.ok(price.label);
      await ctx.admin.query("delete from public.audit_log where action = 'price_changed' and created_at = $1", [at('08:00:00')]);
    },
  },
  {
    name: '50 at a time, and the older pages neither repeat nor miss an entry, also when many have the same time',
    async run(ctx) {
      await ctx.admin.query("insert into public.audit_log (actor, action, table_name, payload, created_at) select $1, 'notification_read', 'admin_notifications', '{}', $2::timestamptz + make_interval(secs => g / 40) from generate_series(1, 120) g", [ctx.ops.userId, at('13:00:00')]);
      const seen = [];
      let before = {};
      for (let i = 0; i < 9; i += 1) {
        const r = await page(ctx, ctx.ops, { view: 'all', ...before });
        seen.push(...r.rows.map((x) => x.id));
        assert.ok(r.rows.length <= 50);
        if (!r.next) break;
        before = { before_at: r.next.at, before_id: r.next.id };
      }
      const whole = 120 + 6 + 5 + 5;
      assert.deepEqual([seen.length, new Set(seen).size], [whole, whole]);
      await ctx.admin.query("delete from public.audit_log where action = 'notification_read' and created_at > $1 and created_at < $2", [at('12:59:00'), at('13:10:00')]);
    },
  },
  {
    name: 'a long stretch of checks is read in parts: each row is counted once and the hours stay whole',
    async run(ctx) {
      await ctx.admin.query(`insert into public.audit_log (actor, action, table_name, payload, created_at)
        select 'system', case when g % 2 = 0 then 'watchdog_run' else 'watchdog_second_wave' end, 'x', case when g % 2 = 0 then '{"lifecycle_stuck":0}'::jsonb else '{}'::jsonb end, '2026-03-01T00:00:10Z'::timestamptz + make_interval(secs => g * 30) from generate_series(0, 9999) g`);
      const range = { view: 'system', from: '2026-03-01T00:00:00Z', to: '2026-03-10T00:00:00Z' };
      const lines = [];
      let before = {};
      let pages = 0;
      for (; pages < 20; pages += 1) {
        const r = await page(ctx, ctx.ops, { ...range, ...before });
        lines.push(...r.rows);
        if (!r.next) break;
        before = { before_at: r.next.at, before_id: r.next.id };
      }
      assert.ok(pages >= 3 && pages < 10, String(pages));
      assert.equal(lines.reduce((n, x) => n + x.n, 0), 10_000);
      assert.equal(lines.length, 2 * Math.ceil(10_000 / 120), 'one line an hour for each of the two');
      assert.deepEqual(lines.map((x) => Date.parse(x.at)), lines.map((x) => Date.parse(x.at)).sort((x, y) => y - x));
      await ctx.admin.query("delete from public.audit_log where created_at < '2026-03-10'");
    },
  },
  {
    name: 'the same four roles as before, and reading writes nothing',
    async run(ctx) {
      const rows = async () => (await row(ctx, "select md5(string_agg(l::text, '' order by id)) h from public.audit_log l")).h;
      const before = await rows();
      for (const role of ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) assert.ok((await page(ctx, await createAdmin(ctx.admin, role))).rows.length, role);
      for (const role of ['admin_finance', 'admin_content_writer']) await assert.rejects(page(ctx, await createAdmin(ctx.admin, role)), /permission_denied/, role);
      await assert.rejects(page(ctx, ctx.vendor), /permission_denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_audit_page()')), /permission denied/);
      assert.equal(await rows(), before);
    },
  },
  {
    name: 'the staff view uses its own small index, and the rollback and the migration both run again',
    async run(ctx) {
      await ctx.admin.query('analyze public.audit_log');
      await ctx.admin.query('set enable_seqscan = off');
      const plan = (await ctx.admin.query("explain select id from public.audit_log where (actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or actor like '%@%') and created_at >= '2026-06-10' order by created_at desc, id desc limit 51")).rows.map((r) => r['QUERY PLAN']).join('\n');
      await ctx.admin.query('reset enable_seqscan');
      assert.match(plan, /audit_log_people_idx/);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select to_regclass('public.audit_log_people_idx') i")).i, null);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok((await page(ctx, ctx.ops)).rows.length);
    },
  },
];
