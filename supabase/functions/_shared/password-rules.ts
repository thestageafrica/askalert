/** What a new password may not be. Nothing here is logged, and nothing calls out. */
import { COMMON_PASSWORDS } from './common-passwords.ts';
import { EXTRA_PASSWORDS } from './extra-passwords.ts';

export const MIN_PASSWORD_LENGTH = 10;

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common' | 'too_personal';

/** The person's own details, which a password may not contain. */
export type PasswordOwner = { email?: string | null; phone?: string | null };

/** The digits after the country code of an E.164 number. */
function nationalPart(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (/^[17]/.test(digits)) return digits.slice(1);
  const two = /^(2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/.test(digits);
  return digits.slice(two ? 2 : 3);
}

export function passwordProblem(password: string, owner: PasswordOwner = {}): PasswordProblem | null {
  if (password.length < MIN_PASSWORD_LENGTH) return 'too_short';
  // Longer than this is cut off by the password hash.
  if (password.length > 72) return 'too_long';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || EXTRA_PASSWORDS.has(lower)) return 'too_common';
  if (lower.includes('askalert')) return 'too_personal';
  const name = (owner.email ?? '').split('@')[0]!.toLowerCase();
  // A one or two letter name would refuse almost anything.
  if (name.length >= 3 && lower.includes(name)) return 'too_personal';
  const number = owner.phone ? nationalPart(owner.phone) : '';
  if (number.length >= 6 && lower.replace(/[\s().-]/g, '').includes(number)) return 'too_personal';
  return null;
}
