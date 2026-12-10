#!/usr/bin/env node
/**
 * CI check: reject payment-invoice application code that uses the legacy
 * bare 'pending' status. Historical migrations are excluded (they cannot
 * be retroactively changed; migration 20261209000003 migrates existing rows).
 *
 * Unified payment invoice status vocabulary:
 *   pending_payment | processing | paid | failed | expired | cancelled |
 *   refunded | partially_refunded | draft
 *
 * Usage: node tools/check-status-vocab.mjs
 * Exit 1 if offenders found, 0 if clean.
 */

import { readFileSync, statSync } from 'fs';
import { join, sep } from 'path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');

// Only these files/directories are scanned — application code that checks
// payment invoice status at runtime. Migrations are excluded.
const SCAN = [
  'supabase/functions/initiate-payment/index.ts',
  'supabase/functions/ingest-webhook/index.ts',
  'apps/web/src/lib/checkout-remote.ts',
  'apps/web/src/app/checkout/page.tsx',
  'apps/web/src/lib/app/buyer-remote.ts',
  'apps/web/src/components/app/invoices-view.tsx',
  'packages/payments/src/index.ts',
  'packages/payments/src/browser.ts',
  'packages/payments/src/purpose-registry.ts',
  'packages/db/src/payments.ts',
];

// Match standalone 'pending' that is NOT part of a compound like pending_payment.
const BARE_PENDING = /['"`]pending['"`](?!\s*_)/;

// Explicit backward-compat lines that list both old and new together — allowed.
const COMPAT_LINE = /['"`]pending_payment['"`]/;

let offenders = 0;

for (const rel of SCAN) {
  const file = join(ROOT, rel.replace(/\//g, sep));
  let src;
  try { src = readFileSync(file, 'utf8'); } catch { continue; }

  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(\/\/|--|\*|#)/.test(line)) continue;   // skip comment-only lines
    if (!BARE_PENDING.test(line)) continue;
    if (COMPAT_LINE.test(line)) continue;             // array includes both — intentional compat

    console.error(`${rel}:${i + 1}: legacy 'pending' payment status → use 'pending_payment'`);
    console.error(`  ${line.trim()}`);
    offenders++;
  }
}

if (offenders > 0) {
  console.error(`\ncheck-status-vocab: ${offenders} offender(s). Replace 'pending' with 'pending_payment'.`);
  process.exit(1);
} else {
  console.log('check-status-vocab: OK');
}
