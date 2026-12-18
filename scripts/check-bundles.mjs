// Fails when a committed generated file under supabase/functions is out of date with the source it is built from.
// Edge Functions deploy these files as they are, so a stale one ships old behaviour (the WhatsApp quote buttons did).
//   node scripts/check-bundles.mjs          check all, exit 1 and name the rebuild command for each stale one
//   node scripts/check-bundles.mjs --fix    rebuild the stale ones
// The esbuild bundles are rebuilt into a temp folder and compared. The copied-source files (_shared) are regenerated in
// place by their sync script, compared, and put back, so a check never changes your tree.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const fix = process.argv.includes('--fix');
const same = (a, b) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

/** esbuild bundles: output file, entry source, and the command that rebuilds it. */
const BUNDLES = [
  { out: 'supabase/functions/process-jobs/whatsapp-bundle.js', entry: 'packages/whatsapp-inbound/src/edge-entry.ts', cmd: 'node scripts/bundle-whatsapp-process.mjs' },
  { out: 'supabase/functions/process-jobs/whatsapp-outbound-bundle.js', entry: 'packages/channels/src/whatsapp/edge-entry.ts', cmd: 'node scripts/bundle-whatsapp-outbound.mjs' },
  { out: 'supabase/functions/process-jobs/vendor-scan-bundle.js', entry: 'packages/db/src/vendor-document-scan.ts', cmd: 'node scripts/bundle-vendor-scan.mjs' },
  { out: 'supabase/functions/vendor-identity-check/identity-bundle.js', entry: 'packages/db/src/identity-check-run.ts', cmd: 'node scripts/bundle-vendor-identity.mjs' },
  { out: 'supabase/functions/send-vendor-status-email/delivery-bundle.js', entry: 'packages/core/src/vendor-status-delivery.ts', cmd: 'node scripts/bundle-vendor-status.mjs' },
];

/** Copied-source files: the folder or file the sync script writes, and its command. */
const SYNCED = [
  { path: 'supabase/functions/_shared/bank-match.ts', cmd: 'node scripts/sync-bank-match.mjs' },
  { path: 'supabase/functions/_shared/claude', cmd: 'node scripts/sync-claude-client.mjs' },
  { path: 'supabase/functions/_shared/auth-email', cmd: 'node scripts/sync-auth-email-shared.mjs' },
];

const run = (command, args) => spawnSync(command, args, { cwd: root, encoding: 'utf8', shell: true });
const stale = [];

const temp = mkdtempSync(join(tmpdir(), 'askalert-bundles-'));
try {
  for (const [i, b] of BUNDLES.entries()) {
    const target = join(root, b.out);
    const built = join(temp, `${i}.js`);
    const res = run('pnpm', ['dlx', 'esbuild', b.entry, '--bundle', '--format=esm', '--platform=neutral', '--target=es2022', `--outfile=${built}`, '--packages=bundle']);
    if (res.status !== 0 || !existsSync(built)) {
      console.error(`could not rebuild ${b.out} to compare it (esbuild exited ${res.status})`);
      stale.push({ ...b, why: 'could not be rebuilt' });
      continue;
    }
    if (!existsSync(target) || !same(readFileSync(target, 'utf8'), readFileSync(built, 'utf8'))) stale.push({ ...b, why: 'out of date with ' + b.entry });
  }

  const files = (p) => {
    const abs = join(root, p);
    if (!existsSync(abs)) return new Map();
    if (statSync(abs).isFile()) return new Map([[abs, readFileSync(abs, 'utf8')]]);
    const out = new Map();
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else out.set(full, readFileSync(full, 'utf8'));
      }
    };
    walk(abs);
    return out;
  };
  for (const s of SYNCED) {
    const before = files(s.path);
    const res = run('node', [s.cmd.replace('node ', '')]);
    const after = files(s.path);
    let differs = res.status !== 0 || before.size !== after.size;
    for (const [file, text] of after) if (!before.has(file) || !same(before.get(file), text)) differs = true;
    // Put the tree back exactly as it was unless fixing.
    if (!fix) {
      for (const [file, text] of before) writeFileSync(file, text);
      for (const file of after.keys()) if (!before.has(file)) rmSync(file);
    }
    if (differs) stale.push({ out: s.path, cmd: s.cmd, why: 'differs from its source' });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (fix) {
  for (const s of stale.filter((x) => !SYNCED.some((y) => y.path === x.out))) {
    const r = run(s.cmd.split(' ')[0], s.cmd.split(' ').slice(1));
    if (r.status !== 0) process.exitCode = 1;
  }
  console.log(stale.length ? `rebuilt ${stale.length} generated file(s). Review and commit them.` : 'all generated files are up to date');
} else if (stale.length) {
  console.error('\nGenerated files are out of date. Deploying them would ship old behaviour:');
  for (const s of stale) console.error(`  ${relative(root, join(root, s.out))}  (${s.why})\n    rebuild: ${s.cmd}`);
  console.error('\nOr rebuild everything stale: node scripts/check-bundles.mjs --fix');
  process.exit(1);
} else {
  console.log(`generated files are up to date (${BUNDLES.length} bundles, ${SYNCED.length} copied-source sets)`);
}
