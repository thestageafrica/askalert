/**
 * Carries a typed email from sign-up to sign-in or password reset so the field starts filled. It lives in this tab's memory
 * only: never in the address, localStorage or sessionStorage.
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
