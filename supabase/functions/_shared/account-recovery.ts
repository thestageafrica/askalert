/**
 * Forgotten passwords. The answer to "forgot" is the same, and given before any account is looked for, so
 * neither its words nor its timing says whether an account exists. No platform imports, so it can be tested.
 */
import type { Reply, Throttle } from './account-security.ts';
import { readIdentifier, type Session } from './account-signin.ts';
import { passwordProblem, type PasswordOwner } from './password-rules.ts';

export type RecoveryDeps = {
  verifyCaptcha: (token: string) => Promise<boolean>;
  throttleBegin: (keys: string[], captchaOk: boolean) => Promise<Throttle>;
  emailForPhone: (phone: string) => Promise<string | null>;
  newToken: () => string;
  /** False when no account has this email. */
  issueLink: (email: string, token: string) => Promise<boolean>;
  /** Whose link this is, without using it. Null when it is no good. */
  linkOwner: (token: string) => Promise<PasswordOwner | null>;
  consumeLink: (token: string) => Promise<{ id: string; email: string } | null>;
  setPassword: (userId: string, password: string) => Promise<boolean>;
  passwordSession: (email: string, password: string) => Promise<Session | null>;
  signOut: (accessToken: string, scope: 'others' | 'global') => Promise<void>;
  mail: (to: string, kind: 'password_reset' | 'password_changed', data?: { link?: string }) => Promise<boolean>;
  /** Runs work after the answer has gone out. */
  later: (work: Promise<void>) => void;
};

export type ForgotInput = { identifier: string; captchaToken: string; device: string; ip: string };

const SITE = 'https://www.askalert.com';

async function sendLink(deps: RecoveryDeps, identifier: string): Promise<void> {
  const who = readIdentifier(identifier);
  const email = who.kind === 'email' ? who.value : who.kind === 'phone' ? await deps.emailForPhone(who.value) : null;
  if (!email) return;
  const token = deps.newToken();
  if (!(await deps.issueLink(email, token))) return;
  // Recovery over WhatsApp (task C) goes here: choose the channel before sending.
  await deps.mail(email, 'password_reset', { link: `${SITE}/auth/reset-password/?token=${encodeURIComponent(token)}` });
}

export async function forgotPassword(deps: RecoveryDeps, input: ForgotInput): Promise<Reply> {
  const who = readIdentifier(input.identifier);
  const captchaOk = input.captchaToken ? await deps.verifyCaptcha(input.captchaToken) : false;
  // Every request counts, found or not, so one inbox cannot be flooded.
  const gate = await deps.throttleBegin([`forgot:${who.value}`, `forgot-dev:${input.device || 'none'}`, `forgot-ip:${input.ip || 'none'}`], captchaOk);
  if (gate.status === 'locked') return { ok: false, code: 'locked' };
  if (gate.status === 'captcha') return { ok: false, code: 'captcha_required' };
  deps.later(sendLink(deps, input.identifier).catch(() => undefined));
  return { ok: true };
}

export async function resetPassword(deps: RecoveryDeps, token: string, password: string): Promise<Reply> {
  // Checked first, so a refused password does not use up the link.
  const problem = passwordProblem(password);
  if (problem) return { ok: false, code: problem };
  const owner = token ? await deps.linkOwner(token) : null;
  if (!owner) return { ok: false, code: 'bad_link' };
  const personal = passwordProblem(password, owner);
  if (personal) return { ok: false, code: personal };
  const account = token ? await deps.consumeLink(token) : null;
  if (!account) return { ok: false, code: 'bad_link' };
  if (!(await deps.setPassword(account.id, password))) return { ok: false, code: 'failed' };
  // Signing in once gives the handle needed to end every session, this new one included.
  const session = await deps.passwordSession(account.email, password);
  if (session) await deps.signOut(session.access_token, 'global');
  await deps.mail(account.email, 'password_changed');
  return { ok: true };
}
