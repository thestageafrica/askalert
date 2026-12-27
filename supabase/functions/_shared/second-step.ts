/**
 * Has this signed-in request passed two-factor? The token was already verified by auth.getUser, so its claims can
 * be read. An account with no authenticator has nothing to pass.
 */
export type FactorUser = { id: string; factors?: { id: string; status: string; factor_type?: string }[] | null };

export function tokenClaims(token: string): { aal?: string; session_id?: string } {
  try {
    return JSON.parse(atob((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))) as { aal?: string; session_id?: string };
  } catch {
    return {};
  }
}

export const verifiedFactor = (user: FactorUser): string | null => user.factors?.find((f) => f.status === 'verified')?.id ?? null;

export async function secondStepOk(user: FactorUser, token: string, passed: (userId: string, sessionId: string) => Promise<boolean>): Promise<boolean> {
  if (!verifiedFactor(user)) return true;
  const claims = tokenClaims(token);
  if (claims.aal === 'aal2') return true;
  return claims.session_id ? passed(user.id, claims.session_id) : false;
}

/** For staff actions: the session must actually have passed, so an account with no authenticator never passes. */
export async function staffStepOk(user: FactorUser, token: string, passed: (userId: string, sessionId: string) => Promise<boolean>): Promise<boolean> {
  const claims = tokenClaims(token);
  if (claims.aal === 'aal2') return true;
  return claims.session_id ? passed(user.id, claims.session_id) : false;
}
