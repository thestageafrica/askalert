/** Calls to the account-security function. The function checks who is calling; nothing here is trusted. */
import { authClient } from './supabase-auth';

export type SecurityReply = { ok: boolean; code?: string; has_password?: boolean };

export async function accountSecurity(action: string, fields: Record<string, string> = {}): Promise<SecurityReply> {
  const client = authClient();
  if (!client) return { ok: false, code: 'failed' };
  const { data, error } = await client.functions.invoke('account-security', { body: { action, ...fields } });
  return error || !data ? { ok: false, code: 'failed' } : (data as SecurityReply);
}

/** Last four digits only. */
export function lastFour(phone: string | null | undefined): string {
  return `•••• ${(phone ?? '').slice(-4)}`;
}

/** joy.ade@example.com -> j•••••@example.com */
export function maskEmail(email: string | null | undefined): string {
  const [name, domain] = (email ?? '').split('@');
  return name && domain ? `${name[0]}•••••@${domain}` : 'your account';
}

const MESSAGES: Record<string, string> = {
  wrong_password: 'That password is not right.',
  wrong_code: 'That code is not right, or it has expired.',
  locked: 'Too many tries. Wait 15 minutes, then try again.',
  active_booking: 'You have a paid booking that is not finished. You can remove the number after it is done.',
  no_number: 'There is no WhatsApp number on this account.',
  wait: 'We just sent a code. Wait a minute before asking for another.',
  email_failed: 'We could not send the email. Try again.',
};

export function securityMessage(code: string | undefined): string {
  return MESSAGES[code ?? ''] ?? 'That did not work. Try again.';
}
