import { isWithinCustomerCareWindow } from '../send-gate';
import { isInQuietHours, nextQuietHoursEnd } from './quiet-hours';
import { EVENT_TO_TEMPLATE, type NotificationTemplateEvent } from './types';

export type TemplateRouteInput = {
  event: NotificationTemplateEvent;
  /** Business-initiated (e.g. vendor lead) always needs a template. */
  businessInitiated?: boolean;
  lastInboundAt: string | null;
  critical?: boolean;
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
 * Non-critical templates during quiet hours are queued until morning.
 */
export function routeWhatsAppNotification(input: TemplateRouteInput): TemplateRouteDecision {
  const now = input.now ?? new Date();
  const templateName = EVENT_TO_TEMPLATE[input.event];
  if (!templateName) {
    return { action: 'skip', reason: 'unknown_event' };
  }

  const inWindow = isWithinCustomerCareWindow(input.lastInboundAt, now);
  const needsTemplate = Boolean(input.businessInitiated) || !inWindow;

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
