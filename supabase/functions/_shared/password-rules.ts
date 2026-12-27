import { COMMON_PASSWORDS } from './common-passwords.ts';

export const MIN_PASSWORD_LENGTH = 10;

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common';

export function passwordProblem(password: string): PasswordProblem | null {
  if (password.length < MIN_PASSWORD_LENGTH) return 'too_short';
  // Longer than this is cut off by the password hash.
  if (password.length > 72) return 'too_long';
  return COMMON_PASSWORDS.has(password.toLowerCase()) ? 'too_common' : null;
}
