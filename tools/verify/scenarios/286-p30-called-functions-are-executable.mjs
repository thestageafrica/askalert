import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

export const title = 'Every database function the apps and Edge Functions name can be run by the role that calls it';

const root = new URL('../../../', import.meta.url);

/** Quoted identifiers in source files (not tests, not generated bundles). */
function quotedNames(dir, names = new Set()) {
  for (const entry of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    if (entry.isDirectory()) quotedNames(`${dir}${entry.name}/`, names);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.|test-fixtures|\.d\.ts$/.test(entry.name)) {
      const text = readFileSync(new URL(`${dir}${entry.name}`, root), 'utf8');
      for (const match of text.matchAll(/['"`]([a-z][a-z0-9]*(?:_[a-z0-9]+)+)['"`]/g)) names.add(match[1]);
    }
  }
  return names;
}

// Quoted words that match a function name but are not calls, each with the reason.
const NOT_A_CALL = new Set([
  'visit_photo_required', // an error code the screens translate; the function itself runs inside the database
]);

async function refused(admin, names, role) {
  const rows = await admin.query(
    `select p.proname as name
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1::text[])
      group by p.proname
     having not bool_or(has_function_privilege($2, p.oid, 'execute'))
      order by 1`,
    [[...names].filter((name) => !NOT_A_CALL.has(name)), role],
  );
  return rows.rows.map((row) => row.name);
}

export const tests = [
  {
    name: 'web and admin screens: every named function is executable when signed in',
    async run({ admin }) {
      const names = quotedNames('apps/web/src/', quotedNames('apps/admin/src/'));
      assert.ok(names.has('get_refund_rules'), 'the refund rules call is one of the names checked');
      assert.deepEqual(await refused(admin, names, 'authenticated'), []);
    },
  },
  {
    name: 'the check notices a grant that is taken away',
    async run({ admin }) {
      await admin.query('begin');
      try {
        await admin.query('revoke execute on function public.get_booking_plan(uuid) from public, authenticated');
        const names = quotedNames('apps/web/src/');
        assert.deepEqual(await refused(admin, names, 'authenticated'), ['get_booking_plan']);
      } finally {
        await admin.query('rollback');
      }
    },
  },
  {
    name: 'Edge Functions: every named function is executable by the service role or a signed-in caller',
    async run({ admin }) {
      const names = quotedNames('supabase/functions/');
      const noService = await refused(admin, names, 'service_role');
      const noUser = await refused(admin, names, 'authenticated');
      assert.deepEqual(noService.filter((name) => noUser.includes(name)), []);
    },
  },
];
