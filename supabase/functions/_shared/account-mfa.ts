/** Two-factor: the second step, and turning it off. No platform imports, so the rules can be tested. */
import type { AccountUser, Reply } from './account-security.ts';
import type { Session } from './account-signin.ts';

export type MfaNotice = 'two_factor_on' | 'two_factor_off';

export type MfaDeps = {
  /** Five wrong codes lock for a quarter of an hour. */
  throttleBegin: (key: string) => Promise<boolean>;
  throttleSuccess: (key: string) => Promise<void>;
  /** Asks the platform to check the code. Null when it is wrong; otherwise the session, now aal2. */
  verifyCode: (factorId: string, code: string) => Promise<Session | null>;
  hasPassword: (userId: string) => Promise<boolean>;
  checkPassword: (email: string, password: string) => Promise<boolean>;
  consumeEmailCode: (userId: string, code: string) => Promise<boolean>;
  removeFactors: (userId: string) => Promise<boolean>;
  mail: (to: string, kind: MfaNotice) => Promise<boolean>;
  whatsappNotice: (userId: string, on: boolean) => Promise<void>;
};

export type MfaReply = Reply & { session?: Session };

export type Factors = { verified: string | null; pending: string | null };

const CODE = /^\d{6}$/;

async function checkTotp(deps: MfaDeps, userId: string, factorId: string, code: string): Promise<{ session: Session } | { refused: string }> {
  const key = `mfa:${userId}`;
  if (!(await deps.throttleBegin(key))) return { refused: 'locked' };
  const session = CODE.test(code) ? await deps.verifyCode(factorId, code) : null;
  if (!session) return { refused: 'wrong_code' };
  await deps.throttleSuccess(key);
  return { session };
}

/** The code at sign-in, or the first code of a new authenticator, which turns two-factor on. */
export async function verifySecondStep(deps: MfaDeps, user: AccountUser, factors: Factors, code: string): Promise<MfaReply> {
  const factorId = factors.verified ?? factors.pending;
  if (!factorId) return { ok: false, code: 'no_authenticator' };
  const result = await checkTotp(deps, user.id, factorId, code);
  if ('refused' in result) return { ok: false, code: result.refused };
  if (!factors.verified) {
    await deps.mail(user.email, 'two_factor_on');
    await deps.whatsappNotice(user.id, true);
  }
  return { ok: true, session: result.session };
}

/**
 * The password again, or an emailed code for an account that has none, and where two-factor is on a current code.
 * Used before anything that moves money or changes how the person is reached.
 */
export async function freshCheck(
  deps: MfaDeps,
  user: AccountUser,
  factorId: string | null,
  given: { password: string; emailCode: string; totp: string },
): Promise<MfaReply> {
  const key = `confirm:${user.id}`;
  if (!(await deps.throttleBegin(key))) return { ok: false, code: 'locked' };
  if (await deps.hasPassword(user.id)) {
    if (!given.password || !(await deps.checkPassword(user.email, given.password))) return { ok: false, code: 'wrong_password' };
  } else if (!given.emailCode || !(await deps.consumeEmailCode(user.id, given.emailCode))) {
    return { ok: false, code: 'wrong_email_code' };
  }
  await deps.throttleSuccess(key);
  if (!factorId) return { ok: true };
  const result = await checkTotp(deps, user.id, factorId, given.totp);
  return 'refused' in result ? { ok: false, code: result.refused } : { ok: true, session: result.session };
}

export async function turnOff(deps: MfaDeps, user: AccountUser, factorId: string | null, given: { password: string; emailCode: string; totp: string }): Promise<MfaReply> {
  if (!factorId) return { ok: false, code: 'no_authenticator' };
  const checked = await freshCheck(deps, user, factorId, given);
  if (!checked.ok) return checked;
  if (!(await deps.removeFactors(user.id))) return { ok: false, code: 'failed' };
  await deps.mail(user.email, 'two_factor_off');
  await deps.whatsappNotice(user.id, false);
  return { ok: true };
}
