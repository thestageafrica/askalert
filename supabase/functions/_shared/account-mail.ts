/** The three account emails, in the shared branded layout. Says nothing about who on failure. */
import { renderEmail, type RenderEmailInput } from './auth-email/email.ts';

export type AccountMailKind = 'number_removed' | 'email_code' | 'password_changed' | 'password_reset' | 'two_factor_on' | 'two_factor_off' | 'recovery_used' | 'two_factor_reset_waiting' | 'login_code' | 'new_device' | 'signin_blocked' | 'staff_invite' | 'prize_winner';

export type AccountMailData = { code?: string; link?: string; device?: string; hours?: number };

const SITE = 'https://www.askalert.com';

const COPY: Record<AccountMailKind, (data: AccountMailData) => Omit<RenderEmailInput, 'logoUrl' | 'label'>> = {
  number_removed: () => ({
    subject: 'Your WhatsApp number was removed',
    heading: 'Your WhatsApp number was removed',
    intro: 'The WhatsApp number on your AskAlert account was removed. Your requests stay on your account. If this was not you, reset your password now.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'You can add a number again from your account.',
  }),
  email_code: (data) => ({
    subject: 'Your AskAlert code',
    heading: `Your code is ${data.code ?? ''}`,
    intro: 'Enter this code in AskAlert to confirm the change. It works once and expires in 10 minutes.',
    button: { label: 'Open AskAlert', absoluteUrl: `${SITE}/app/account/` },
    footnote: 'If you did not ask for this, you can ignore it.',
  }),
  password_changed: () => ({
    subject: 'Your AskAlert password was changed',
    heading: 'Your AskAlert password was changed',
    intro: 'Your AskAlert password was changed. If this was not you, reset it now.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'Other devices have been signed out.',
  }),
  two_factor_on: () => ({
    subject: 'Two-factor authentication was turned on',
    heading: 'Two-factor authentication is on',
    intro: 'Two-factor authentication was turned on for your AskAlert account. If this was not you, reset your password now.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'You will need your authenticator app when you sign in.',
  }),
  two_factor_off: () => ({
    subject: 'Two-factor authentication was turned off',
    heading: 'Two-factor authentication is off',
    intro: 'Two-factor authentication was turned off for your AskAlert account. If this was not you, reset your password now.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'You can turn it on again from your account.',
  }),
  recovery_used: () => ({
    subject: 'A recovery code was used on your account',
    heading: 'A recovery code was used',
    intro: 'One of your AskAlert recovery codes was used. It cannot be used again. If this was not you, reset your password now.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'You can create new codes on your Security page.',
  }),
  two_factor_reset_waiting: (data) => ({
    subject: 'Your two-factor authentication will be reset',
    heading: 'A two-factor reset is waiting',
    intro: 'AskAlert staff started a reset of two-factor authentication on your account. It takes effect the next time you sign in, at least 24 hours from now. If you did not ask for this, cancel it.',
    button: { label: 'Cancel the reset', absoluteUrl: data.link ?? `${SITE}/app/account/security/` },
    footnote: 'If you asked for it, you do not need to do anything.',
  }),
  login_code: (data) => ({
    subject: 'Your AskAlert sign-in code',
    heading: `Your code is ${data.code ?? ''}`,
    intro: 'Enter this code to finish signing in. It works once and expires in 10 minutes.',
    button: { label: 'Open AskAlert', absoluteUrl: `${SITE}/app/` },
    footnote: 'If you did not try to sign in, someone has your password. Change it now.',
  }),
  new_device: (data) => ({
    subject: 'New sign-in to your AskAlert account',
    heading: 'New sign-in',
    intro: `Your account was signed in from a new device: ${data.device ?? 'unknown'}. If this was not you, reset your password now.`,
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'You can remove remembered devices on your Security page.',
  }),
  signin_blocked: () => ({
    subject: 'A sign-in to your AskAlert account was blocked',
    heading: 'Sign-in blocked',
    intro: 'A WhatsApp sign-in was started and you blocked it. Nobody was signed in. If you did not start it, reset your password.',
    button: { label: 'Reset password', absoluteUrl: `${SITE}/auth/forgot-password/` },
    footnote: 'AskAlert will never ask you to send a code somebody else gave you.',
  }),
  staff_invite: (data) => ({
    subject: 'You are invited to AskAlert admin',
    heading: 'You are invited to AskAlert admin',
    intro: `Use the button below to set your password, then set up two-factor authentication. The link works once and expires in ${data.hours ?? 48} hours. For the person who invited you: Add this email to the Cloudflare Access policy for admin.askalert.com before they sign in.`,
    button: { label: 'Set up your account', absoluteUrl: data.link ?? 'https://admin.askalert.com/' },
    footnote: 'If you were not expecting this, you can ignore it.',
  }),
  prize_winner: () => ({
    subject: 'Your ticket was drawn',
    heading: 'Your ticket was drawn',
    intro: 'A ticket of yours was drawn in the AskAlert Prize Draw. Open Plug Track in the app to confirm. If you do not confirm in time, the prize goes to the next ticket.',
    button: { label: 'Open Plug Track', absoluteUrl: `${SITE}/app/plug/` },
    footnote: 'We never ask you to pay for a prize, or to send a password or a code.',
  }),
  password_reset: (data) => ({
    subject: 'Set a new AskAlert password',
    heading: 'Set a new password',
    intro: 'Use the button below to choose a new password. The link works once and expires in 30 minutes.',
    button: { label: 'Set new password', absoluteUrl: data.link ?? `${SITE}/auth/forgot-password/` },
    footnote: 'If you did not ask for this, you can ignore it. Your password has not changed.',
  }),
};

export function renderAccountMail(kind: AccountMailKind, data: AccountMailData, logoUrl: string) {
  return renderEmail({ ...COPY[kind](data), label: kind === 'staff_invite' ? 'Staff invitation' : 'Your account', logoUrl });
}
