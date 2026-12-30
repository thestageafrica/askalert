/**
 * Pre-deploy database check.
 *
 * 1. Starts a throwaway Postgres on this machine.
 * 2. Adds small stand-ins for Supabase (roles, auth, storage, pg_cron, pg_net, pgmq).
 * 3. Replays every file in supabase/migrations, in order, as the postgres user.
 * 4. Runs the scenario files in ./scenarios against the result. A scenario that undoes or re-applies a migration gets its
 *    own copy of the database: an old migration that goes off and on again takes later tables, switches and rights with it.
 *    Every other scenario shares one database, and fails if it leaves the tables, functions, rights or switches different.
 *
 * Nothing here touches a real project. Run it with:  pnpm verify:db  (from the repo root)
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { installFakeExtensions } from './fake-extensions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const migrationsDir = join(repoRoot, 'supabase', 'migrations');
/** Ask the OS for a free port, so a leftover process can never block a run. */
const PORT = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
const DB = 'askalert_verify';
const CLEAN = 'askalert_clean';
const PASSWORD = 'verify-only';

/**
 * Rows a migration expects to find but never creates. A real project already has them from
 * supabase/seed.sql. Each entry is a known gap in the migrations, not something to hide.
 */
const PRE_MIGRATION = {
  // 0331 attaches areas to the Lagos root row, which only seed.sql creates.
  '20260331000001_areas_state_locations.sql': `
    insert into public.areas (id, slug, name, parent_id, sort_order)
    values ('11111111-1111-4111-8111-111111111101', 'lagos', 'Lagos', null, 1)
    on conflict do nothing`,
};

function say(line) {
  process.stdout.write(`${line}\n`);
}

const dataDir = mkdtempSync(join(tmpdir(), 'askalert-verify-'));
const server = new EmbeddedPostgres({
  databaseDir: dataDir,
  port: PORT,
  user: 'postgres',
  password: PASSWORD,
  persistent: false,
  // Supabase databases are UTF-8. The Windows default is not.
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  // This database is deleted after the run, so nothing is worth waiting for the disk for.
  postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
  onLog: (m) => {
    if (process.env.VERIFY_DEBUG) process.stdout.write(`[pg] ${String(m).trim()}\n`);
  },
  onError: (m) => {
    if (process.env.VERIFY_DEBUG) process.stdout.write(`[pg-err] ${String(m).trim()}\n`);
  },
});

function connect(database) {
  return new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: PASSWORD, database });
}

async function settings(client, database) {
  await client.query(`alter database ${database} set search_path = "$user", public, extensions`);
  // Supabase runs in UTC. Several migrations compare timezone('utc', now()) with timestamptz columns,
  // which only lines up in a UTC session. Without this, a machine on local time gives wrong answers.
  await client.query(`alter database ${database} set timezone = 'UTC'`);
}

/** What the migrations made, as short lines: functions with their text and rights, tables, columns, policies, triggers, switches, jobs. */
async function schemaOf(client) {
  const { rows } = await client.query(`
    select 'function ' || p.oid::regprocedure || ' ' || md5(p.prosrc) || ' anon=' || has_function_privilege('anon', p.oid, 'execute')
           || ' signed_in=' || has_function_privilege('authenticated', p.oid, 'execute') as x
      from pg_proc p where p.pronamespace = 'public'::regnamespace
    union all select 'table ' || c.relname || ' ' || c.relkind || ' ' || coalesce(c.relacl::text, '') from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
    union all select 'column ' || c.relname || '.' || a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'policy ' || tablename || '.' || policyname from pg_policies where schemaname = 'public'
    union all select 'trigger ' || c.relname || '.' || t.tgname || ' ' || t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
    union all select 'switch ' || key from public.feature_switches
    union all select 'setting ' || key from public.usage_settings
    union all select 'job ' || jobname from cron.job`);
  return new Set(rows.map((row) => row.x));
}

/** Run `fn` as a Supabase-style caller: a role plus JWT claims, in one transaction. */
export function makeCaller(client) {
  return async function as({ role, sub = null, email = null, aal = role === 'authenticated' ? 'aal2' : null, sessionId = null, amr = null }, fn) {
    await client.query('begin');
    try {
      // A signed-in caller has passed the second step unless a scenario says aal1.
      const claims = JSON.stringify({ role, ...(sub ? { sub } : {}), ...(email ? { email } : {}), ...(aal ? { aal } : {}), ...(sessionId ? { session_id: sessionId } : {}), ...(amr ? { amr } : {}) });
      await client.query(`set local role ${role}`);
      await client.query("select set_config('request.jwt.claims', $1, true)", [claims]);
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  };
}

// A committed compiled bundle that is older than its source ships old behaviour. Fail before anything else runs.
// VERIFY_SKIP_BUNDLE_CHECK=1 skips this while iterating on one scenario; the full run and the deploy stamp never skip it.
if (process.env.VERIFY_SKIP_BUNDLE_CHECK !== '1') {
  say('Checking the generated bundles are up to date…');
  const bundles = spawnSync('node', [join(here, '..', '..', 'scripts', 'check-bundles.mjs')], { encoding: 'utf8' });
  if (bundles.status !== 0) {
    process.stdout.write(`${bundles.stdout ?? ''}${bundles.stderr ?? ''}`);
    say('FAILED  a generated bundle is out of date (see above)');
    process.exit(1);
  }
  say('  bundles are up to date');
}

let exitCode = 0;
let admin = null;

try {
  say('Starting a throwaway Postgres…');
  await server.initialise();
  say('  initialised');
  installFakeExtensions(
    join(here, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'share', 'extension'),
  );
  await server.start();
  say('  started');
  await server.createDatabase(DB);
  say('  database created');

  admin = connect(DB);
  await admin.connect();
  await admin.query(readFileSync(join(here, 'sql', '00-supabase-stubs.sql'), 'utf8'));
  await settings(admin, DB);
  await admin.end();

  admin = connect(DB);
  await admin.connect();

  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    // VERIFY_SKIP_MIGRATIONS=a,b leaves out files whose name contains a or b, to prove a migration stands alone.
    .filter((name) => !(process.env.VERIFY_SKIP_MIGRATIONS ?? '').split(',').filter(Boolean).some((part) => name.includes(part)))
    .sort();
  say(`Replaying ${files.length} migrations…`);
  for (const file of files) {
    try {
      if (PRE_MIGRATION[file]) {
        await admin.query(PRE_MIGRATION[file]);
      }
      await admin.query(readFileSync(join(migrationsDir, file), 'utf8'));
    } catch (error) {
      say(`\nFAILED  ${file}`);
      say(`  ${error.message}`);
      if (error.position) {
        const sql = readFileSync(join(migrationsDir, file), 'utf8');
        const upTo = sql.slice(0, Number(error.position));
        const line = upTo.split('\n').length;
        say(`  near line ${line}: ${sql.split('\n')[line - 1]?.trim() ?? ''}`);
      }
      if (error.where) {
        say(`  where: ${error.where.split('\n')[0]}`);
      }
      throw new Error('migration_failed');
    }
  }
  say('All migrations applied.\n');

  const scenarioDir = join(here, 'scenarios');
  const scenarioFiles = readdirSync(scenarioDir)
    .filter((name) => name.endsWith('.mjs'))
    // VERIFY_ONLY=30 runs only the scenario files whose name contains "30"; VERIFY_ONLY=^30-,^31- those that start with
    // either, on one database. For quick debugging.
    // A full run (no filter) is what counts before a deploy.
    .filter((name) => !process.env.VERIFY_ONLY
      || process.env.VERIFY_ONLY.split(',').some((part) => (part.startsWith('^') ? name.startsWith(part.slice(1)) : name.includes(part))))
    .sort();
  let passed = 0;
  let failed = 0;
  // The untouched database that every copy is made from. Nothing connects to it, or Postgres refuses to copy it.
  await admin.end();
  const control = connect('postgres');
  await control.connect();
  await control.query(`create database ${CLEAN} template ${DB}`);
  admin = connect(DB);
  await admin.connect();
  const before = await schemaOf(admin);

  const isolated = (file) => /rollbacks|\.migration\(|export const ownDatabase = true/.test(readFileSync(join(scenarioDir, file), 'utf8'));
  // A copy takes some seconds, mostly waiting for the disk, so the next ones are made while a scenario runs.
  const queue = scenarioFiles.filter(isolated).map((file, i) => ({ file, name: `askalert_copy_${i}`, ready: null }));
  const copies = new Map(queue.map((copy) => [copy.file, copy]));
  let next = 0;
  const makeAhead = (upTo) => {
    for (; next < queue.length && next <= upTo; next += 1) {
      const copy = queue[next];
      copy.ready = (async () => {
        const maker = connect('postgres');
        await maker.connect();
        try {
          await maker.query(`create database ${copy.name} template ${CLEAN}`);
          await settings(maker, copy.name);
        } finally {
          await maker.end();
        }
      })();
      copy.ready.catch(() => {}); // reported when the scenario asks for its copy
    }
  };
  makeAhead(2);
  const shared = admin;
  for (const file of scenarioFiles) {
    const mod = await import(pathToFileURL(join(scenarioDir, file)).href);
    say(`# ${mod.title ?? file}`);
    const copy = copies.get(file);
    if (copy) {
      makeAhead(queue.indexOf(copy) + 2);
      try {
        await copy.ready;
      } catch (error) {
        failed += mod.tests.length;
        say(`  FAIL  setup: its own copy of the database could not be made: ${error.message}`);
        continue;
      }
      admin = connect(copy.name);
      await admin.connect();
    }
    const baseContext = { admin, as: makeCaller(admin) };
    let extra = {};
    try {
      extra = mod.setup ? await mod.setup(baseContext) : {};
    } catch (error) {
      failed += mod.tests.length;
      say(`  FAIL  setup: ${error.message}`);
      await admin.query('rollback').catch(() => {});
      extra = null;
    }
    for (const test of extra ? mod.tests : []) {
      try {
        await test.run({ ...baseContext, ...extra });
        passed += 1;
        say(`  ok    ${test.name}`);
      } catch (error) {
        failed += 1;
        say(`  FAIL  ${test.name}`);
        say(`        ${error.message}`);
        await admin.query('rollback').catch(() => {});
      }
    }
    if (extra) await mod.teardown?.(extra);
    if (copy) {
      await admin.end();
      admin = shared;
      await control.query(`drop database ${copy.name} with (force)`);
      continue;
    }
    const after = await schemaOf(admin);
    const changed = [...before].filter((x) => !after.has(x)).concat([...after].filter((x) => !before.has(x)));
    if (changed.length > 0) {
      failed += 1;
      say('  FAIL  the scenario leaves the shared database as the migrations made it');
      say(`        ${changed.length} different: ${changed.slice(0, 5).join('; ')}`);
      say('        Put it back, or give the file its own copy: export const ownDatabase = true');
      before.clear();
      for (const x of after) before.add(x);
    }
  }
  say(`\n${passed} passed, ${failed} failed.`);
  await control.end();
  if (failed > 0) {
    exitCode = 1;
  }
} catch (error) {
  if (error.message !== 'migration_failed') {
    say(`\nThe check could not finish: ${error.message}`);
  }
  exitCode = 1;
} finally {
  await admin?.end().catch(() => {});
  await server.stop().catch(() => {});
  // stop() can leave the Postgres process tree behind on Windows. End only the one this run
  // started, found from its own PID file, so nothing else on the machine is touched.
  try {
    const pid = Number(readFileSync(join(dataDir, 'postmaster.pid'), 'utf8').split('\n')[0]);
    if (Number.isInteger(pid) && pid > 0) {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    }
  } catch {
    // Already stopped cleanly.
  }
  // Best effort. Windows may still hold the files for a moment. A leftover temp folder is harmless.
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    say(`(Could not delete the temp folder ${dataDir}. It is safe to remove by hand.)`);
  }
}

process.exitCode = exitCode;
