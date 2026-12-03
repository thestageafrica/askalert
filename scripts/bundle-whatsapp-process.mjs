/**
 * Bundle WhatsApp inbound processor for the Deno Edge Function.
 * Run: node scripts/bundle-whatsapp-process.mjs
 * Uses pnpm dlx esbuild (no permanent dependency).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'packages', 'whatsapp-inbound', 'src', 'edge-entry.ts');
const outDir = join(root, 'supabase', 'functions', 'process-jobs');
const outfile = join(outDir, 'whatsapp-bundle.js');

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
  console.error('bundle-whatsapp-process failed');
  process.exit(result.status ?? 1);
}

console.log(`wrote ${outfile}`);
