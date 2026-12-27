/** Changing, and setting a forgotten, password. No platform imports, so it can be tested. */
import type { AccountUser, Reply, Throttle } from './account-security.ts';
import type { Session } from './account-signin.ts';
import { passwordProblem, type PasswordOwner } from './password-rules.ts';

export type PasswordDeps = {
  hasPassword: (userId: string) => Promise<boolean>;
  owner: (userId: string) => Promise<PasswordOwner>;
  checkPassword: (email: string, password: string) => Promise<boolean>;
  throttleBegin: (key: string) => Promise<Throttle>;
  throttleSuccess: (key: string) => Promise<void>;
  setPassword: (userId: string, password: string) => Promise<boolean>;
  passwordSession: (email: string, password: string) => Promise<Session | null>;
  /** Marks the session made here as through the second step: the person was, a moment ago. */
  grant: (userId: string, accessToken: string) => Promise<void>;
  /** Ends sessions of the account that the token belongs to: all the others, or every one. */
  signOut: (accessToken: string, scope: 'others' | 'global') => Promise<void>;
  mail: (to: string, kind: 'password_changed') => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
};

export type ChangeReply = Reply & { session?: Session };

export async function changePassword(deps: PasswordDeps, user: AccountUser, current: string, next: string): Promise<ChangeReply> {
  const key = `password:${user.id}`;
  const gate = await deps.throttleBegin(key);
  if (gate.status !== 'ok') return { ok: false, code: 'locked' };
  await deps.sleep(gate.delay_ms ?? 0);
  if (!(await deps.hasPassword(user.id))) return { ok: false, code: 'no_password' };
  if (!(await deps.checkPassword(user.email, current))) return { ok: false, code: 'wrong_password' };
  await deps.throttleSuccess(key);
  const problem = next === current ? 'same' : passwordProblem(next, { ...(await deps.owner(user.id)), email: user.email });
  if (problem) return { ok: false, code: problem };
  if (!(await deps.setPassword(user.id, next))) return { ok: false, code: 'failed' };
  // This device gets a fresh session and every other one is ended.
  const session = await deps.passwordSession(user.email, next);
  if (session) {
    await deps.grant(user.id, session.access_token);
    await deps.signOut(session.access_token, 'others');
  }
  await deps.mail(user.email, 'password_changed');
  return session ? { ok: true, session } : { ok: true };
}
