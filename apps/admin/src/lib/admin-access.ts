/** Whether the admin app may open for this browser. Nothing may load before the second step is known. */
export type AccessInput = { ready: boolean; configured: boolean; user: boolean; role: boolean; mfaChecked: boolean; mfaRequired: boolean; mfaVerified: boolean };

export function adminAccess(a: AccessInput): 'wait' | 'sign_in' | 'second_step' | 'open' {
  if (!a.ready) return 'wait';
  // Without Supabase (local work) there is no session to check.
  if (!a.configured) return 'open';
  if (!a.user || !a.role) return 'sign_in';
  // The database refuses every read until the second step is passed, so an answer that is still on its way is not a yes.
  if (!a.mfaChecked) return 'wait';
  return a.mfaRequired && !a.mfaVerified ? 'second_step' : 'open';
}
