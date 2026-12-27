import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMON_PASSWORDS } from '../../../../../supabase/functions/_shared/common-passwords';
import { EXTRA_PASSWORDS } from '../../../../../supabase/functions/_shared/extra-passwords';
import { passwordProblem } from '../../../../../supabase/functions/_shared/password-rules';

const shared = join(__dirname, '../../../../../supabase/functions/_shared');
const src = join(__dirname, '../..');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [join(dir, entry.name)] : [],
  );

afterEach(() => vi.unstubAllGlobals());

describe('refused passwords', () => {
  it('refuses a listed password in any case and accepts a long random one, with no network', () => {
    const fetch = vi.fn(() => {
      throw new Error('no network');
    });
    vi.stubGlobal('fetch', fetch);
    expect(COMMON_PASSWORDS.has('1234567890')).toBe(true);
    expect(passwordProblem('1234567890')).toBe('too_common');
    expect(passwordProblem('QwertyUIOP')).toBe('too_common');
    expect(passwordProblem(randomBytes(24).toString('base64'))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps only lower-case entries of ten characters or more', () => {
    for (const word of [...COMMON_PASSWORDS, ...EXTRA_PASSWORDS]) {
      expect(word.length).toBeGreaterThanOrEqual(10);
      expect(word).toBe(word.toLowerCase());
    }
  });

  it("refuses AskAlert, the account's email name and the number without its country code", () => {
    const owner = { email: 'Joy.Ade@example.com', phone: '+2348031234567' };
    for (const password of ['my-AskAlert-pass', 'xx-joy.ade-2030', 'call08031234567', 'pw 803 123 4567']) {
      expect(passwordProblem(password, owner)).toBe('too_personal');
    }
    expect(passwordProblem('number-14155550123', { phone: '+14155550123' })).toBe('too_personal');
    expect(passwordProblem('river-lamp-orbit-9', owner)).toBeNull();
    expect(passwordProblem('river-lamp-orbit-9', { email: 'or@example.com' })).toBeNull();
  });

  it('cites its source, and adds nothing to the web app', () => {
    const header = readFileSync(join(shared, 'common-passwords.ts'), 'utf8');
    for (const part of ['913b327317496d062bcc7cace524aaad8a693be2', 'MIT', '68782d6a4a19a4768d5f15dd66bd534e7a33055cc755411e33f16d18c50fdcce']) {
      expect(header).toContain(part);
    }
    const bytes = ['common-passwords.ts', 'extra-passwords.ts'].reduce((sum, file) => sum + statSync(join(shared, file)).size, 0);
    expect(bytes).toBeLessThan(100 * 1024);
    // Server only: no page or component pulls the list in.
    expect(sources(src).filter((file) => /password-rules|common-passwords|extra-passwords/.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});
