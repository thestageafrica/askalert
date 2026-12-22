/**
 * What another browser tab's sign-in or sign-out means for this tab. The auth library shares the session between tabs; without
 * this, a tab keeps showing the pages of the account it loaded with while its session has already become someone else's.
 * Pure, so it can be tested without a browser.
 */
export type CrossTabChange = 'other_account' | 'signed_out' | null;

export function crossTabChange(input: {
  event: string;
  previousUserId: string | null;
  nextUserId: string | null;
  /** True while this tab itself is signing in or out. */
  localAction: boolean;
}): CrossTabChange {
  const { event, previousUserId, nextUserId, localAction } = input;
  if (localAction || !previousUserId) return null;
  if (event === 'SIGNED_OUT' || !nextUserId) return event === 'SIGNED_OUT' ? 'signed_out' : null;
  if (nextUserId !== previousUserId && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED')) {
    return 'other_account';
  }
  return null;
}

export const CROSS_TAB_MESSAGE: Record<Exclude<CrossTabChange, null>, string> = {
  other_account: 'You signed in as someone else in another tab. Reload to continue.',
  // The auth library reports an expired session and a sign-out in another tab with the same event, so the words fit both.
  signed_out: 'You were signed out. Reload to sign in again.',
};
