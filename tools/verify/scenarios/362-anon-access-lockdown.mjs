/**
 * Scenario 362: a signed-out visitor reads one table and calls only the listed functions.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anonAllowed, anonTables, asAnon } from '../p24x-fixtures.mjs';

export const title = 'Anonymous access: one public table, the listed functions, and nothing made later';

const sql = (kind, end) =>
  readFileSync(new URL(`../../../supabase/${kind}/20261211000300_anon_access_lockdown${end}`, import.meta.url), 'utf8');

const HELD = `
  select c.relname as name, p.priv
    from pg_class c
    cross join unnest(case when c.relkind = 'S' then array['usage', 'select', 'update']
                           else array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] end) as p(priv)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
     and case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, p.priv)
              else has_table_privilege('anon', c.oid, p.priv)
                   or (p.priv in ('select', 'insert', 'update', 'references') and has_any_column_privilege('anon', c.oid, p.priv)) end
   order by 1, 2`;

const held = async (admin) => (await admin.query(HELD)).rows.map((r) => `${r.name}:${r.priv}`);
const onlyListed = () => [...anonTables.keys()].map((name) => `${name}:select`).sort();

export const setup = async ({ admin }) => {
  // Later scenarios and rollback tests may have re-run older migrations.
  await admin.query(sql('migrations', '.sql'));
};

export const tests = [
  {
    name: 'anon holds select on the listed tables and no other table, view, column or sequence privilege',
    async run({ admin, as }) {
      assert.deepEqual(await held(admin), onlyListed());
      for (const [name, why] of anonTables) assert.ok(why.length > 10, `${name} has no reason`);
      await asAnon(as, 'select slug from public.site_pages');
      for (const table of ['categories', 'profiles', 'requests', 'payments', 'whatsapp_identities', 'audit_log']) {
        await assert.rejects(asAnon(as, `select 1 from public.${table}`), /permission denied/, table);
      }
    },
  },
  {
    name: 'the public functions still answer a signed-out visitor, and old versions are no longer theirs to ask for',
    async run({ as }) {
      for (const call of ['catalog_published_version()', 'catalog_get_published()', 'geo_published_version()', 'geo_get_published()',
        'public_agent_modes()', 'public_service_switches()', 'public_staged_wording_enabled()']) {
        assert.ok(anonAllowed.has(call.split('(')[0]), call);
        await asAnon(as, `select public.${call}`);
      }
      for (const call of ['catalog_get_version(1)', 'geo_get_version(1)']) {
        await assert.rejects(asAnon(as, `select public.${call}`), /permission denied/, call);
      }
    },
  },
  {
    name: 'a table or sequence made later is closed to anon until a migration opens it',
    async run({ admin }) {
      await admin.query('create table public.p362_new (id serial primary key)');
      try {
        assert.deepEqual(await held(admin), onlyListed());
      } finally {
        await admin.query('drop table public.p362_new');
      }
    },
  },
  {
    name: 'the rollback gives back what was there before, and the migration goes on again',
    async run({ admin, as }) {
      await admin.query(sql('rollbacks', '.down.sql'));
      await asAnon(as, 'select 1 from public.categories limit 1');
      await asAnon(as, 'select public.catalog_get_version(1)');
      assert.equal((await admin.query("select to_regclass('public.anon_grant_backup') is null as gone")).rows[0].gone, true);
      await admin.query(sql('migrations', '.sql'));
      assert.deepEqual(await held(admin), onlyListed());
    },
  },
];
