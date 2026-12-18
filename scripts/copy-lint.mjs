#!/usr/bin/env node
/**
 * Prompt 38 copy-lint: fail when user-facing *string* copy claims AskAlert holds or
 * protects customer funds while escrow is not live-approved.
 *
 * Scans quoted string literals and simple JSX text nodes (not code identifiers).
 * Allowed exact phrase: "Protected payments are coming soon".
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// COPY_LINT_ROOT lets the tests run the lint against a small temporary tree.
const root = process.env.COPY_LINT_ROOT
  ? path.resolve(process.env.COPY_LINT_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMING_SOON = 'Protected payments are coming soon';

const ESCROW_BANNED_PATTERNS = [
  /\bescrow\b/i,
  /\bheld funds?\b/i,
  /\bprotected funds?\b/i,
  /\brelease funds?\b/i,
  /\bsafekeeping\b/i,
  /\baskalert holds\b/i,
  /\bprotected by askalert\b/i,
  /\bhold(?:s|ing)? (?:your |customer )?money\b/i,
  /\bkeep(?:s|ing)? your money safe\b/i,
  /\bhold payment\b/i,
  /\bprotect(?:ed|ing)? (?:your )?payment(?!s are coming soon)\b/i,
];

/** Wording we withdrew because it is untrue. Banned whatever the escrow flags say. */
const RETIRED_PATTERNS = [/\bhelps? vendors stay realistic\b/i];

const SCAN_ROOTS = [
  'apps/web/src',
  'apps/admin/src',
  'packages/ui/src',
  'packages/emails',
  'supabase/functions/_shared/auth-email',
  'supabase/templates',
  'apps/web/src/components/landing',
];

/**
 * The landing page may not claim staged payouts while they are off (written as the project rule: only "Pay in stages"
 * and "Paid on AskAlert" are approved). Lift this only when the staged-payment flags are live and approved.
 */
const LANDING_ROOTS = ['apps/web/src/components/landing'];
const LANDING_BANNED_PATTERNS = [/\bpaystack\b/i];

/**
 * Staged wording is tied to ONE value: STAGED_STRATEGIES_ENABLED in packages/core/src/staged-copy.ts (the only file that may
 * hold the wording). Off: the wording fails the lint in every scanned root. On: it is allowed.
 */
const STAGED_COPY_FILE = 'packages/core/src/staged-copy.ts';
// A fee line item named "Staged payment fee" on an invoice, and admin console labels, name a fee or a setting, not a claim to buyers.
const STAGED_WORDING_PATTERNS = [/\bstaged payouts?\b/i, /\bin stages\b/i, /\bstaged payments?\b(?! fees?\b)/i];
const STAGED_EXEMPT_ROOTS = ['apps/admin/src'];
async function stagedStrategiesEnabled() {
  const source = await readFile(path.join(root, STAGED_COPY_FILE), 'utf8');
  const match = /export const STAGED_STRATEGIES_ENABLED\s*=\s*(true|false)\b/.exec(source);
  if (!match) throw new Error(`copy-lint: cannot read STAGED_STRATEGIES_ENABLED from ${STAGED_COPY_FILE}`);
  return match[1] === 'true';
}

/**
 * Email copy is held to the stricter list in the project rules: no hold/held wording, no Paystack, and no payout-staging
 * claim until staged payouts are live and approved. Applied only to the email roots.
 */
const EMAIL_ROOTS = ['packages/emails', 'supabase/functions/_shared/auth-email', 'supabase/templates'];
const EMAIL_BANNED_PATTERNS = [/\bhold(?:s|ing)?\b/i, /\bheld\b/i, /\bpaystack\b/i];
const SKIP_DIR_NAMES = new Set(['node_modules', 'dist', '.next', 'out', 'coverage', '.turbo']);

function truthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

function escrowWordingAllowed() {
  const enabled = truthy(process.env.ESCROW_ENABLED ?? process.env.NEXT_PUBLIC_ESCROW_ENABLED);
  const live = truthy(process.env.ESCROW_LIVE);
  const partnerComplete = [
    process.env.ESCROW_PARTNER_LEGAL_NAME,
    process.env.ESCROW_PARTNER_LICENCE_NUMBER,
    process.env.ESCROW_PARTNER_LICENCE_ISSUER,
    process.env.ESCROW_PARTNER_INSTITUTION_NAME,
  ].every((value) => Boolean(value && String(value).trim()));
  return enabled && live && partnerComplete;
}

function extractCopySnippets(source) {
  const snippets = [];
  const stringLiteral = /(['"`])(?:\\.|(?!\1)[\s\S])*\1/g;
  let match;
  while ((match = stringLiteral.exec(source)) !== null) {
    const raw = match[0];
    const text = raw.slice(1, -1);
    // Skip import paths and code identifiers / property keys (e.g. ['escrow']).
    if (raw.includes('/') && !text.includes(' ')) {
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9_]*$/.test(text)) {
      continue;
    }
    snippets.push({
      text,
      index: match.index,
    });
  }

  const jsxText = />([^<{]+)</g;
  while ((match = jsxText.exec(source)) !== null) {
    const text = match[1].trim();
    if (text) {
      snippets.push({ text, index: match.index });
    }
  }

  return snippets;
}

function snippetAllowed(text) {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }
  if (trimmed.toLowerCase().includes(COMING_SOON.toLowerCase())) {
    return true;
  }
  if (
    /\bstaged payout\b|\bfull payout now\b|\blater release\b|\bsandbox\b|\bis released after you confirm the job\b/i.test(
      trimmed,
    ) &&
    !/\bescrow\b|\baskalert holds\b|\bprotected funds?\b|\bheld funds?\b|\bprotect(?:ed|ing)? (?:your )?payment\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

function lineNumberAt(source, index) {
  return source.slice(0, index).split(/\r?\n/).length;
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
      continue;
    }
    if (/\.(tsx?|jsx?|mdx?|html)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

async function main() {
  const stagedOn = await stagedStrategiesEnabled();
  const banned = [
    ...(escrowWordingAllowed() ? RETIRED_PATTERNS : [...ESCROW_BANNED_PATTERNS, ...RETIRED_PATTERNS]),
  ];

  const hits = [];
  for (const rel of SCAN_ROOTS) {
    const abs = path.join(root, rel);
    let files = [];
    try {
      files = await walk(abs);
    } catch {
      continue;
    }
    for (const file of files) {
      // staged-copy.ts (and its generated mirrors) is the one place the staged wording may live.
      if (path.basename(file) === 'staged-copy.ts') continue;
      const text = await readFile(file, 'utf8');
      for (const snippet of extractCopySnippets(text)) {
        const stagedHit = stagedOn || STAGED_EXEMPT_ROOTS.includes(rel) ? null : STAGED_WORDING_PATTERNS.find((p) => p.test(snippet.text));
        if (stagedHit) {
          hits.push({ file: path.relative(root, file), line: lineNumberAt(text, snippet.index), pattern: stagedHit.source, excerpt: snippet.text.replace(/\s+/g, ' ').trim().slice(0, 140) });
          continue;
        }
        if (snippetAllowed(snippet.text)) {
          continue;
        }
        const emailRoot = EMAIL_ROOTS.some((r) => rel === r);
        const landingRoot = LANDING_ROOTS.some((r) => rel === r);
        const extra = emailRoot ? EMAIL_BANNED_PATTERNS : landingRoot ? LANDING_BANNED_PATTERNS : [];
        for (const pattern of [...banned, ...extra]) {
          if (pattern.test(snippet.text)) {
            hits.push({
              file: path.relative(root, file),
              line: lineNumberAt(text, snippet.index),
              pattern: pattern.source,
              excerpt: snippet.text.replace(/\s+/g, ' ').trim().slice(0, 140),
            });
          }
        }
      }
    }
  }

  if (hits.length > 0) {
    console.error(
      'copy-lint failed: banned wording (escrow claims that are not live-approved, or retired copy).\n',
    );
    for (const hit of hits.slice(0, 50)) {
      console.error(`- ${hit.file}:${hit.line} [${hit.pattern}] ${hit.excerpt}`);
    }
    if (hits.length > 50) {
      console.error(`…and ${hits.length - 50} more`);
    }
    process.exit(1);
  }

  console.log('copy-lint: no banned wording in user-facing sources. OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
