/**
 * What a signed-in person can do to their own account's security. No imports of the platform, so the rules can be
 * tested; account-security/index.ts supplies the calls.
 */

export type Throttle = { status: 'ok'; delay_ms?: number } | { status: 'locked' } | { status: 'captcha' };

export type Reply = { ok: boolean; code?: string; has_password?: boolean; second_step_ok?: boolean; reset?: boolean };

export type AccountUser = { id: string; email: string };

export type RemoveNumberDeps = {
  hasPassword: (userId: string) => Promise<boolean>;
  checkPassword: (email: string, password: string) => Promise<boolean>;
  throttleBegin: (key: string) => Promise<Throttle>;
  throttleSuccess: (key: string) => Promise<void>;
  issueCode: (userId: string, code: string) => Promise<boolean>;
  consumeCode: (userId: string, code: string) => Promise<boolean>;
  removeNumber: (userId: string) => Promise<{ ok: boolean; reason?: string }>;
  clearPhoneMetadata: (userId: string) => Promise<void>;
  mail: (to: string, kind: 'number_removed' | 'email_code', data?: { code?: string }) => Promise<boolean>;
  newCode: () => string;
  sleep: (ms: number) => Promise<void>;
};

const LOCKED: Reply = { ok: false, code: 'locked' };

export async function emailCode(deps: RemoveNumberDeps, user: AccountUser): Promise<Reply> {
  if (await deps.hasPassword(user.id)) return { ok: false, code: 'use_password' };
  const code = deps.newCode();
  if (!(await deps.issueCode(user.id, code))) return { ok: false, code: 'wait' };
  return (await deps.mail(user.email, 'email_code', { code })) ? { ok: true } : { ok: false, code: 'email_failed' };
}

export async function removeNumber(deps: RemoveNumberDeps, user: AccountUser, password: string, code: string): Promise<Reply> {
  const key = `confirm:${user.id}`;
  const gate = await deps.throttleBegin(key);
  // A signed-in person is past the CAPTCHA question; the lock still applies.
  if (gate.status !== 'ok') return LOCKED;
  await deps.sleep(gate.delay_ms ?? 0);
  if (await deps.hasPassword(user.id)) {
    if (!password || !(await deps.checkPassword(user.email, password))) return { ok: false, code: 'wrong_password' };
  } else if (!code || !(await deps.consumeCode(user.id, code))) {
    return { ok: false, code: 'wrong_code' };
  }
  await deps.throttleSuccess(key);
  const result = await deps.removeNumber(user.id);
  if (!result.ok) return { ok: false, code: result.reason ?? 'failed' };
  await deps.clearPhoneMetadata(user.id);
  await deps.mail(user.email, 'number_removed');
  return { ok: true };
}
