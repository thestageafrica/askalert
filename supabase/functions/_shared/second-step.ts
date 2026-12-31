/**
 * What a signed-in request still owes. The token was already verified by auth.getUser, so its claims can be read;
 * the database decides, with the same rule it applies to every API request.
 */
export type FactorUser = { id: string; factors?: { id: string; status: string; factor_type?: string }[] | null };

export type Claims = { aal?: string; session_id?: string; amr?: { method?: string }[] };

export function tokenClaims(token: string): Claims {
  try {
    return JSON.parse(atob((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))) as Claims;
  } catch {
    return {};
  }
}

export const verifiedFactor = (user: FactorUser): string | null => user.factors?.find((f) => f.status === 'verified')?.id ?? null;

export const usedPassword = (claims: Claims): boolean => claims.amr?.some((entry) => entry.method === 'password') ?? false;

export type SecondStepState = { ok: boolean; need: 'totp' | 'code' | 'account' | null };

export type StateLookup = (userId: string, sessionId: string | null, aal: string, password: boolean) => Promise<SecondStepState>;

export function secondStepState(user: FactorUser, token: string, lookup: StateLookup): Promise<SecondStepState> {
  const claims = tokenClaims(token);
  return lookup(user.id, claims.session_id ?? null, claims.aal ?? '', usedPassword(claims));
}

export type StaffLookup = (userId: string, sessionId: string | null, aal: string) => Promise<boolean>;

/** For staff actions: the authenticator, or a recovery code, in this very session. */
export function staffStepOk(user: FactorUser, token: string, lookup: StaffLookup): Promise<boolean> {
  const claims = tokenClaims(token);
  return lookup(user.id, claims.session_id ?? null, claims.aal ?? '');
}
