/** Two-factor in the browser. The server checks every code; the browser only holds the new session it gives back. */
import { accountSecurity, deviceId, securityMessage, type SecurityReply } from './account-security';
import { authClient } from './supabase-auth';

type Verified = SecurityReply & { session?: { access_token: string; refresh_token: string }; recovery_codes?: string[] };

export type Enrolment = { qr: string; secret: string };

export async function twoFactorState(): Promise<{ on: boolean; needsCode: boolean } | null> {
  const client = authClient();
  if (!client) return null;
  const factors = await client.auth.mfa.listFactors();
  if (factors.error) return null;
  const on = factors.data.totp.some((factor) => factor.status === 'verified');
  if (!on) return { on, needsCode: false };
  const level = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  return { on, needsCode: level.data?.currentLevel !== 'aal2' };
}

/** The setup key and its picture. An unfinished earlier attempt is dropped first. */
export async function startEnrolment(): Promise<Enrolment | null> {
  const client = authClient();
  if (!client) return null;
  const listed = await client.auth.mfa.listFactors();
  for (const factor of listed.data?.all ?? []) {
    if (factor.status !== 'verified') await client.auth.mfa.unenroll({ factorId: factor.id });
  }
  const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'AskAlert' });
  return error || !data ? null : { qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function verifyCode(code: string, action: 'mfa_verify' | 'recovery_new' = 'mfa_verify'): Promise<Verified> {
  const reply = (await accountSecurity(action, { code: code.trim() })) as Verified;
  if (reply.ok && reply.session) await authClient()?.auth.setSession(reply.session);
  return reply;
}

/** The downloaded file holds the codes and nothing about whose they are. */
export const recoveryFileText = (codes: string[]): string => `AskAlert recovery codes. Each works once.\n\n${codes.join('\n')}\n`;

/** The second step at sign-in: the app's code, a recovery code, or the emailed one. */
export async function passSecondStep(action: 'mfa_verify' | 'recovery_verify' | 'code_verify', code: string, remember: boolean): Promise<SecurityReply> {
  const reply = (await accountSecurity(action, { code: code.trim(), device: deviceId(), remember })) as Verified;
  if (reply.ok && reply.session) await authClient()?.auth.setSession(reply.session);
  return reply;
}

export async function turnOffTwoFactor(given: { password: string; email_code: string; totp: string }): Promise<SecurityReply> {
  const reply = await accountSecurity('mfa_off', given);
  if (reply.ok) await authClient()?.auth.refreshSession();
  return reply;
}

export { securityMessage };
