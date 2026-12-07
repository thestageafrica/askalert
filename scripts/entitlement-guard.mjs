#!/usr/bin/env node
/**
 * CI guard: every file that inserts rows into messages, requests, or
 * request_vendor_contacts must reference consume_entitlement (or its
 * _or_raise variant) so sends are always metered.
 *
 * Run: node scripts/entitlement-guard.mjs
 * Exit 1 if any offenders are found; exit 0 if clean.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(import.meta.url), '..', '..');

/** Tables whose insert sites must be guarded. */
const GUARDED_TABLES = ['messages', 'requests', 'request_vendor_contacts'];

/** Pattern that satisfies the guard requirement. */
const ENTITLEMENT_RE = /consume_entitlement/;

/** Patterns that signal an insert into a guarded table. */
const INSERT_RES = GUARDED_TABLES.map(
  (t) => new RegExp(`insert\\s+into\\s+(public\\.)?${t}\\b`, 'i'),
);

/** Directories to scan (relative to repo root). */
const SCAN_DIRS = [
  'supabase/migrations',
  'supabase/functions',
  'packages',
  'apps/web/src',
  'apps/admin/src',
];

/** Extensions to check. */
const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.js', '.sql']);

/** Files that are explicitly allowed to insert without consume_entitlement. */
const ALLOWLIST = new Set([
  // Seed and test-only files
  'supabase/seed.sql',
  'tools/verify',
]);

function isAllowed(rel) {
  for (const pattern of ALLOWLIST) {
    if (rel.startsWith(pattern)) return true;
  }
  return false;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'build', '.turbo']);

function walk(dir, files = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (EXTENSIONS.has(full.slice(full.lastIndexOf('.')))) {
      files.push(full);
    }
  }
  return files;
}

const offenders = [];

for (const scanDir of SCAN_DIRS) {
  const absDir = join(root, scanDir);
  for (const absPath of walk(absDir)) {
    const rel = relative(root, absPath).replace(/\\/g, '/');
    if (isAllowed(rel)) continue;

    let text;
    try {
      text = readFileSync(absPath, 'utf8');
    } catch {
      continue;
    }

    const hasInsert = INSERT_RES.some((re) => re.test(text));
    if (!hasInsert) continue;

    if (!ENTITLEMENT_RE.test(text)) {
      offenders.push(rel);
    }
  }
}

if (offenders.length === 0) {
  console.log('entitlement-guard: OK — all insert sites reference consume_entitlement.');
  process.exit(0);
} else {
  console.error('entitlement-guard: FAIL — the following files insert into guarded tables');
  console.error('without referencing consume_entitlement:\n');
  for (const f of offenders) {
    console.error(`  ${f}`);
  }
  console.error(
    '\nEvery send that writes to messages, requests, or request_vendor_contacts must',
    'call consume_entitlement (or consume_entitlement_or_raise) in the same transaction.',
  );
  process.exit(1);
}
