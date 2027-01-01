/** Scenario 615: the watchdog asks the second group of vendors only when one is waiting, and does not repeat itself each minute (migration 529). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row } from '../p44-fixtures.mjs';
import { laterOff, laterOn } from '../p47-fixtures.mjs';

export const title = 'Watchdog: a stuck request is not tried and logged every minute, a waiting second group is still asked, rollback';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000529_watchdog_second_wave_once${end}`, import.meta.url), 'utf8');
const run = async (ctx, times = 1) => { for (let i = 0; i < times; i += 1) await ctx.admin.query('select public.watchdog_run_detectors()'); };
const logged = async (ctx, id) => (await row(ctx, "select count(*)::int n from public.audit_log where action = 'watchdog_second_wave' and record_id = $1", [id])).n;
const waves = async (ctx, id) => (await ctx.admin.query('select status from public.request_matches where request_id = $1 and wave = 2', [id])).rows.map((r) => r.status);

async function stuck(ctx, seconds) {
  const { admin, as } = ctx;
  const slug = `w615-${randomUUID().slice(0, 6)}`;
  const ops = await createAdmin(admin, 'admin_operations');
  const doc = { category_slug: slug, category_name: slug, type_label: 'Type', status: 'live', types: [{ slug: 't1', name: 'One' }], services: [{ slug: 's1', name: 'One', type_slugs: ['t1'] }] };
  await as(signedIn(ops.userId), (c) => c.query('select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(doc)]));
  await as(signedIn(ops.userId), (c) => c.query("select public.admin_catalog_publish('w615')"));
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

export const setup = async (ctx) => {
  await ctx.admin.query("insert into public.app_settings (key, value) values ('requests.leads_live', '{\"enabled\":true}') on conflict (key) do update set value = excluded.value");
  await ctx.admin.query("update public.price_settings set value_minor = 1 where key in ('outreach_wave_1', 'outreach_wave_2')");
  await ctx.admin.query("update public.watchdog_settings set auto_remedies_enabled = true where id = 'default'");
  return {};
};

export const tests = [
  {
    name: 'nobody left to ask: many runs write nothing, and staff still get the one notice',
    async run(ctx) {
      const id = await stuck(ctx, 0);
      assert.deepEqual(await waves(ctx, id), []);
      await run(ctx, 5);
      assert.equal(await logged(ctx, id), 0);
      assert.equal((await row(ctx, "select count(*)::int n from public.admin_notifications where entity_id = $1 and type = 'watchdog_alert'", [id])).n, 1);
    },
  },
  {
    name: 'a second group that waits is asked at the first run and logged once',
    async run(ctx) {
      const id = await stuck(ctx, 1);
      assert.deepEqual(await waves(ctx, id), ['selected']);
      await run(ctx, 4);
      assert.deepEqual(await waves(ctx, id), ['contacted']);
      assert.equal(await logged(ctx, id), 1);
    },
  },
  {
    name: 'one that cannot be asked yet is tried again after an hour, not each minute',
    async run(ctx) {
      const id = await stuck(ctx, 1);
      const due = async () => (await row(ctx, 'select public.watchdog_wave_due($1) d', [id])).d;
      assert.equal(await due(), true);
      assert.equal(await due(), false);
      await ctx.admin.query("update public.watchdog_waves set tried_at = now() - interval '61 minutes' where request_id = $1", [id]);
      assert.equal(await due(), true);
    },
  },
  {
    name: 'the rollback and the migration both run again',
    async run(ctx) {
      const id = await stuck(ctx, 0);
      await laterOff(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await run(ctx, 2);
      assert.equal(await logged(ctx, id), 2, 'the old way: a row for each run');
      await ctx.admin.query(file('migrations', '.sql'));
      await laterOn(ctx);
      await run(ctx, 2);
      assert.equal(await logged(ctx, id), 2);
    },
  },
];
