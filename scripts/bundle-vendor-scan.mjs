/**
 * Bundle the vendor document scan logic for the Deno Edge Function.
 * Run: node scripts/bundle-vendor-scan.mjs
 * Uses pnpm dlx esbuild (no permanent dependency), like bundle-whatsapp-process.mjs.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'packages', 'db', 'src', 'vendor-document-scan.ts');
const outDir = join(root, 'supabase', 'functions', 'process-jobs');
const outfile = join(outDir, 'vendor-scan-bundle.js');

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
  console.error('bundle-vendor-scan failed');
  process.exit(result.status ?? 1);
}

console.log(`wrote ${outfile}`);
