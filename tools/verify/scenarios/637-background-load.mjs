/** Scenario 637: one audit row for each second group, the clean-up of repeated system rows, and the settings under Background jobs and load (migration 553). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Background load: one audit row for each second group, only repeated system rows can be removed, settings and their way back, rollback';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000553_background_load${end}`, import.meta.url), 'utf8');
const save = (ctx, who, key, value) => rpc(ctx, who, "select public.admin_save_usage_setting($1, $2, 'A long enough reason') as r", [key, value]);
const value = async (ctx, key) => (await row(ctx, 'select value_minor v from public.price_settings where key = $1', [key])).v;

/** A request that waits, with one vendor asked and `seconds` more in the second group. */
async function stuck(ctx, seconds) {
  const { admin, as } = ctx;
  const slug = `w637-${randomUUID().slice(0, 6)}`;
  const ops = await createAdmin(admin, 'admin_operations');
  const doc = { category_slug: slug, category_name: slug, type_label: 'Type', status: 'live', types: [{ slug: 't1', name: 'One' }], services: [{ slug: 's1', name: 'One', type_slugs: ['t1'] }] };
  await as(signedIn(ops.userId), (c) => c.query('select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc)]));
  await as(signedIn(ops.userId), (c) => c.query("select public.admin_catalog_publish('w637')"));
  for (let i = 0; i < 1 + seconds; i += 1) {
    const v = await createVendor(admin, as, { status: 'approved' });
    await admin.query("update public.vendor_profiles set category_slugs = array[$1]::text[], area_slugs = array['lekki']::text[] where id = $2", [slug, v.profileId]);
  }
  const buyer = await newBuyer(admin);
  const payload = { categorySlug: slug, locationSlug: 'lagos:lekki', typeSlug: 't1', items: [{ serviceSlug: 's1', quantity: 1 }], involvement: 'relay', startDate: '2030-01-10', summary: 'Fix a leak in Lekki Phase 1' };
  const id = (await as({ role: 'service_role' }, (c) => c.query("select public.request_create('app', $1, null, null, $2::jsonb, null) r", [buyer, JSON.stringify(payload)]))).rows[0].r.request_id;
  await admin.query('set session_replication_role = replica');
  await admin.query("update public.requests set updated_at = now() - interval '9 days' where id = $1", [id]);
  await admin.query('set session_replication_role = origin');
  return id;
}
const old = (ctx, id) => ctx.admin.query("set session_replication_role = replica; update public.requests set updated_at = now() - interval '9 days' where id = '" + id + "'; update public.watchdog_waves set tried_at = now() - interval '2 hours'; set session_replication_role = origin");
/** What the watchdog did to the request, its vendors and the people it told. */
const outcome = async (ctx, id) => row(ctx, `select (select lifecycle::text from public.requests where id = $1) life,
  (select string_agg(wave || status, ',' order by wave, status) from public.request_matches where request_id = $1) matches,
  (select count(*)::int from public.vendor_leads where request_id = $1) leads,
  (select count(*)::int from public.admin_notifications where entity_id = $1::text) told`, [id]);
const noted = async (ctx, id) => (await ctx.admin.query("select payload from public.audit_log where action = 'watchdog_second_wave' and record_id = $1 order by created_at", [id])).rows.map((r) => r.payload);

export const setup = async (ctx) => {
  await ctx.admin.query("insert into public.app_settings (key, value) values ('requests.leads_live', '{\"enabled\":true}') on conflict (key) do update set value = excluded.value");
  await ctx.admin.query("update public.price_settings set value_minor = 2 where key = 'outreach_wave_2'");
  await ctx.admin.query("update public.price_settings set value_minor = 1 where key = 'outreach_wave_1'");
  await ctx.admin.query("update public.watchdog_settings set auto_remedies_enabled = true where id = 'default'");
  return {};
};

export const tests = [
  {
    name: 'the watchdog runs 5 times on a waiting request: the same outcome as before this migration, and one audit row',
    async run(ctx) {
      const five = async () => {
        const id = await stuck(ctx, 2);
        for (let i = 0; i < 5; i += 1) { await ctx.admin.query('select public.watchdog_run_detectors()'); await old(ctx, id); }
        return id;
      };
      const now = await five();
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      const before = await five();
      await ctx.admin.query(file('migrations', '.sql'));
      const a = await outcome(ctx, now);
      assert.deepEqual(a, await outcome(ctx, before));
      assert.match(a.matches, /2contacted,2contacted/);
      assert.equal((await noted(ctx, now)).length, 1);
    },
  },
  {
    name: 'a second group that goes out in five parts is one audit row with a count, where it was five rows',
    async run(ctx) {
      const again = async () => {
        const id = await stuck(ctx, 1);
        for (let i = 0; i < 5; i += 1) {
          await ctx.admin.query('select public.watchdog_run_detectors()');
          // The daily limit of a vendor can leave part of the group for a later hour: one more waits again.
          await ctx.admin.query("set session_replication_role = replica; delete from public.vendor_leads where request_id = '" + id + "'; update public.request_matches set status = 'selected' where wave = 2 and request_id = '" + id + "'; set session_replication_role = origin");
          await old(ctx, id);
        }
        return id;
      };
      const now = await noted(ctx, await again());
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      const before = await noted(ctx, await again());
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal(before.length, 5);
      assert.deepEqual([now.length, now[0].sends, now[0].reason, now[0].source], [1, 5, 'auto_remedy_lifecycle_sla', 'watchdog']);
      assert.ok(now[0].last_at && now[0].lifecycle);
    },
  },
  {
    name: 'only the repeated system rows go: the first of each request, every other action and every row of a person stay',
    async run(ctx) {
      const { admin } = ctx;
      const boss = await createAdmin(admin, 'admin_super');
      await admin.query("delete from public.audit_log where action in ('watchdog_second_wave', 'watchdog_run')");
      const add = (action, actor, source, days, n, record = null) => admin.query(
        "insert into public.audit_log (actor, action, table_name, record_id, payload, created_at) select $2, $1, 't637', $6::uuid, jsonb_build_object('source', $3::text), now() - make_interval(days => $4, secs => g) from generate_series(1, $5::int) g", [action, actor, source, days, n, record]);
      const [one, two] = [randomUUID(), randomUUID()];
      await add('watchdog_second_wave', 'system', 'watchdog', 9, 2500, one);
      await add('watchdog_second_wave', 'system', 'watchdog', 3, 20, one);
      await add('watchdog_second_wave', 'system', 'watchdog', 8, 1, two);
      await add('watchdog_second_wave', randomUUID(), 'watchdog', 90, 5, one);
      await add('watchdog_run', 'system', 'watchdog', 12, 40);
      await add('watchdog_run', 'system', 'watchdog', 6, 10);
      await add('watchdog_run', randomUUID(), 'watchdog', 90, 5);
      for (const other of ['staff_read', 'feature_switch_changed', 'watchdog_settings_changed', 'watchdog_requeue_outbox', 'payment_refunded']) await add(other, 'system', 'watchdog', 400, 5, one);
      const first = (await row(ctx, "select id from public.audit_log where action = 'watchdog_second_wave' and actor = 'system' and record_id = $1 order by created_at limit 1", [one])).id;
      const rest = () => admin.query("select id from public.audit_log where not (actor = 'system' and action in ('watchdog_second_wave', 'watchdog_run')) and action <> 'audit_noise_removed' order by id").then((r) => r.rows.map((x) => x.id));

      const seen = await rpc(ctx, boss, 'select public.admin_audit_noise() as r');
      assert.deepEqual([seen.waves, seen.waves_kept, seen.runs, seen.days], [2499, 2, 40, 7]);
      assert.ok(seen.frees > 0 && seen.frees < seen.bytes);

      await save(ctx, boss, 'audit_system_noise_days', 10);
      const longer = await rpc(ctx, boss, 'select public.admin_audit_noise() as r');
      assert.deepEqual([longer.waves, longer.runs, longer.days], [0, 40, 10], 'the setting covers both kinds');
      await save(ctx, boss, 'audit_system_noise_days', 7);
      // Taken after the setting was changed: each change writes a row of its own.
      const untouched = await rest();

      const go = (run) => rpc(ctx, boss, "select public.admin_audit_noise_clean($1, 'Clearing repeated rows') as r", [run]);
      const a = await go(null);
      assert.deepEqual([a.waves + a.runs, a.done], [2000, false], 'one small batch at a time');
      const b = await go(a.run);
      assert.deepEqual([b.run, b.waves + b.runs, b.done], [a.run, 539, true]);
      const end = await rpc(ctx, boss, 'select public.admin_audit_noise() as r');
      assert.deepEqual([end.waves, end.waves_kept, end.runs], [0, 2, 0]);
      assert.deepEqual(await rest(), untouched);
      assert.equal((await row(ctx, 'select count(*)::int n from public.audit_log where id = $1', [first])).n, 1, 'the earliest row of the request stays');
      assert.equal((await row(ctx, "select count(*)::int n from public.audit_log where action = 'watchdog_second_wave' and actor = 'system'")).n, 22);
      const told = (await admin.query("select actor, payload from public.audit_log where action = 'audit_noise_removed'")).rows;
      assert.equal(told.length, 1, 'the whole clean-up is one row');
      assert.equal(told[0].actor, boss.userId);
      assert.deepEqual([told[0].payload.second_wave_rows, told[0].payload.watchdog_run_rows, told[0].payload.batches], [2499, 40, 2]);
    },
  },
  {
    name: 'only a super admin can count or remove, with a reason, and nobody can call the inner functions',
    async run(ctx) {
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await createAdmin(ctx.admin, role);
        await assert.rejects(rpc(ctx, who, 'select public.admin_audit_noise() as r'), /permission_denied/);
        await assert.rejects(rpc(ctx, who, "select public.admin_audit_noise_clean(null, 'A long enough reason') as r"), /permission_denied/);
        await assert.rejects(rpc(ctx, who, "select public.admin_reset_load_settings('A long enough reason') as r"), /permission_denied/);
      }
      const boss = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(rpc(ctx, boss, "select public.admin_audit_noise_clean(null, 'short') as r"), /reason_required/);
      await assert.rejects(rpc(ctx, boss, 'select public.audit_noise_delete(10) as r'), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_audit_noise()')), /permission denied/);
    },
  },
  {
    name: 'the settings start at what runs today, are audited, and go back together',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const rows = (await rpc(ctx, boss, 'select public.admin_get_usage_settings() as r')).settings.filter((s) => s.group === 'load');
      assert.deepEqual(rows.map((s) => [s.key, s.value, s.default, s.low]).sort(), [['admin_poll_seconds', 45, 45, 120], ['audit_system_noise_days', 7, 7, 7], ['job_history_days', 2, 2, 2], ['watchdog_runs_days', 14, 14, 3]]);
      const bell = async () => (await rpc(ctx, boss, 'select public.admin_list_notifications(5) as r')).check_seconds;
      assert.equal(await bell(), 45);
      await save(ctx, boss, 'admin_poll_seconds', 120);
      await save(ctx, boss, 'watchdog_runs_days', 3);
      assert.equal(await bell(), 120);
      for (const bad of [2, 91]) await assert.rejects(save(ctx, boss, 'audit_system_noise_days', bad), /out_of_bounds/);
      for (const days of [3, 90, 7]) await save(ctx, boss, 'audit_system_noise_days', days);
      assert.equal((await rpc(ctx, boss, "select public.admin_reset_load_settings('Back to the usual') as r")).changed, 2);
      assert.deepEqual([await bell(), await value(ctx, 'watchdog_runs_days')], [45, 14]);
      assert.equal((await row(ctx, "select count(*)::int n from public.price_changes where key in ('admin_poll_seconds', 'watchdog_runs_days')")).n, 4);
    },
  },
  {
    name: 'the nightly cleanup follows the settings, keeps the first row of each request, and deletes nothing else',
    async run(ctx) {
      const { admin } = ctx;
      const boss = await createAdmin(admin, 'admin_super');
      await admin.query('create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz, end_time timestamptz)');
      await admin.query("insert into cron.job_run_details (jobid, status, start_time, end_time) select 1, 'succeeded', now() - make_interval(hours => 240 - g), now() - make_interval(hours => 240 - g) from generate_series(1, 240) g");
      await admin.query('delete from public.watchdog_runs');
      await admin.query('insert into public.watchdog_runs (started_at) select now() - make_interval(days => g, mins => 1) from generate_series(0, 19) g');
      const clean = async () => (await row(ctx, 'select public.run_history_cleanup() r')).r;
      const left = async () => row(ctx, "select (select count(*)::int from cron.job_run_details) runs, (select count(*)::int from public.watchdog_runs) watch, (select count(*)::int from public.audit_log where actor <> 'system') people");
      await save(ctx, boss, 'job_history_days', 5);
      const people = (await left()).people;
      assert.equal((await clean()).runs, 120 + (240 - 120 - (await left()).runs));
      let now = await left();
      assert.ok(now.runs >= 119 && now.runs <= 121, String(now.runs));
      assert.deepEqual([now.watch, now.people], [14, people]);
      await rpc(ctx, boss, "select public.admin_reset_load_settings('Back to the usual') as r");
      await save(ctx, boss, 'watchdog_runs_days', 3);
      await clean();
      now = await left();
      assert.ok(now.runs >= 47 && now.runs <= 49, String(now.runs));
      assert.equal(now.watch, 3);
      assert.deepEqual(Object.values(await clean()), [0, 0, 0, 0], 'a quiet night deletes nothing');
      await admin.query('drop table cron.job_run_details');
    },
  },
  {
    name: 'the rollback and the migration both run again',
    async run(ctx) {
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select count(*)::int n from public.price_settings where grp = 'load'")).n, 0);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal((await row(ctx, "select count(*)::int n from public.price_settings where grp = 'load'")).n, 4);
    },
  },
];
