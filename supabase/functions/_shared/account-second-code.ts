/**
 * The second step for an account with no authenticator: six digits by email (WhatsApp is the LOGIN flow).
 * No platform imports.
 */
import type { AccountUser, Reply } from './account-security.ts';

export type CodeDeps = {
  issue: (userId: string, code: string) => Promise<boolean>;
  consume: (userId: string, code: string) => Promise<boolean>;
  throttleBegin: (key: string) => Promise<boolean>;
  throttleSuccess: (key: string) => Promise<void>;
  mail: (to: string, kind: 'login_code', data: { code?: string }) => Promise<boolean>;
  newCode: () => string;
};

export async function sendLoginCode(deps: CodeDeps, user: AccountUser): Promise<Reply> {
  const code = deps.newCode();
  if (!(await deps.issue(user.id, code))) return { ok: false, code: 'too_many_sends' };
  return (await deps.mail(user.email, 'login_code', { code })) ? { ok: true } : { ok: false, code: 'email_failed' };
}

export async function checkLoginCode(deps: CodeDeps, user: AccountUser, code: string): Promise<Reply> {
  const key = `code:${user.id}`;
  if (!(await deps.throttleBegin(key))) return { ok: false, code: 'locked' };
  if (!/^\d{6}$/.test(code) || !(await deps.consume(user.id, code))) return { ok: false, code: 'wrong_code' };
  await deps.throttleSuccess(key);
  return { ok: true };
}
