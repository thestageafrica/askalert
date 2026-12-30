/**
 * The build check: CI runs verify:db, and this fails it when anon can execute a function that is not on
 * tools/verify/security/anon-functions.allow, or when a new function would be open by default.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { anonAllowed } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: anon allow-list, default privileges and browser call sites';

const repo = join(import.meta.dirname, '..', '..', '..');
const sources = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (['node_modules', 'dist', '.next', 'out', '.turbo'].includes(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec|d)\.tsx?$/.test(name) ? [path] : [];
  });

const OURS = `p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`;

export const tests = [
  {
    name: 'no function a signed-out visitor may run names a user ID, a club ID, or the table that keeps them',
    async run({ admin }) {
      const { rows } = await admin.query(`select p.proname as name from pg_proc p where ${OURS} and has_function_privilege('anon', p.oid, 'execute')
        and p.prosrc ~ 'user_code|person_codes|person_of_code|my_person_ids|record_code\\(|admin_short_code'`);
      assert.deepEqual(rows, []);
      const { rows: open } = await admin.query(`select has_column_privilege('anon', 'public.profiles', 'user_code', 'select') as profile, has_table_privilege('anon', 'public.person_codes', 'select') as codes,
        has_table_privilege('authenticated', 'public.person_codes', 'select') as signed_in`);
      assert.deepEqual(open[0], { profile: false, codes: false, signed_in: false });
    },
  },
  {
    name: 'anon can execute only the functions on the allow-list, each with a reason',
    async run({ admin }) {
      const { rows } = await admin.query(`select distinct p.proname as name from pg_proc p where ${OURS} and has_function_privilege('anon', p.oid, 'execute')`);
      const unlisted = rows.map((r) => r.name).filter((n) => !anonAllowed.has(n));
      assert.equal(unlisted.length, 0, `${unlisted.length} not on the list: ${unlisted.slice(0, 6).join(', ')}`);
      for (const [name, why] of anonAllowed) {
        assert.ok(why.length > 10, `${name} has no reason`);
        assert.ok(rows.some((r) => r.name === name), `${name} is listed but anon cannot execute it`);
      }
    },
  },
  {
    name: 'a new function in public is not executable by anon or authenticated; the server can still run it',
    async run({ admin }) {
      await admin.query('create or replace function public.p245_new() returns int language sql as $$ select 1 $$');
      try {
        const { rows } = await admin.query(
          `select has_function_privilege('anon', 'public.p245_new()', 'execute') as anon,
                  has_function_privilege('authenticated', 'public.p245_new()', 'execute') as auth,
                  has_function_privilege('service_role', 'public.p245_new()', 'execute') as service`,
        );
        assert.deepEqual(rows[0], { anon: false, auth: false, service: true });
      } finally {
        await admin.query('drop function public.p245_new()');
      }
    },
  },
  {
    name: 'every function named in web, admin and the browser packages is still executable by a signed-in user',
    async run({ admin }) {
      const roots = ['apps/web/src', 'apps/admin/src', 'packages/db/src', 'packages/catalog/src', 'packages/geo/src'];
      const named = new Set();
      for (const root of roots) {
        for (const file of sources(join(repo, root))) {
          for (const m of readFileSync(file, 'utf8').matchAll(/['"]([a-z][a-z0-9_]{3,})['"]/g)) named.add(m[1]);
        }
      }
      const serverOnly = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'security', 'server-only-names.json'), 'utf8'));
      const { rows } = await admin.query(
        `select p.proname as name, bool_or(has_function_privilege('authenticated', p.oid, 'execute')) as ok
           from pg_proc p where ${OURS} and p.prorettype <> 'trigger'::regtype and p.proname = any($1) group by 1`,
        [[...named]],
      );
      const broken = rows.filter((r) => !r.ok && !(r.name in serverOnly)).map((r) => r.name);
      assert.deepEqual(broken, [], 'call sites without a grant');
    },
  },
];
