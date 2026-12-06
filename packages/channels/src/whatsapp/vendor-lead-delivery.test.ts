import { describe, expect, it } from 'vitest';
import {
  decideVendorLeadDelivery,
  planLeadAlertFallbacks,
  vendorLeadOutboxPayload,
} from './vendor-lead-delivery';

describe('decideVendorLeadDelivery', () => {
  const base = {
    lastInboundAt: new Date().toISOString(),
    alertsPaused: false,
    remainingLeadAllowance: 5,
    liveEnabled: true,
    replyMode: 'allowlist' as const,
    phoneE164: '+2347010000001',
    allowlist: new Set(['+2347010000001']),
  };

  it('sends interactive inside the window', () => {
    const decision = decideVendorLeadDelivery(base);
    expect(decision).toEqual({ action: 'interactive', reason: 'window_open' });
  });

  it('falls back to template outside the window', () => {
    const decision = decideVendorLeadDelivery({
      ...base,
      lastInboundAt: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
    });
    expect(decision.action).toBe('template');
  });

  it('skips when paused, over allowance, live off, or not allowlisted', () => {
    expect(decideVendorLeadDelivery({ ...base, alertsPaused: true }).action).toBe('skip');
    expect(
      decideVendorLeadDelivery({ ...base, remainingLeadAllowance: 0 }).action,
    ).toBe('skip');
    expect(decideVendorLeadDelivery({ ...base, liveEnabled: false }).reason).toBe(
      'live_disabled',
    );
    expect(
      decideVendorLeadDelivery({
        ...base,
        phoneE164: '+2347099999999',
      }).reason,
    ).toBe('not_allowlisted');
  });
});

describe('vendorLeadOutboxPayload', () => {
  it('builds interactive and template shapes with template values', () => {
    expect(
      vendorLeadOutboxPayload({
        leadId: 'l1',
        leadRef: 'VL-1',
        body: 'New lead',
        buttons: [{ id: 'lead:quote', title: 'Quote' }],
        mode: 'interactive',
      }).kind,
    ).toBe('interactive_buttons');
    const template = vendorLeadOutboxPayload({
      leadId: 'l1',
      leadRef: 'VL-1',
      body: 'New lead',
      mode: 'template',
      templateValues: {
        lead_ref: 'VL-1',
        service: 'plumbing',
        quantity_text: '1 unit',
        location: 'lagos:lekki',
      },
    });
    expect(template.notificationEvent).toBe('lead_alert');
    expect(template.templateName).toBe('askalert_vendor_lead');
    expect(template.templateValues).toMatchObject({ service: 'plumbing' });
  });
});

describe('planLeadAlertFallbacks', () => {
  it('skips fallbacks when WhatsApp sent', () => {
    expect(planLeadAlertFallbacks({ whatsappOutcome: 'sent' }).channels).toEqual([]);
  });

  it('plans push then email when WhatsApp is blocked or failed', () => {
    expect(
      planLeadAlertFallbacks({
        whatsappOutcome: 'skipped',
        whatsappReason: 'entitlement_blocked',
      }),
    ).toEqual({
      channels: ['push', 'email'],
      reason: 'entitlement_blocked',
    });
    expect(planLeadAlertFallbacks({ whatsappOutcome: 'failed' }).channels).toEqual([
      'push',
      'email',
    ]);
  });
});
