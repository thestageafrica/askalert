/**
 * Carries a typed email between auth screens. It lives in this tab's memory only: never in the address, localStorage or
 * sessionStorage. A reload or a direct visit therefore starts empty.
 */
let pending = '';

export function handOffEmail(email: string): void {
  pending = email;
}

export function handedOffEmail(): string {
  return pending;
}

export function clearHandedOffEmail(): void {
  pending = '';
}

export type CheckEmailState = { email: string; kind: 'signup' | 'magiclink' | 'recovery'; next?: string };

let checkEmail: CheckEmailState | null = null;

/** Keeps what the "Check your email" page needs and returns its address, which carries nothing. */
export function checkEmailRoute(state: CheckEmailState): string {
  checkEmail = state;
  return '/auth/check-email/';
}

export function readCheckEmail(): CheckEmailState | null {
  return checkEmail;
}
