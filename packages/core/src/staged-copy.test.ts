import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NEUTRAL_COPY, stagedCopy } from './staged-copy';

const repo = join(__dirname, '..', '..', '..');
const STAGED = /staged (?:payouts?|payments?)|in stages|hold(?:s)? \d+%|hold more back/i;

/** Runs the real copy-lint against a small temporary tree. `files` are paths under the tree. */
function lint(files: Record<string, string>): { ok: boolean; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'copylint-'));
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  try {
    const out = execFileSync(process.execPath, [join(repo, 'scripts', 'copy-lint.mjs')], { env: { ...process.env, COPY_LINT_ROOT: dir }, encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

const landing = (text: string) => ({ 'apps/web/src/components/landing/x.tsx': `export const a = '${text}';\n` });

// The lint runs as a child process, which is slow when the whole workspace is testing at once.
vi.setConfig({ testTimeout: 60_000 });

describe('staged payout wording is a runtime flag, off by default', () => {
  it('shows the neutral wording unless the flag is exactly true', () => {
    for (const flag of [false, null, undefined, 'true' as unknown as boolean, 1 as unknown as boolean]) {
      expect(stagedCopy(flag)).toBe(NEUTRAL_COPY);
    }
    for (const value of Object.values(stagedCopy(false))) expect(value, value).not.toMatch(STAGED);
    expect(Object.values(stagedCopy(true)).some((v) => STAGED.test(v))).toBe(true);
    expect(Object.keys(stagedCopy(true))).toEqual(Object.keys(NEUTRAL_COPY));
  });

  it('the Supabase email templates are neutral for good: they carry the neutral footer line and no staged wording', () => {
    for (const name of ['confirm-signup', 'email-layout', 'magic-link', 'reset-password']) {
      const html = readFileSync(join(repo, 'supabase', 'templates', `${name}.html`), 'utf8');
      expect(html, name).toContain(NEUTRAL_COPY.footerTagline);
      expect(html, name).not.toMatch(STAGED);
    }
  });
});

describe('copy-lint: gated wording lives only in the helper dictionary', () => {
  it('fails on staged, escrow and hold wording anywhere else, whatever the flag says', () => {
    for (const text of ['Pay in stages with AskAlert', 'Staged payouts', 'Hold 40% until you confirm', 'Hold more back until you confirm the job', 'Your money is in escrow', 'Protected payments for everyone']) {
      const result = lint(landing(text));
      expect(result.ok, text).toBe(false);
    }
    expect(lint(landing('Pay in stages with AskAlert')).out).toMatch(/in stages/);
  });

  it('still passes neutral wording, and wording that only uses the word hold in another sense', () => {
    expect(lint(landing('Paid on AskAlert')).ok).toBe(true);
    expect(lint(landing('Hold the ID next to your face')).ok).toBe(true);
    expect(lint(landing('Protected payments are coming soon')).ok).toBe(true);
  });

  it('allows the same wording inside the helper dictionary file and fails it in any other file of the same folder', () => {
    const line = "export const D = { a: 'Pay in stages', b: 'Hold 40% until you confirm' };\n";
    expect(lint({ 'packages/emails/src/staged-copy.ts': line }).ok).toBe(true);
    expect(lint({ 'supabase/functions/_shared/auth-email/staged-copy.ts': line }).ok).toBe(true);
    expect(lint({ 'packages/emails/src/other.ts': line }).ok).toBe(false);
  });

  it('keeps every existing banned-word check', () => {
    expect(lint(landing('We hold your money safely')).ok).toBe(false);
    expect(lint(landing('Powered by Paystack')).ok).toBe(false);
    expect(lint({ 'packages/emails/src/e.ts': "export const a = 'Your funds are held';\n" }).ok).toBe(false);
  });

  it('the repository as it stands passes', () => {
    const out = execFileSync(process.execPath, [join(repo, 'scripts', 'copy-lint.mjs')], { encoding: 'utf8' });
    expect(out).toMatch(/OK/);
  });
});
