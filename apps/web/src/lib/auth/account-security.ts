/** Calls to the account-security function. The function checks who is calling; nothing here is trusted. */
import { authClient } from './supabase-auth';

export type SecurityReply = { ok: boolean; code?: string; has_password?: boolean; second_step_ok?: boolean; reset?: boolean; need?: 'totp' | 'code' | 'frozen' | 'account' | null; need_code?: boolean; devices?: unknown; status?: string; login?: string; attempt?: string; session?: { access_token: string; refresh_token: string }; whatsapp?: boolean };

export async function changePassword(current: string, password: string, totp = ''): Promise<SecurityReply> {
  const reply = (await accountSecurity('change_password', { current, password, totp })) as SecurityReply & {
    session?: { access_token: string; refresh_token: string };
  };
  // The old session ended with the others; this one replaces it on this device.
  if (reply.ok && reply.session) await authClient()?.auth.setSession(reply.session);
  return reply;
}

export async function accountSecurity(action: string, fields: Record<string, string | boolean> = {}): Promise<SecurityReply> {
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
  wrong_email_code: 'That emailed code is not right, or it has expired.',
  no_authenticator: 'Two-factor is not set up. Start again.',
  second_step_required: 'Enter your two-factor code first.',
  bad_link: 'That request has expired. Start again.',
  too_many_sends: 'You have had three codes. Wait 10 minutes, then try again.',
  wrong_recovery_code: 'That recovery code is not right, or it has been used.',
  locked: 'Too many tries. Wait a while, then try again.',
  blocked: 'We cannot do this right now. If this looks wrong, write to us on the Contact page.',
  active_booking: 'You have a paid booking that is not finished. You can remove the number after it is done.',
  no_number: 'There is no WhatsApp number on this account.',
  wait: 'We just sent a code. Wait a minute before asking for another.',
  email_failed: 'We could not send the email. Try again.',
  no_password: 'This account has no password yet. Use "Forgot password?" on the sign-in screen to set one.',
  too_short: 'Use at least 10 characters.',
  too_long: 'Use 72 characters or fewer.',
  too_common: 'That password is too common. Choose another.',
  too_personal: 'Do not use AskAlert, your email name or your phone number in your password.',
  same: 'Choose a password different from your current one.',
};

export function securityMessage(code: string | undefined): string {
  return MESSAGES[code ?? ''] ?? 'That did not work. Try again.';
}

export const SIGN_IN_FAILED = 'That did not work. Check your details and try again.';
export const SIGN_IN_LOCKED = 'Too many tries. Wait a while, then try again. On a shared network it can take up to an hour.';

export const SIGN_IN_BLOCKED = 'We cannot sign you in right now. If this looks wrong, write to us on the Contact page.';

const DEVICE_KEY = 'askalert.auth.device';

/** A random id for this browser, only so that guessing from one device can be slowed. */
export function deviceId(): string {
  try {
    const known = window.localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const made = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, made);
    return made;
  } catch {
    return '';
  }
}

const SIGNALS_KEY = 'askalert.auth.signals';

/** What the browser says about itself, once a day for each sign-in. No fingerprinting: language, time zone and a rough screen size. */
export function dailySignals(sessionId: string): Record<string, string | boolean> {
  try {
    const mark = `${new Date().toISOString().slice(0, 10)}:${sessionId.slice(-8)}`;
    if (window.localStorage.getItem(SIGNALS_KEY) === mark) return {};
    window.localStorage.setItem(SIGNALS_KEY, mark);
    const wide = Math.min(window.screen.width, window.screen.height);
    return { signals: true, lang: navigator.language ?? '', zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '', screen: wide < 600 ? 'small' : wide < 1000 ? 'medium' : 'large' };
  } catch {
    return {};
  }
}

export async function signInByIdentifier(identifier: string, password: string, captchaToken?: string): Promise<{ error: string | null }> {
  const client = authClient();
  if (!client) return { error: SIGN_IN_FAILED };
  const { data, error } = await client.functions.invoke('auth-sign-in', {
    body: { identifier, password, captcha_token: captchaToken ?? '', device: deviceId() },
  });
  const reply = data as { ok?: boolean; code?: string; session?: { access_token: string; refresh_token: string } } | null;
  if (error || !reply?.ok || !reply.session) return { error: reply?.code === 'locked' ? SIGN_IN_LOCKED : reply?.code === 'blocked' ? SIGN_IN_BLOCKED : SIGN_IN_FAILED };
  const set = await client.auth.setSession(reply.session);
  return { error: set.error ? SIGN_IN_FAILED : null };
}

export const FORGOT_ANSWER = 'If an account matches, we sent instructions.';

export async function recovery(action: 'forgot' | 'reset' | 'cancel_reset' | 'wa_start' | 'wa_check' | 'wa_reset', fields: Record<string, string>): Promise<SecurityReply> {
  const client = authClient();
  if (!client) return { ok: false, code: 'failed' };
  const { data, error } = await client.functions.invoke('auth-recovery', { body: { action, device: deviceId(), ...fields } });
  return error || !data ? { ok: false, code: 'failed' } : (data as SecurityReply);
}
