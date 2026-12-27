/** The three account emails, in the shared branded layout. Says nothing about who on failure. */
import { renderEmail, type RenderEmailInput } from './auth-email/email.ts';

export type AccountMailKind = 'number_removed' | 'email_code' | 'password_changed' | 'password_reset';

export type AccountMailData = { code?: string; link?: string };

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
  password_reset: (data) => ({
    subject: 'Set a new AskAlert password',
    heading: 'Set a new password',
    intro: 'Use the button below to choose a new password. The link works once and expires in 30 minutes.',
    button: { label: 'Set new password', absoluteUrl: data.link ?? `${SITE}/auth/forgot-password/` },
    footnote: 'If you did not ask for this, you can ignore it. Your password has not changed.',
  }),
};

export function renderAccountMail(kind: AccountMailKind, data: AccountMailData, logoUrl: string) {
  return renderEmail({ ...COPY[kind](data), label: 'Your account', logoUrl });
}
