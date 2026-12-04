import { estimateCost } from '@askalert/core';
import type { TemplateComponent } from '../builders';
import { buildTemplateComponents } from './build-components';
import { routeWhatsAppNotification } from './route';
import { sanitizeVariableMap } from './sanitize';
import type { NotificationTemplateEvent, WhatsAppTemplateRecord } from './types';

export type WindowOverride = 'inside_24h' | 'outside_24h';

export type TemplateTestSendPlanInput = {
  template: WhatsAppTemplateRecord;
  variables: Record<string, string>;
  windowOverride: WindowOverride;
  /** Required when testing a MARKETING template. */
  marketingOptIn?: boolean;
  now?: Date;
};

export type TemplateTestSendPlan =
  | {
      ok: true;
      mode: 'free_form' | 'template';
      renderedText: string;
      simulatedLastInboundAt: string;
      estimatedCostMinor: number;
      currency: 'NGN';
      components?: TemplateComponent[];
      /** Free-form only: the template's first link button, sent as a tappable button. */
      cta?: { displayText: string; url: string };
      reason: string;
    }
  | {
      ok: false;
      error: string;
      renderedText: string;
      simulatedLastInboundAt: string;
      estimatedCostMinor: number;
      currency: 'NGN';
    };

export function renderTemplateText(
  body: string,
  variables: Record<string, string>,
): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const value = variables[key];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : `{{${key}}}`;
  });
}

/**
 * Plans a staging/admin template test-send inside or outside the 24-hour customer care
 * window by synthesizing a staging override of `last_inbound_at`, rendering the body,
 * validating template components when needed, and calculating cost in kobo (NGN).
 */
export function planTemplateTestSend(
  input: TemplateTestSendPlanInput,
): TemplateTestSendPlan {
  const now = input.now ?? new Date();
  const simulatedLastInboundAt =
    input.windowOverride === 'inside_24h'
      ? new Date(now.getTime() - 60_000).toISOString()
      : new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString();

  const sanitized = sanitizeVariableMap(input.template.variableNames, input.variables);
  const renderedText = renderTemplateText(input.template.body, input.variables);

  if (!sanitized.ok) {
    return {
      ok: false,
      error: sanitized.error,
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor: 0,
      currency: 'NGN',
    };
  }

  const eventKey = (input.template.notificationEvent ?? 'request_received') as NotificationTemplateEvent;
  const route = routeWhatsAppNotification({
    event: eventKey,
    lastInboundAt: simulatedLastInboundAt,
    critical: true,
    category: input.template.category,
    marketingOptIn: input.marketingOptIn ?? false,
    now,
  });

  if (route.action === 'skip') {
    return {
      ok: false,
      error: route.reason,
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor: 0,
      currency: 'NGN',
    };
  }

  const mode: 'free_form' | 'template' = route.action === 'free_form' ? 'free_form' : 'template';
  const estimatedCostMinor = estimateCost({
    type: mode === 'template' ? 'wa_template' : 'wa_service',
    units: 1,
  });

  if (mode === 'template') {
    const built = buildTemplateComponents(input.template, input.variables);
    if (!built.ok) {
      return {
        ok: false,
        error: built.error,
        renderedText,
        simulatedLastInboundAt,
        estimatedCostMinor,
        currency: 'NGN',
      };
    }
    return {
      ok: true,
      mode: 'template',
      renderedText,
      simulatedLastInboundAt,
      estimatedCostMinor,
      currency: 'NGN',
      components: built.components,
      reason: route.reason,
    };
  }

  const urlButton = input.template.buttons.find((button) => button.type === 'url');
  return {
    ok: true,
    mode: 'free_form',
    renderedText,
    simulatedLastInboundAt,
    estimatedCostMinor,
    currency: 'NGN',
    ...(urlButton && urlButton.type === 'url'
      ? { cta: { displayText: urlButton.text, url: urlButton.url } }
      : {}),
    reason: route.reason,
  };
}
