import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { STAGED_COPY, STAGED_STRATEGIES_ENABLED } from './staged-copy';

const repo = join(__dirname, '..', '..', '..');
const STAGED = /staged (?:payouts?|payments?)|in stages/i;

function lint(flag: boolean, landingText: string): { ok: boolean; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'copylint-'));
  mkdirSync(join(dir, 'packages', 'core', 'src'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'web', 'src', 'components', 'landing'), { recursive: true });
  writeFileSync(join(dir, 'packages', 'core', 'src', 'staged-copy.ts'), `export const STAGED_STRATEGIES_ENABLED = ${flag};\n`);
  writeFileSync(join(dir, 'apps', 'web', 'src', 'components', 'landing', 'x.tsx'), `export const a = '${landingText}';\n`);
  try {
    const out = execFileSync(process.execPath, [join(repo, 'scripts', 'copy-lint.mjs')], { env: { ...process.env, COPY_LINT_ROOT: dir }, encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

// The lint runs as a child process, which is slow when the whole workspace is testing at once.
vi.setConfig({ testTimeout: 60_000 });

describe('staged payout wording is tied to one value', () => {
  it('is off today and the shown copy has no staged wording', () => {
    expect(STAGED_STRATEGIES_ENABLED).toBe(false);
    for (const value of Object.values(STAGED_COPY)) expect(value, value).not.toMatch(STAGED);
  });

  it('the Supabase email templates carry the footer line for the current value', () => {
    for (const name of ['confirm-signup', 'email-layout', 'magic-link', 'reset-password']) {
      const html = readFileSync(join(repo, 'supabase', 'templates', `${name}.html`), 'utf8');
      expect(html, name).toContain(STAGED_COPY.footerTagline);
    }
  });

  it('copy-lint fails on the staged wording while the value is off, and allows it when it is on', () => {
    const off = lint(false, 'Pay in stages with AskAlert');
    expect(off.ok).toBe(false);
    expect(off.out).toMatch(/in stages/);
    expect(lint(false, 'Staged payouts').ok).toBe(false);
    expect(lint(false, 'Paid on AskAlert').ok).toBe(true);
    expect(lint(true, 'Pay in stages with AskAlert').ok).toBe(true);
  });
});
