import { isWithinQuietHours } from './notification-router';
import { DEFAULT_QUIET_HOURS, type QuietHours } from './notification-types';

/**
 * The ONE place that decides whether a send is held by quiet hours. Every sender asks it: the buyer delivery drain (WhatsApp,
 * push and email), the booking WhatsApp sender, and the vendor event email. It is bundled into those Edge functions.
 *
 * Three things decide, in this order:
 *   1. the channel switch (global, set by a super admin): OFF means nobody is held on that channel at any hour;
 *   2. the exemptions (payment due, booking confirmed, check-in code, visit reminders, a request the buyer is working on);
 *   3. the person's own quiet hours (21:00 to 07:00 Lagos time unless they chose others).
 *
 * In-app notices are never held, so there is no in-app channel here.
 */
export type QuietChannel = 'whatsapp' | 'push' | 'email';
export type QuietSwitches = Record<QuietChannel, boolean>;

/** Every channel on: today's behaviour, and what a failed read of the setting falls back to. */
export const DEFAULT_QUIET_SWITCHES: QuietSwitches = { whatsapp: true, push: true, email: true };

export function isHeldByQuietHours(input: {
  channel: QuietChannel;
  /** The global switches. Anything that is not exactly false counts as on. */
  switches?: Partial<QuietSwitches> | null;
  /** The person's own hours. Missing or odd values mean the default. */
  quietHours?: { startHour?: unknown; endHour?: unknown } | null;
  now?: Date;
  /** True when the notice is one that quiet hours never hold. */
  exempt?: boolean;
}): boolean {
  if (input.switches?.[input.channel] === false) return false;
  if (input.exempt === true) return false;
  const start = Number(input.quietHours?.startHour);
  const end = Number(input.quietHours?.endHour);
  const hours: QuietHours =
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= 23 && end >= 0 && end <= 23
      ? { startHour: start, endHour: end }
      : DEFAULT_QUIET_HOURS;
  return isWithinQuietHours(hours, input.now ?? new Date(), 'Africa/Lagos');
}
