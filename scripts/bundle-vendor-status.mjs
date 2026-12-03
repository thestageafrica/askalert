/**
 * Bundle the vendor status delivery rules for the Deno Edge Function send-vendor-status-email.
 * Run: node scripts/bundle-vendor-status.mjs
 * Uses pnpm dlx esbuild (no permanent dependency), like bundle-vendor-identity.mjs.
 * The rules are the real notification router, so email follows the same rules as every message.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'packages', 'core', 'src', 'vendor-status-delivery.ts');
const outDir = join(root, 'supabase', 'functions', 'send-vendor-status-email');
const outfile = join(outDir, 'delivery-bundle.js');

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
  console.error('bundle-vendor-status failed');
  process.exit(result.status ?? 1);
}

console.log(`wrote ${outfile}`);
