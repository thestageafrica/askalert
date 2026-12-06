#!/usr/bin/env node
/**
 * Prompt 96 mock guard.
 *
 * Fails when a production route under apps/web imports a banned mock store or seed
 * while Supabase is configured — unless the import is on the temporary allowlist
 * cleared by Prompts 97–104.
 *
 * Usage:
 *   node scripts/mock-guard.mjs              # scan; honour allowlist
 *   node scripts/mock-guard.mjs --strict     # fail on any banned import (ignore allowlist)
 *   node scripts/mock-guard.mjs --prove      # assert detection works (synthetic offender)
 *   node scripts/mock-guard.mjs --json       # machine-readable offenders
 */

import { readdirSync, readFileSync, statSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_SRC = path.join(root, 'apps', 'web', 'src');

/** Modules that must not feed production screens when Supabase is live. */
export const BANNED_MODULE_PATTERNS = [
  { id: 'mock-leads', re: /from\s+['"][^'"]*mock-leads['"]/ },
  { id: 'mock-data', re: /from\s+['"][^'"]*\/mock-data['"]/ },
  { id: 'completeMockPurchase', re: /\bcompleteMockPurchase\b/ },
  { id: 'SEED_VENDOR_LEADS', re: /\bSEED_VENDOR_LEADS\b/ },
  { id: 'buildDemoMatchVendors', re: /\bbuildDemoMatchVendors\b/ },
  { id: 'DEMO_USER_ID', re: /\bDEMO_USER_ID\b/ },
  // Cleared in Prompt 100 — symbols kept banned so they cannot return.
];

/**
 * Known offenders documented in LOOP_STATUS.md.
 * Clear each entry when the owning prompt lands.
 */
export const ALLOWLIST = [
  // Prompt 98 cleared vendor-store → mock-leads. Module kept only for --prove fixtures.
  { file: 'apps/web/src/lib/vendor/mock-leads.ts', ids: ['SEED_VENDOR_LEADS'] },
  // Prompt 101 cleared mock-store → mock-data (hub chat when Supabase on).
  { file: 'apps/web/src/lib/app/mock-data.ts', ids: ['mock-data'] },
  // Landing marketing fixtures (DEMO_* copy) — not marketplace data; split later if needed
  { file: 'apps/web/src/components/landing/protect-slider.tsx', ids: ['mock-data'] },
  // Prompt 100 cleared: buildDemoMatchVendors → buildOfflineMatchPreviewVendors; DEMO_USER_ID → auth user id
];

const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', 'out', 'coverage', '__tests__']);
const TEST_FILE = /\.(test|spec)\.(ts|tsx|mjs|js)$/;
const SOURCE_FILE = /\.(ts|tsx|mjs|js)$/;

function truthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

export function supabaseConfigured(env = process.env) {
  if (!truthy(env.NEXT_PUBLIC_USE_SUPABASE ?? env.USE_SUPABASE)) {
    return false;
  }
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL ?? '').trim();
  const key = String(env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_ANON_KEY ?? '').trim();
  return Boolean(url && key);
}

function walk(dir, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (SOURCE_FILE.test(entry) && !TEST_FILE.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function repoPath(file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function allowlisted(fileRel, id) {
  return ALLOWLIST.some((row) => row.file === fileRel && row.ids.includes(id));
}

export function scanMockImports(options = {}) {
  const strict = Boolean(options.strict);
  const files = walk(WEB_SRC);
  const offenders = [];

  for (const file of files) {
    const rel = repoPath(file);
    // The mock-leads and mock-data modules themselves define the banned symbols.
    if (rel.endsWith('/mock-leads.ts') || rel.endsWith('/mock-data.ts')) {
      if (!strict && allowlisted(rel, rel.endsWith('/mock-leads.ts') ? 'SEED_VENDOR_LEADS' : 'mock-data')) {
        continue;
      }
    }
    const text = readFileSync(file, 'utf8');
    for (const ban of BANNED_MODULE_PATTERNS) {
      if (!ban.re.test(text)) continue;
      if (!strict && allowlisted(rel, ban.id)) continue;
      offenders.push({ file: rel, id: ban.id });
    }
  }

  return offenders;
}

function proveDetection() {
  const probeDir = path.join(WEB_SRC, 'lib', 'mock-guard');
  const probeFile = path.join(probeDir, '_prove-mock-import.ts');
  writeFileSync(
    probeFile,
    "// synthetic offender for Prompt 96 --prove\nimport { SEED_VENDOR_LEADS } from '../vendor/mock-leads';\nvoid SEED_VENDOR_LEADS;\n",
    'utf8',
  );
  try {
    const offenders = scanMockImports({ strict: true });
    const hit = offenders.some(
      (row) => row.file.endsWith('lib/mock-guard/_prove-mock-import.ts') && row.id === 'mock-leads',
    );
    if (!hit) {
      console.error('mock-guard --prove failed: synthetic mock-leads import was not detected.');
      process.exit(1);
    }
    console.log('mock-guard --prove: detection OK');
  } finally {
    if (existsSync(probeFile)) {
      unlinkSync(probeFile);
    }
  }
}

function main(argv) {
  const strict = argv.includes('--strict');
  const prove = argv.includes('--prove');
  const asJson = argv.includes('--json');
  const force = argv.includes('--force');

  if (prove) {
    proveDetection();
    return;
  }

  if (!force && !supabaseConfigured() && !strict) {
    console.log('mock-guard: Supabase not configured — skip (use --force or --strict to scan anyway).');
    return;
  }

  const offenders = scanMockImports({ strict });
  if (asJson) {
    console.log(JSON.stringify({ offenders, supabase: supabaseConfigured(), strict }, null, 2));
  }

  if (offenders.length > 0) {
    console.error('mock-guard: banned mock imports in production routes while Supabase is configured:');
    for (const row of offenders) {
      console.error(`  - ${row.file} → ${row.id}`);
    }
    console.error('See .docs/LOOP_STATUS.md (Mock register). Clear allowlist entries in Prompts 97–104.');
    process.exit(1);
  }

  console.log(
    strict
      ? 'mock-guard: no banned mock imports (strict).'
      : 'mock-guard: no new banned mock imports outside the Prompt 96 allowlist.',
  );
}

const invokedAsCli =
  Boolean(process.argv[1]) &&
  path.normalize(path.resolve(process.argv[1])).toLowerCase() ===
    path.normalize(fileURLToPath(import.meta.url)).toLowerCase();
if (invokedAsCli) {
  main(process.argv.slice(2));
}
