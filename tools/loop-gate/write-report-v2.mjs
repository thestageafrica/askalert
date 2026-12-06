#!/usr/bin/env node
/**
 * Writes .docs/LOOP_GATE_REPORT_V2.md from tools/loop-gate/last-evidence-v2.json.
 * Run after: VERIFY_ONLY=p105 pnpm verify:db
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const evidencePath = join(root, 'tools', 'loop-gate', 'last-evidence-v2.json');
const outDir = join(root, '.docs');
const out = join(outDir, 'LOOP_GATE_REPORT_V2.md');

const args = process.argv.slice(2);
const forceFail = args.includes('--fail');
const note = args.find((a) => a.startsWith('--note='))?.slice(7) ?? '';

let evidence = null;
if (existsSync(evidencePath)) {
  evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
}

const scenarios = evidence?.scenarios ?? {};
const labels = {
  A: 'Vendor desk persistence (quote, refresh, revise, withdraw)',
  B: 'Quote notifications (entitled vs free; Choose 2 parity)',
  C: 'Ask relay (masking, metering, WA fallback)',
  D: 'Assist (suggestions, Skip, metered send)',
  E: 'Autopilot (ceiling, shortlist, never accepts)',
  F: 'Take-over (buyer, hand-back, admin, kill switch)',
  G: 'Plans and credits (free/Starter/Pro, dual-mode, top-up)',
  H: 'Money and completion (pay, payout, review, claim, inspection)',
  I: 'Failures (Claude/circuit, template, pay fail, race, webhooks)',
  J: 'Privacy (masking; no PII in gate audit payload)',
};

function cell(letter) {
  if (forceFail) return 'FAIL';
  return scenarios[letter]?.result ?? (evidence ? 'MISSING' : 'NOT RUN');
}

const rows = Object.keys(labels)
  .map((letter) => {
    const result = cell(letter);
    const ev = scenarios[letter] ?? {};
    const detail = Object.entries(ev)
      .filter(([k]) => k !== 'result')
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .slice(0, 4)
      .join('; ');
    return `| ${letter}. ${labels[letter]} | ${result} | ${detail || 'scenario `82-loop-gate-p105`'} |`;
  })
  .join('\n');

const passed = Object.keys(labels).filter((l) => cell(l) === 'PASS').length;
const total = Object.keys(labels).length;
const allPass = passed === total && !forceFail;
const recommendation = forceFail
  ? 'NO-GO until P0 failures clear'
  : evidence?.summary?.recommendation ??
    (allPass
      ? 'GO for allowlist WhatsApp + sandbox Flutterwave continued rollout'
      : 'NO-GO until P0 failures clear');

mkdirSync(outDir, { recursive: true });

const body = `# LOOP_GATE_REPORT_V2

Generated: ${new Date().toISOString()}
Evidence file: \`tools/loop-gate/last-evidence-v2.json\`
Harness: \`tools/verify\` (database + Edge stubs). Playwright: **not used**.
WhatsApp: remain in **allowlist** mode.
Fake Graph API / recorded Claude (rules path) / Flutterwave sandbox RPCs.

## Summary

| Scenario | Result | Evidence |
| --- | --- | --- |
${rows}

**Pass count: ${passed}/${total}**

\\* Live WhatsApp allowlist smoke on a staging project is still required before public open.

## Known gaps

1. Full WhatsApp Graph capture still uses allowlist + fake Graph in the verify harness — not a public Graph call in this gate.
2. Playwright browser journeys (vendor desk refresh UI, WA button taps) were **not** added (per pack: ask first). Prompt 98/101 journeys remain unit/DB-level.
3. Inspection path in H proves checkout → \`inspection_booking_id\`; full on-site fee → quote → job pay is covered in verify \`81\` (P104).
4. Vendor-ghost SLA beyond undelivered-lead watchdog is documented as ops follow-up (owner: ops / Prompt 89 watchdogs).

## P0 failures

${allPass ? 'None in the DB gate run.' : note || 'See verify output and last-evidence-v2.json.'}

## Fixture fixes applied for gate honesty

- Older scenarios that used \`involvement: 'autopilot'\` without Starter credits (P86/87/88/90) now use \`assist\` so create_request does not trip Autopilot metering.
- P81 dedupe/abuse fixtures assign a high \`requestsPerMonth\` plan so plan limits do not mask abuse-limit checks.
- Admin message deep-link assertion accepts \`/app/request/<id>\`.

## Go / no-go

**Recommendation: ${recommendation}.**

Do **not** start Phase 10 (referral) or open WhatsApp to the public until A–J are green on staging with allowlist still on.

## How to re-run

\`\`\`bash
VERIFY_ONLY=p105 pnpm verify:db
node tools/loop-gate/write-report-v2.mjs
\`\`\`

Full suite (includes P90 + P97–P104 + P105):

\`\`\`bash
pnpm verify:db
node tools/loop-gate/write-report-v2.mjs
\`\`\`
`;

writeFileSync(out, body, 'utf8');
console.log(`wrote ${out} (${passed}/${total})`);
