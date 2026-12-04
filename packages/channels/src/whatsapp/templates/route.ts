import { isWithinCustomerCareWindow } from '../send-gate';
import { isInQuietHours, nextQuietHoursEnd } from './quiet-hours';
import {
  EVENT_TO_TEMPLATE,
  type NotificationTemplateEvent,
  type WhatsAppTemplateRecord,
} from './types';

export type TemplateRouteInput = {
  event: NotificationTemplateEvent;
  /** Business-initiated (e.g. vendor lead) always needs a template. */
  businessInitiated?: boolean;
  lastInboundAt: string | null;
  critical?: boolean;
  /** Category of the target template (default UTILITY). */
  category?: 'UTILITY' | 'MARKETING';
  /** Required to be true for MARKETING templates. */
  marketingOptIn?: boolean;
  /** Marketing sends to this user in the last 7 days. */
  marketingSendsLast7d?: number;
  /** Per-user 7-day marketing send cap (default 2). */
  marketingWeeklyCap?: number;
  now?: Date;
};

export type TemplateRouteDecision =
  | {
      action: 'free_form';
      reason: string;
    }
  | {
      action: 'template';
      templateName: string;
      reason: string;
      notBefore?: string;
    }
  | {
      action: 'queue_until_morning';
      templateName: string;
      notBefore: string;
      reason: string;
    }
  | {
      action: 'skip';
      reason: string;
    };

/**
 * Prefer free-form inside the 24h window; otherwise / for business-initiated use template.
 * Marketing templates are hard-blocked without explicit marketing opt-in or above weekly cap.
 * Non-critical templates during quiet hours are queued until morning.
 */
export function routeWhatsAppNotification(input: TemplateRouteInput): TemplateRouteDecision {
  const now = input.now ?? new Date();
  const templateName = EVENT_TO_TEMPLATE[input.event];
  if (!templateName) {
    return { action: 'skip', reason: 'unknown_event' };
  }

  if (input.category === 'MARKETING') {
    if (!input.marketingOptIn) {
      return { action: 'skip', reason: 'marketing_opt_in_required' };
    }
    const cap = input.marketingWeeklyCap ?? 2;
    if ((input.marketingSendsLast7d ?? 0) >= cap) {
      return { action: 'skip', reason: 'marketing_cap_reached' };
    }
  }

  const inWindow = isWithinCustomerCareWindow(input.lastInboundAt, now);
  const needsTemplate =
    Boolean(input.businessInitiated) || input.category === 'MARKETING' || !inWindow;

  if (!needsTemplate) {
    return { action: 'free_form', reason: 'inside_customer_care_window' };
  }

  const quiet = !input.critical && isInQuietHours(now);
  if (quiet) {
    const notBefore = nextQuietHoursEnd(now).toISOString();
    return {
      action: 'queue_until_morning',
      templateName,
      notBefore,
      reason: 'quiet_hours',
    };
  }

  return {
    action: 'template',
    templateName,
    reason: input.businessInitiated ? 'business_initiated' : 'outside_customer_care_window',
  };
}

export type TemplateFallbackDecision =
  | { action: 'send_template'; template: WhatsAppTemplateRecord }
  | {
      action: 'fallback';
      templateName: string;
      reason: 'template_missing' | 'template_not_approved' | 'template_disabled';
      fallbackChannel: 'push' | 'email';
      alertAdmin: true;
    };

/**
 * Resolves a template from the registry; if missing, disabled, or not approved,
 * skips WhatsApp, falls back to push (if available) or email, and flags an admin alert.
 */
export function resolveTemplateWithFallback(input: {
  templateName: string;
  registry: WhatsAppTemplateRecord[];
  hasPushSubscription?: boolean;
}): TemplateFallbackDecision {
  const found = input.registry.find((t) => t.name === input.templateName);
  const fallbackChannel: 'push' | 'email' = input.hasPushSubscription ? 'push' : 'email';

  if (!found) {
    return {
      action: 'fallback',
      templateName: input.templateName,
      reason: 'template_missing',
      fallbackChannel,
      alertAdmin: true,
    };
  }

  if (found.status === 'disabled' || found.status === 'paused') {
    return {
      action: 'fallback',
      templateName: input.templateName,
      reason: 'template_disabled',
      fallbackChannel,
      alertAdmin: true,
    };
  }

  if (found.status !== 'approved') {
    return {
      action: 'fallback',
      templateName: input.templateName,
      reason: 'template_not_approved',
      fallbackChannel,
      alertAdmin: true,
    };
  }

  return { action: 'send_template', template: found };
}
