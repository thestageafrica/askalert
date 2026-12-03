/**
 * Bundle WhatsApp Cloud outbox worker for Deno Edge Function process-jobs.
 * Run: node scripts/bundle-whatsapp-outbound.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'packages', 'channels', 'src', 'whatsapp', 'edge-entry.ts');
const outDir = join(root, 'supabase', 'functions', 'process-jobs');
const outfile = join(outDir, 'whatsapp-outbound-bundle.js');

mkdirSync(outDir, { recursive: true });

const result = spawnSync(
  'pnpm',
  [
    'dlx',
    'esbuild',
    entry,
    '--bundle',
    '--format=esm',
    '--platform=neutral',
    '--target=es2022',
    `--outfile=${outfile}`,
    '--packages=bundle',
  ],
  { cwd: root, encoding: 'utf8', shell: true },
);

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0) {
  console.error('bundle-whatsapp-outbound failed');
  process.exit(result.status ?? 1);
}
console.log(`wrote ${outfile}`);
