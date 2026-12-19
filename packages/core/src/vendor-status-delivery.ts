import { z } from 'zod';
import { routeNotification } from './notification-router';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  notificationChannelSchema,
  notificationEventTypeSchema,
  type NotificationChannel,
  type NotificationEventType,
  type NotificationPreferences,
} from './notification-types';
import { createFreeSubscription } from './subscription';

/** Vendors are in Lekki, Lagos. Quiet hours follow the clock there. */
export const VENDOR_STATUS_TIME_ZONE = 'Africa/Lagos';

/** One notification_preferences row, as the database returns it. It may be missing or odd. */
const preferencesRowSchema = z
  .object({
    channels_by_event: z.record(z.string(), z.array(notificationChannelSchema)).nullish(),
    quiet_hours: z
      .object({
        startHour: z.number().int().min(0).max(23),
        endHour: z.number().int().min(0).max(23),
      })
      .nullish(),
  })
  .nullish();

/** Turn the saved row into router preferences. Anything unreadable falls back to the defaults. */
export function preferencesFromRow(row: unknown): NotificationPreferences {
  const parsed = preferencesRowSchema.safeParse(row);
  if (!parsed.success || !parsed.data) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  const channelsByEvent: NotificationPreferences['channelsByEvent'] = {
    ...DEFAULT_NOTIFICATION_PREFERENCES.channelsByEvent,
  };
  const saved: Partial<Record<NotificationEventType, NotificationChannel[]>> = {};
  for (const [key, channels] of Object.entries(parsed.data.channels_by_event ?? {})) {
    const eventType = notificationEventTypeSchema.safeParse(key);
    if (eventType.success) {
      saved[eventType.data] = channels;
    }
  }

  return {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    channelsByEvent: { ...channelsByEvent, ...saved },
    quietHours: parsed.data.quiet_hours ?? DEFAULT_NOTIFICATION_PREFERENCES.quietHours,
  };
}

/** One row from claim_vendor_status_emails(). The Edge Function checks every row with this. */
export const claimedVendorStatusEmailSchema = z.object({
  outbox_id: z.string().uuid(),
  user_id: z.string().uuid(),
  // A status kind (submitted, needs_info, approved, reinstated, rejected, suspended) or a vendor event kind (new_lead, ...).
  kind: z.string().regex(/^[a-z_]{1,40}$/),
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(500),
  url: z.string().max(300),
  email: z.string().nullable(),
  email_verified: z.boolean(),
  preferences: z.unknown(),
  email_enabled: z.boolean(),
});

export type ClaimedVendorStatusEmail = z.infer<typeof claimedVendorStatusEmailSchema>;

export type VendorStatusEmailPlan =
  | { action: 'send' }
  | { action: 'hold'; afterMinutes: number }
  | { action: 'skip'; reason: 'switched_off' | 'email_not_verified' | 'not_in_preferences' };

/**
 * Should a vendor status email go out now? The notification router decides, so these emails
 * follow the same rules as every other message: the user's channel choices and quiet hours.
 * The email switch and a verified address come first.
 */
export function planVendorStatusEmail(input: {
  userId: string;
  preferencesRow: unknown;
  emailVerified: boolean;
  emailEnabled: boolean;
  /** Which preference row decides: a review result (the default) or any other vendor notice. */
  notificationType?: 'vendor_status' | 'vendor_event';
  /** A notice that quiet hours do not hold (booking confirmed, visit reminder). */
  ignoreQuietHours?: boolean;
  now?: Date;
}): VendorStatusEmailPlan {
  if (!input.emailEnabled) {
    return { action: 'skip', reason: 'switched_off' };
  }
  if (!input.emailVerified) {
    return { action: 'skip', reason: 'email_not_verified' };
  }

  const now = input.now ?? new Date();
  const plan = routeNotification(
    { id: input.notificationType ?? 'vendor_status', type: input.notificationType ?? 'vendor_status', userId: input.userId },
    { userId: input.userId },
    {
      preferences: preferencesFromRow(input.preferencesRow),
      planState: createFreeSubscription({ userId: input.userId, audience: 'vendor', now }),
      now,
      timeZone: VENDOR_STATUS_TIME_ZONE,
    },
  );

  const email = plan.decisions.find((decision) => decision.channel === 'email');
  if (email?.outcome === 'send_now') {
    return { action: 'send' };
  }
  if (email?.outcome === 'escalate_later' && input.ignoreQuietHours) {
    return { action: 'send' };
  }
  if (email?.outcome === 'escalate_later') {
    return { action: 'hold', afterMinutes: email.afterMinutes ?? 60 };
  }
  return { action: 'skip', reason: 'not_in_preferences' };
}

export { isHeldByQuietHours } from './quiet-hours-gate';
