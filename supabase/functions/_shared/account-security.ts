/**
 * What a signed-in person can do to their own account's security. No imports of the platform, so the rules can be
 * tested; account-security/index.ts supplies the calls.
 */

export type Throttle = { status: 'ok'; delay_ms?: number } | { status: 'locked' } | { status: 'captcha' };

export type Reply = { ok: boolean; code?: string; has_password?: boolean; second_step_ok?: boolean; reset?: boolean; need?: string | null; devices?: unknown; status?: string; whatsapp?: boolean; need_code?: boolean };

export type AccountUser = { id: string; email: string };

export type RemoveNumberDeps = {
  hasPassword: (userId: string) => Promise<boolean>;
  issueCode: (userId: string, code: string) => Promise<boolean>;
  removeNumber: (userId: string) => Promise<{ ok: boolean; reason?: string }>;
  clearPhoneMetadata: (userId: string) => Promise<void>;
  mail: (to: string, kind: 'number_removed' | 'email_code', data?: { code?: string }) => Promise<boolean>;
  newCode: () => string;
};

export async function emailCode(deps: RemoveNumberDeps, user: AccountUser): Promise<Reply> {
  if (await deps.hasPassword(user.id)) return { ok: false, code: 'use_password' };
  const code = deps.newCode();
  if (!(await deps.issueCode(user.id, code))) return { ok: false, code: 'wait' };
  return (await deps.mail(user.email, 'email_code', { code })) ? { ok: true } : { ok: false, code: 'email_failed' };
}

/** `check` is the fresh proof: password or emailed code, and the two-factor code where it is on. */
export async function removeNumber(deps: RemoveNumberDeps, user: AccountUser, check: () => Promise<Reply>): Promise<Reply> {
  const checked = await check();
  if (!checked.ok) return { ok: false, code: checked.code };
  const result = await deps.removeNumber(user.id);
  if (!result.ok) return { ok: false, code: result.reason ?? 'failed' };
  await deps.clearPhoneMetadata(user.id);
  await deps.mail(user.email, 'number_removed');
  return { ok: true };
}
