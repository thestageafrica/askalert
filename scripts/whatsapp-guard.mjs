#!/usr/bin/env node
/**
 * The bot number never joins or runs WhatsApp groups, and nothing here uses an unofficial WhatsApp client. Runs with copy-lint.
 * WHATSAPP_GUARD_ROOT lets a test point it at a small temporary tree.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.env.WHATSAPP_GUARD_ROOT ?? join(import.meta.dirname, '..');
const LIBRARIES = /whatsapp-web\.js|\bbaileys\b|@whiskeysockets|venom-bot|@?wppconnect|@open-wa|\bwhatsmeow\b|\byowsup\b|\bwa-automate\b/i;
const GROUPS = [
  /recipient_type['"]?\s*:\s*['"]group['"]/i,
  /graph\.facebook\.com[^\s'"`]*\/groups\b/i,
  /phone_?number_?id\}?[^\s'"`]{0,3}\/groups\b/i,
  /\bgroup_(?:participants?_|lifecycle_|settings_|status_)update\b/i,
  /\/(?:invite_link|join_requests|participants)['"`]\s*[,)]/i,
];
const CODE = /\.(?:ts|tsx|js|mjs|cjs)$/;
const SKIP = new Set(['node_modules', 'dist', '.next', 'out', '.turbo', 'coverage', '.git', '.wrangler']);
const found = [];

const check = (file, rules) => readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
  if (rules.some((rule) => rule.test(line))) found.push(`${relative(root, file).replaceAll('\\', '/')}:${i + 1}`);
});
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name === 'package.json') check(full, [LIBRARIES]);
    else if (CODE.test(entry.name)) check(full, [LIBRARIES, ...GROUPS]);
  }
};
for (const dir of ['apps', 'packages', 'supabase/functions']) if (existsSync(join(root, dir))) walk(join(root, dir));
for (const file of ['package.json', 'pnpm-lock.yaml']) if (existsSync(join(root, file))) check(join(root, file), [LIBRARIES]);

if (found.length) {
  console.error(`whatsapp-guard: a WhatsApp Groups API call or an unofficial WhatsApp library is not allowed:\n${found.map((f) => `  ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('whatsapp-guard: no Groups API call and no unofficial WhatsApp library. OK');
