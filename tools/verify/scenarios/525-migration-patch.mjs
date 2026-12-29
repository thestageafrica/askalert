/** Scenario 525: a migration changes part of a function whatever the line endings and spacing, and never guesses. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';

export const title = 'Migration patches: line endings and spacing do not matter, a changed function is skipped or stops the push';

const FN = 'public.zz_patch_probe(integer)';
const make = (ctx, eol = '\n', limit = '3') => ctx.admin.query(
  ['create or replace function public.zz_patch_probe(p integer) returns text language plpgsql as $f$', 'begin', '  -- the limit',
    `  if p > ${limit}`, "     and p < 100 then return 'over';", '  end if;', "  return 'under';", 'end;', '$f$;'].join(eol));
const patch = (ctx, pairs, miss = 'stop') =>
  ctx.admin.query('select public.migration_patch($1, $2, $3, $4) as r', ['525', FN, pairs, miss]).then((r) => r.rows[0].r);
const ask = async (ctx, n) => (await ctx.admin.query('select public.zz_patch_probe($1) as r', [n])).rows[0].r;
const notes = async (ctx) => (await ctx.admin.query("select function_name, note from public.migration_notes where migration = '525' order by id")).rows;
/** Everything here is undone. */
const undone = (run) => async (ctx) => {
  await ctx.admin.query('begin');
  try { await run(ctx); } finally { await ctx.admin.query('rollback'); }
};

export const tests = [
  {
    name: 'every mix of line endings and spacing in the function and in the migration gives the same change',
    run: undone(async (ctx) => {
      const was = ['  if p > 3\n     and p < 100', '  if p > 3\r\n     and p < 100', 'if p > 3 and p < 100', '\n\tif p > 3\n and   p < 100 '];
      for (const eol of ['\n', '\r\n']) {
        for (const text of was) {
          await make(ctx, eol);
          assert.equal(await patch(ctx, [text, text.replace('3', '5')]), true);
          assert.deepEqual([await ask(ctx, 5), await ask(ctx, 6)], ['under', 'over'], JSON.stringify([eol, text]));
          assert.equal(await patch(ctx, [text, text.replace('3', '5')]), true, 'a second time changes nothing');
          assert.deepEqual([await ask(ctx, 5), await ask(ctx, 6)], ['under', 'over']);
        }
      }
      assert.deepEqual(await notes(ctx), [], 'nothing to report');
    }),
  },
  {
    name: 'a hand-edited or missing function: skip leaves it whole and writes it down, stop fails the migration',
    run: undone(async (ctx) => {
      await make(ctx, '\r\n', '4');
      const pairs = ["return 'under'", "return 'low'", 'if p > 3', 'if p > 5'];
      assert.equal(await patch(ctx, pairs, 'skip'), false);
      assert.deepEqual([await ask(ctx, 4), await ask(ctx, 5)], ['under', 'over'], 'not even the part that did match');
      await ctx.admin.query('savepoint s');
      await assert.rejects(patch(ctx, pairs), /migration 525: public\.zz_patch_probe\(integer\) did not match \(search text 2 of 2 not found\)/);
      await ctx.admin.query('rollback to savepoint s');
      await ctx.admin.query('drop function public.zz_patch_probe(integer)');
      assert.equal(await patch(ctx, pairs, 'skip'), false);
      assert.deepEqual((await notes(ctx)).map((n) => n.note), ['search text 2 of 2 not found', 'not in this database']);
      assert.doesNotMatch(JSON.stringify(await notes(ctx)), /under|if p/, 'no function text');
    }),
  },
  {
    name: 'every reader was switched here, and no signed-in person, staff or server key can run it; people cannot read the notes',
    async run(ctx) {
      assert.equal((await ctx.admin.query('select count(*)::int as n from public.migration_notes')).rows[0].n, 0);
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const call = "select public.migration_patch('x', 'public.zz()', array['a', 'b'])";
      for (const who of [{ role: 'anon' }, { role: 'authenticated', sub: boss.userId }]) {
        await assert.rejects(ctx.as(who, (db) => db.query(call)), /permission denied/);
        await assert.rejects(ctx.as(who, (db) => db.query('select * from public.migration_notes')), /permission denied/);
      }
      await assert.rejects(ctx.as({ role: 'service_role' }, (db) => db.query(call)), /permission denied/);
    },
  },
  {
    name: 'no migration from 402 on compares function text by itself, and SQL files keep their line endings',
    async run() {
      const dir = new URL('../../../supabase/migrations/', import.meta.url);
      const own = readdirSync(dir).filter((f) => f > '20261211000402' && f.endsWith('.sql') && readFileSync(new URL(f, dir), 'utf8').includes('pg_get_functiondef'));
      assert.deepEqual(own, [], 'use public.migration_patch');
      assert.match(readFileSync(new URL('../../../.gitattributes', import.meta.url), 'utf8'), /^\*\.sql text eol=lf$/m);
    },
  },
];
