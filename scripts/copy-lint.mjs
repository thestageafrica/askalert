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
/** The one sentence that may name cash on the Plug Track page: it says that credit is not cash. */
const NOT_CASH = 'Credit is not cash and expires on the date shown';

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

/** Referral copy never promises money (Phase 16). Banned everywhere, whatever the flags say. */
const REFERRAL_PATTERNS = [/\bfree money\b/i, /\bearn cash\b/i, /\bguaranteed\b/i, /\byou will win\b/i, /\byou(?: are|['’]re) (?:a|the) winner\b/i, /\blucky\b/i];
/** The invite and Plug Track screens may not use these at all. */
const PLUG_FILE = /[\\/](?:plug|invite|prize-draw)[\\/]|[\\/](?:plug|invite|referral|late-code|prize|book-me|book-vendor|direct-vendor)[a-z-]*\.tsx?$/;
/** A prize can be money, so its screens may name it. */
const PRIZE_FILE = /[\\/]prize[a-z-]*(?:\.tsx?$|[\\/])/;
const CASH = /\bcash\b/i;
const PLUG_BANNED_PATTERNS = [CASH, /\bwithdraw/i, /\bholds?\b(?! the code)/i, /\bescrow\b/i, /\bprotected\b/i, /\bjust won\b/i, /\bdays? left\b/i];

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
 * The staged payout wording is a runtime setting now (a super admin flips it in the admin app), so the lint no longer reads a
 * constant. The rule is a fixed one: the wording escrow, hold, held, protected (in the money sense), "staged payouts" and "in stages" may appear ONLY
 * inside the gated dictionary, packages/core/src/staged-copy.ts (and its generated mirrors, which carry the same file name).
 * Any other occurrence in a scanned source fails the lint, whatever the flag says.
 *
 * A fee line item named "Staged payment fee" on an invoice, and the admin console (an internal screen that names the setting),
 * are not claims to buyers: the admin console is exempt from the staged phrases and from the broad hold/protected words, and
 * still fails on every other banned pattern.
 */
const GATED_FILE_NAME = 'staged-copy.ts';
const STAGED_WORDING_PATTERNS = [/\bstaged payouts?\b/i, /\bin stages\b/i, /\bstaged payments?\b(?! fees?\b)/i];
// "hold" and "held" are banned in the money sense (hold 40%, hold more back, held funds), not in "hold the same ID".
const GATED_WORDS_PATTERNS = [
  /\bescrow\b/i,
  /\bprotected (?:funds?|payments?|payouts?|money)\b/i,
  /\bhold(?:s|ing)?\b[^.]{0,40}\b(?:funds?|money|payments?|payouts?|back|until you confirm)\b/i,
  /\bhold(?:s|ing)? \d+%/i,
  /\bheld\b[^.]{0,40}\b(?:funds?|money|payments?|payouts?)\b/i,
];
const STAGED_EXEMPT_ROOTS = ['apps/admin/src'];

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
  if (trimmed === NOT_CASH || trimmed.toLowerCase().includes(COMING_SOON.toLowerCase())) {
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
  const banned = [
    ...REFERRAL_PATTERNS,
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
      // staged-copy.ts (and its generated mirrors) is the one place the gated wording may live: its dictionary.
      if (path.basename(file) === GATED_FILE_NAME) continue;
      const text = await readFile(file, 'utf8');
      for (const snippet of extractCopySnippets(text)) {
        const gatedExempt = STAGED_EXEMPT_ROOTS.includes(rel) || snippet.text.toLowerCase().includes(COMING_SOON.toLowerCase());
        const stagedHit = gatedExempt ? null : [...STAGED_WORDING_PATTERNS, ...GATED_WORDS_PATTERNS].find((p) => p.test(snippet.text));
        if (stagedHit) {
          hits.push({ file: path.relative(root, file), line: lineNumberAt(text, snippet.index), pattern: stagedHit.source, excerpt: snippet.text.replace(/\s+/g, ' ').trim().slice(0, 140) });
          continue;
        }
        if (snippetAllowed(snippet.text)) {
          continue;
        }
        const emailRoot = EMAIL_ROOTS.some((r) => rel === r);
        const landingRoot = LANDING_ROOTS.some((r) => rel === r);
        const extra = emailRoot ? EMAIL_BANNED_PATTERNS : landingRoot ? LANDING_BANNED_PATTERNS : PLUG_FILE.test(file) ? PLUG_BANNED_PATTERNS.filter((pattern) => pattern !== CASH || !PRIZE_FILE.test(file)) : [];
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
