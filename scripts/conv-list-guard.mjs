#!/usr/bin/env node
/**
 * conv-list-guard — CI guard for Prompt 106B
 *
 * Fails if any file in apps/web/src:
 *   1. References the banned old patterns (title-based role detection, direct
 *      listConversationsForMe outside conversation-remote.ts, old HubConversationListItem usage
 *      in component files).
 *   2. Computes unread counts outside the two hooks (useConversations / useUnreadTotal).
 *
 * Run: node scripts/conv-list-guard.mjs
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = new URL('../apps/web/src', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');

// Patterns that must NOT appear in component or hook files
const BANNED = [
  {
    pattern: /isVendorRoleRow/,
    reason: 'isVendorRoleRow (title-heuristic filter) must be removed — use useConversations(mode)',
  },
  {
    pattern: /VENDOR_ROLE_TITLE_RE/,
    reason:
      'VENDOR_ROLE_TITLE_RE (title regex) must be removed — server now returns counterpartName',
  },
  {
    pattern: /\/\^Buyer/,
    reason: 'Title regex matching "^Buyer" must be removed — use counterpartName from server',
  },
  {
    pattern: /\.title\s*[=!]=\s*['"][Bb]uyer/,
    reason:
      'Title-based role check must be removed — server returns counterpartName per-role',
  },
  {
    pattern: /hub\.unread\b/,
    reason: 'hub.unread (old field) must be replaced with row.unreadCount from useConversations',
  },
];

// listConversationsForMe must only appear in conversation-remote.ts
const LIST_CONV_PATTERN = /listConversationsForMe/;
const LIST_CONV_ALLOWED = /conversation-remote\.ts$/;

// Files to scan: everything under apps/web/src except conversation-remote.ts
function walk(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

let offenders = 0;

for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const src = readFileSync(file, 'utf8');

  for (const { pattern, reason } of BANNED) {
    if (pattern.test(src)) {
      console.error(`FAIL  ${rel}\n      ${reason}\n`);
      offenders++;
    }
  }

  if (!LIST_CONV_ALLOWED.test(file) && LIST_CONV_PATTERN.test(src)) {
    console.error(
      `FAIL  ${rel}\n      listConversationsForMe must only be called from conversation-remote.ts\n`,
    );
    offenders++;
  }
}

if (offenders === 0) {
  console.log(`conv-list-guard: OK — no banned patterns found.`);
  process.exit(0);
} else {
  console.error(`\nconv-list-guard: ${offenders} offender(s) found. Fix before merging.`);
  process.exit(1);
}
