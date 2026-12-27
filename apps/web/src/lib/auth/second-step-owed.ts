import { tokenClaims } from '../../../../../supabase/functions/_shared/second-step';

type SessionLike = { access_token: string; user: { factors?: { status: string }[] } } | null;

/** The account has an authenticator and this session has not used it. */
export function secondStepOwed(session: SessionLike): boolean {
  if (!session?.user.factors?.some((factor) => factor.status === 'verified')) return false;
  return tokenClaims(session.access_token).aal !== 'aal2';
}
