/**
 * Scenario 172: no function declared STABLE or IMMUTABLE writes, directly or through a function it calls.
 * PostgREST runs those in a read-only transaction, so a write inside one comes back to the web app as
 * HTTP 405 (SQLSTATE 25006). Found with buyer_get_autopilot_status, which called a function that writes.
 *
 * The check reads the function bodies in the database. It is a text scan, so it can name a function that
 * only mentions a writer in a comment; a name in KNOWN_FALSE_POSITIVES needs a reason written beside it.
 */
import assert from 'node:assert/strict';
import { call, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'STABLE and IMMUTABLE functions never write, directly or through a callee';

const KNOWN_FALSE_POSITIVES = {};

const WRITE = /\b(nextval\(|insert\s+into|update\s+public\.|update\s+[a-z_]+\s+set|delete\s+from|truncate\s)/i;

export async function findStableWriters(admin) {
  const { rows } = await admin.query(`
    select p.proname, p.provolatile, pg_get_function_identity_arguments(p.oid) as args, p.prosrc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prolang in (select oid from pg_language where lanname in ('plpgsql','sql'))`);
  const strip = (s) => s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const fns = rows.map((r) => ({ ...r, src: strip(r.prosrc) }));
  const names = [...new Set(fns.map((f) => f.proname))];
  // writers: a body with DML, or one that calls a writer. Fixpoint over names.
  const writes = new Map(); // name -> path
  for (const f of fns) if (WRITE.test(f.src)) writes.set(f.proname, [f.proname]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of fns) {
      if (writes.has(f.proname)) continue;
      for (const n of writes.keys()) {
        if (n !== f.proname && new RegExp(`\\b${n}\\s*\\(`).test(f.src)) {
          writes.set(f.proname, [f.proname, ...writes.get(n)]);
          grew = true;
          break;
        }
      }
    }
  }
  void names;
  return fns
    .filter((f) => f.provolatile !== 'v' && writes.has(f.proname))
    .map((f) => ({ name: f.proname, args: f.args, volatility: f.provolatile, path: writes.get(f.proname).join(' -> ') }));
}

export const tests = [
  {
    name: 'buyer_get_autopilot_status answers a buyer whose request has no autopilot run yet (was HTTP 405)',
    async run(ctx) {
      const world = await makeWorld(ctx, { policy: 'none' });
      const vol = (await ctx.admin.query("select provolatile from pg_proc where proname = 'buyer_get_autopilot_status'")).rows[0].provolatile;
      assert.equal(vol, 'v');
      const r = (await call(ctx.as, world.buyer, 'select public.buyer_get_autopilot_status($1) as r', [world.created.request_id])).rows[0].r;
      assert.equal(r.ok, true);
      assert.equal(r.active, false);
    },
  },
  {
    name: 'no STABLE or IMMUTABLE function writes, directly or through a function it calls',
    async run({ admin }) {
      const found = (await findStableWriters(admin)).filter((f) => !(f.name in KNOWN_FALSE_POSITIVES));
      if (process.env.AUDIT_PRINT) console.log(JSON.stringify(found, null, 1));
      assert.deepEqual(found.map((f) => `${f.name}(${f.args}): ${f.path}`), []);
    },
  },
];
