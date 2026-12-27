import { tokenClaims, usedPassword } from '../../../../../supabase/functions/_shared/second-step';

type SessionLike = { access_token: string; user: { factors?: { status: string }[] } } | null;

/**
 * Whether to ask the server if a second step is still owed: the account has an authenticator, or this session was
 * opened with a password. The server has the answer.
 */
export function secondStepOwed(session: SessionLike): boolean {
  if (!session) return false;
  const claims = tokenClaims(session.access_token);
  if (claims.aal === 'aal2') return false;
  return Boolean(session.user.factors?.some((factor) => factor.status === 'verified')) || usedPassword(claims);
}
