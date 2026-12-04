import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildWhatsAppVerifyUrl,
  describePhoneVerifyError,
  maskPhoneE164,
  PHONE_TAKEN_MESSAGE,
  phoneHintError,
  phoneUniqueErrorMessage,
  toE164Phone,
} from './phone';

describe('phone utilities (Prompt 77)', () => {
  it('normalises Nigerian local and international numbers to E.164', () => {
    expect(toE164Phone('08031234567')).toBe('+2348031234567');
    expect(toE164Phone('+234 803 123 4567')).toBe('+2348031234567');
    expect(toE164Phone('not-a-phone')).toBeNull();
    expect(phoneHintError('')).toMatch(/Add your WhatsApp number/);
  });

  it('masks E.164 numbers cleanly and never returns a placeholder', () => {
    expect(maskPhoneE164('+2348012347303')).toBe('+234 80•• ••• 7303');
    expect(maskPhoneE164('+447911123456')).toBe('+447 •••• 3456');
    expect(maskPhoneE164('')).toBeNull();
    expect(maskPhoneE164(null)).toBeNull();
  });

  it('builds a prefilled wa.me verification URL and defaults to AskAlert live number', () => {
    const url = buildWhatsAppVerifyUrl('aa-7k3m9q', '2348090001111');
    expect(url).toBe('https://wa.me/2348090001111?text=VERIFY%20AA-7K3M9Q');
    const defaultUrl = buildWhatsAppVerifyUrl('AA-123456');
    expect(defaultUrl).toBe('https://wa.me/2348026047303?text=VERIFY%20AA-123456');
  });

  it('maps verification and uniqueness errors to neutral plain-English messages', () => {
    expect(describePhoneVerifyError('phone_already_verified')).toBe(PHONE_TAKEN_MESSAGE);
    expect(describePhoneVerifyError('rate_limited')).toMatch(/wait an hour/i);
    expect(phoneUniqueErrorMessage('duplicate key violates verified_phones_active_phone_uidx')).toBe(
      PHONE_TAKEN_MESSAGE,
    );
  });

  it('contains no hardcoded placeholder phone number in apps/web/src components or stores', () => {
    const srcRoot = join(process.cwd(), 'src');
    const badPatterns = ['+234 801 234 5678', 'signed in as +23', '+23xxxxxxxxxx'];
    const hits: string[] = [];

    function walk(dir: string) {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx')) {
          const content = readFileSync(full, 'utf8').toLowerCase();
          for (const pat of badPatterns) {
            if (content.includes(pat.toLowerCase())) {
              hits.push(`${full} matched "${pat}"`);
            }
          }
        }
      }
    }

    walk(srcRoot);
    expect(hits).toEqual([]);
  });
});
