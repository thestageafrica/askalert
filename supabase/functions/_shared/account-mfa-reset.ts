/** A lost authenticator: asked for by a super admin, done after a day, cancellable. No platform imports. */
import type { Reply } from './account-security.ts';

export type ResetDeps = {
  /** The database checks that the actor is a super admin, the reasons, and that nothing is already waiting. */
  request: (actor: string, account: string, reason: string, note: string, cancelHash: string) => Promise<{ ok: boolean; reason?: string; id?: string; kind?: string; email?: string }>;
  skip: (actor: string, id: string) => Promise<{ ok: boolean; reason?: string }>;
  takeDue: (userId: string) => Promise<boolean>;
  removeFactors: (userId: string) => Promise<boolean>;
  mail: (to: string, kind: 'two_factor_reset_waiting', data: { link: string }) => Promise<boolean>;
  whatsappNotice: (userId: string) => Promise<void>;
  newToken: () => string;
  hash: (value: string) => Promise<string>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestReset(deps: ResetDeps, actor: string, account: string, reason: string, note: string): Promise<Reply> {
  if (!UUID.test(account)) return { ok: false, code: 'no_account' };
  const token = deps.newToken();
  const made = await deps.request(actor, account, reason, note, await deps.hash(token));
  if (!made.ok || !made.email) return { ok: false, code: made.reason ?? 'failed' };
  await deps.mail(made.email, 'two_factor_reset_waiting', { link: `https://www.askalert.com/auth/cancel-reset/?token=${token}` });
  if (made.kind === 'user') await deps.whatsappNotice(account);
  return { ok: true };
}

export async function skipDelay(deps: ResetDeps, actor: string, id: string): Promise<Reply> {
  if (!UUID.test(id)) return { ok: false, code: 'not_waiting' };
  const done = await deps.skip(actor, id);
  return done.ok ? { ok: true } : { ok: false, code: done.reason ?? 'failed' };
}

/** Run when the person signs in: a reset whose wait is over removes the authenticator. */
export async function applyDueReset(deps: ResetDeps, userId: string): Promise<boolean> {
  return (await deps.takeDue(userId)) && deps.removeFactors(userId);
}
