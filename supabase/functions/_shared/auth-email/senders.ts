/**
 * Who an email comes from. Sign-in mail (Supabase Auth hook) keeps EMAIL_FROM, an auth@ address, and nothing else may
 * use it. Everything else uses the notifications sender. If it is not set, mail is not sent (never falls back to auth@).
 */
export type SenderEnv = { get(name: string): string | undefined };

export type NotificationSender = { from: string; replyTo: string; supportEmail: string };

export const SENDER_SECRETS = {
  auth: 'EMAIL_FROM',
  notifications: 'EMAIL_NOTIFICATIONS_FROM',
  replyTo: 'EMAIL_REPLY_TO',
  support: 'SUPPORT_EMAIL',
} as const;

const ADDRESS = /<?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?\s*$/;

export function addressOf(value: string): string | null {
  const match = value.trim().match(ADDRESS);
  return match ? match[1]!.toLowerCase() : null;
}

export function resolveNotificationSender(env: SenderEnv): NotificationSender | null {
  const from = (env.get(SENDER_SECRETS.notifications) ?? '').trim();
  const fromAddress = addressOf(from);
  if (!fromAddress) return null;
  const authAddress = addressOf(env.get(SENDER_SECRETS.auth) ?? '');
  // The sign-in address is never used for notices.
  if (authAddress && authAddress === fromAddress) return null;
  const replyTo = addressOf(env.get(SENDER_SECRETS.replyTo) ?? '') ?? addressOf(env.get(SENDER_SECRETS.support) ?? '');
  const support = addressOf(env.get(SENDER_SECRETS.support) ?? '') ?? replyTo;
  if (!replyTo || !support) return null;
  return { from, replyTo, supportEmail: support };
}
