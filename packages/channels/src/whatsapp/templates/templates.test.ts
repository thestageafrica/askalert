import { describe, expect, it } from 'vitest';
import { buildTemplateComponents } from './build-components';
import { parseGraphPhoneHealth, summarizeTemplateHealth } from './health';
import { lintTemplateContent } from './lint';
import { isInQuietHours } from './quiet-hours';
import { resolveTemplateWithFallback, routeWhatsAppNotification } from './route';
import { sanitizeTemplateVariable, sanitizeVariableMap } from './sanitize';
import { parseMetaTemplateSync, shouldDisableAfterTemplateErrors } from './sync';
import { planTemplateTestSend } from './test-send';
import { EVENT_TO_TEMPLATE, type WhatsAppTemplateRecord } from './types';

const approved: WhatsAppTemplateRecord = {
  name: 'askalert_request_received',
  languageCode: 'en',
  category: 'UTILITY',
  body: 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}.',
  variableNames: ['name', 'request_ref', 'service', 'location'],
  buttons: [{ type: 'url', text: 'View request', url: 'https://www.askalert.com/app' }],
  exampleValues: {},
  audience: 'buyer',
  status: 'approved',
};

describe('template lint', () => {
  it('rejects non-utility and promo wording', () => {
    expect(lintTemplateContent({ category: 'MARKETING', body: 'Hello' }).ok).toBe(false);
    expect(
      lintTemplateContent({ category: 'UTILITY', body: 'Limited time discount offer' }).ok,
    ).toBe(false);
    expect(lintTemplateContent({ category: 'UTILITY', body: 'Request received' }).ok).toBe(true);
  });
});

describe('sanitize', () => {
  it('strips newlines and blocks long values', () => {
    const cleaned = sanitizeTemplateVariable('Ada\nOkafor');
    expect(cleaned.ok && cleaned.value).toBe('Ada Okafor');
    expect(sanitizeTemplateVariable('x'.repeat(80)).ok).toBe(false);
  });

  it('fails closed on parameter count mismatch', () => {
    const result = sanitizeVariableMap(['name', 'request_ref'], { name: 'Ada' });
    expect(result.ok).toBe(false);
  });
});

describe('build components', () => {
  it('builds positional body parameters', () => {
    const built = buildTemplateComponents(approved, {
      name: 'Ada',
      request_ref: 'WA-1',
      service: 'catering',
      location: 'Lekki Phase 1',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.components[0]?.parameters).toHaveLength(4);
  });

  it('blocks non-approved templates', () => {
    const built = buildTemplateComponents({ ...approved, status: 'submitted' }, {
      name: 'Ada',
      request_ref: 'WA-1',
      service: 'catering',
      location: 'Lekki',
    });
    expect(built.ok).toBe(false);
  });
});

describe('routing', () => {
  it('uses free-form inside window', () => {
    const decision = routeWhatsAppNotification({
      event: 'request_received',
      lastInboundAt: new Date().toISOString(),
      now: new Date(),
    });
    expect(decision.action).toBe('free_form');
  });

  it('requires template outside window', () => {
    const now = new Date('2026-11-30T11:00:00.000Z');
    const old = new Date('2026-11-29T08:00:00.000Z').toISOString();
    const decision = routeWhatsAppNotification({
      event: 'request_received',
      lastInboundAt: old,
      critical: true, // skip quiet-hours queue path
      now,
    });
    expect(decision.action).toBe('template');
    if (decision.action === 'template') {
      expect(decision.templateName).toBe('askalert_request_received');
    }
  });

  it('business-initiated uses template even in window', () => {
    const decision = routeWhatsAppNotification({
      event: 'lead_alert',
      businessInitiated: true,
      lastInboundAt: new Date().toISOString(),
      critical: true,
      now: new Date(),
    });
    expect(decision.action).toBe('template');
  });
});

describe('quiet hours', () => {
  it('detects overnight quiet window', () => {
    // Lagos = UTC+1: 21:30 Lagos → 20:30 UTC; 12:00 Lagos → 11:00 UTC
    const evening = new Date('2026-11-30T20:30:00.000Z');
    expect(isInQuietHours(evening)).toBe(true);
    const noon = new Date('2026-11-30T11:00:00.000Z');
    expect(isInQuietHours(noon)).toBe(false);
  });
});

describe('meta sync', () => {
  it('maps APPROVED and REJECTED', () => {
    const patches = parseMetaTemplateSync([
      { name: 'askalert_request_received', language: 'en', status: 'APPROVED', id: '1' },
      { name: 'askalert_vendor_lead', language: 'en_US', status: 'REJECTED', rejected_reason: 'promo' },
    ]);
    expect(patches[0]?.status).toBe('approved');
    expect(patches[1]?.status).toBe('rejected');
  });

  it('disables after repeated template errors', () => {
    expect(shouldDisableAfterTemplateErrors(3)).toBe(true);
    expect(shouldDisableAfterTemplateErrors(2)).toBe(false);
  });
});

describe('Prompt 79: marketing opt-in, fallbacks, event map, and Graph health parsing', () => {
  it('requires Reply STOP on MARKETING templates while allowing promotional copy', () => {
    expect(lintTemplateContent({ category: 'MARKETING', body: 'New reward earned' }).ok).toBe(false);
    expect(
      lintTemplateContent({
        category: 'MARKETING',
        body: 'New reward earned! Reply STOP to opt out.',
      }).ok,
    ).toBe(true);
  });

  it('hard-blocks MARKETING templates without opt-in and enforces weekly cap', () => {
    const now = new Date('2026-11-30T11:00:00.000Z');
    const blocked = routeWhatsAppNotification({
      event: 'plug_reward_earned',
      category: 'MARKETING',
      marketingOptIn: false,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(blocked).toEqual({ action: 'skip', reason: 'marketing_opt_in_required' });

    const capped = routeWhatsAppNotification({
      event: 'plug_reward_earned',
      category: 'MARKETING',
      marketingOptIn: true,
      marketingSendsLast7d: 2,
      marketingWeeklyCap: 2,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(capped).toEqual({ action: 'skip', reason: 'marketing_cap_reached' });

    const allowed = routeWhatsAppNotification({
      event: 'plug_reward_earned',
      category: 'MARKETING',
      marketingOptIn: true,
      marketingSendsLast7d: 1,
      marketingWeeklyCap: 2,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(allowed.action).toBe('template');
  });

  it('maps all Pack 1, Pack 2 and Prompt 134 notification events', () => {
    expect(Object.keys(EVENT_TO_TEMPLATE)).toHaveLength(29);
    expect(EVENT_TO_TEMPLATE.account_verified).toBe('askalert_account_verified');
    expect(EVENT_TO_TEMPLATE.vendor_document_expiring).toBe('askalert_vendor_document_expiring');
    expect(EVENT_TO_TEMPLATE.plug_reward_earned).toBe('askalert_plug_reward_earned');
  });

  it('falls back to push or email and alerts admin when template is disabled or missing', () => {
    const disabled = resolveTemplateWithFallback({
      templateName: 'askalert_request_received',
      registry: [{ ...approved, status: 'disabled' }],
      hasPushSubscription: true,
    });
    expect(disabled).toEqual({
      action: 'fallback',
      templateName: 'askalert_request_received',
      reason: 'template_disabled',
      fallbackChannel: 'push',
      alertAdmin: true,
    });

    const missing = resolveTemplateWithFallback({
      templateName: 'askalert_unknown',
      registry: [approved],
      hasPushSubscription: false,
    });
    expect(missing).toEqual({
      action: 'fallback',
      templateName: 'askalert_unknown',
      reason: 'template_missing',
      fallbackChannel: 'email',
      alertAdmin: true,
    });
  });

  it('parses Graph phone health and summarizes template registry metrics', () => {
    const health = parseGraphPhoneHealth({
      quality_rating: 'GREEN',
      messaging_limit_tier: 'TIER_10K',
      verified_name: 'AskAlert',
      display_phone_number: '+234 802 604 7303',
    });
    expect(health).toEqual({
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_10K',
      verifiedName: 'AskAlert',
      displayPhoneNumber: '+234 802 604 7303',
    });

    const summary = summarizeTemplateHealth([
      { name: 'askalert_request_received', status: 'approved', sendCount: 12, failureCount: 1 },
      { name: 'askalert_vendor_approved', status: 'draft', sendCount: 0, failureCount: 0 },
      { name: 'askalert_bad', status: 'rejected', sendCount: 0, failureCount: 0 },
    ]);
    expect(summary).toEqual({
      total: 3,
      approved: 1,
      rejected: 1,
      pendingOrDraft: 1,
      disabledOrPaused: 0,
      unusedTemplates: ['askalert_bad', 'askalert_vendor_approved'],
      totalSends: 12,
      totalFailures: 1,
    });
  });

  it('plans test-send inside and outside the 24-hour window with rendered text and cost', () => {
    const vars = {
      name: 'Ada',
      request_ref: 'WA-99YVPZ',
      service: 'catering',
      location: 'Lekki Phase 1',
    };
    const now = new Date('2026-12-04T12:00:00Z');

    const inside = planTemplateTestSend({
      template: { ...approved, notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(inside.ok).toBe(true);
    if (inside.ok) {
      expect(inside.mode).toBe('free_form');
      expect(inside.renderedText).toContain('Ada');
      expect(inside.renderedText).toContain('WA-99YVPZ');
      expect(inside.currency).toBe('NGN');
      expect(Number.isInteger(inside.estimatedCostMinor)).toBe(true);
      expect(inside.cta).toEqual({
        displayText: 'View request',
        url: 'https://www.askalert.com/app',
      });
    }

    const insideNoButton = planTemplateTestSend({
      template: { ...approved, buttons: [], notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(insideNoButton.ok).toBe(true);
    if (insideNoButton.ok) expect(insideNoButton.cta).toBeUndefined();

    const insideQuickReplyOnly = planTemplateTestSend({
      template: {
        ...approved,
        buttons: [{ type: 'quick_reply', text: 'Quote' }],
        notificationEvent: 'request_received',
      },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(insideQuickReplyOnly.ok).toBe(true);
    if (insideQuickReplyOnly.ok) expect(insideQuickReplyOnly.cta).toBeUndefined();

    const outside = planTemplateTestSend({
      template: { ...approved, notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'outside_24h',
      now,
    });
    expect(outside.ok).toBe(true);
    if (outside.ok) {
      expect(outside.mode).toBe('template');
      expect(outside.components?.[0]?.parameters).toHaveLength(4);
      expect(outside.currency).toBe('NGN');
      expect(Number.isInteger(outside.estimatedCostMinor)).toBe(true);
    }

    const blockedMarketing = planTemplateTestSend({
      template: {
        ...approved,
        name: 'askalert_plug_reward_earned',
        category: 'MARKETING',
        notificationEvent: 'plug_reward_earned',
        body: 'Hi {{name}}, reward credited. Reply STOP to opt out.',
        variableNames: ['name'],
      },
      variables: { name: 'Ada' },
      windowOverride: 'outside_24h',
      marketingOptIn: false,
      now,
    });
    expect(blockedMarketing.ok).toBe(false);
    if (!blockedMarketing.ok) {
      expect(blockedMarketing.error).toBe('marketing_opt_in_required');
    }
  });
});
