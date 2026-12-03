import { describe, expect, it } from 'vitest';
import {
  decideVendorLeadDelivery,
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

  it('skips when paused or over allowance', () => {
    expect(decideVendorLeadDelivery({ ...base, alertsPaused: true }).action).toBe('skip');
    expect(
      decideVendorLeadDelivery({ ...base, remainingLeadAllowance: 0 }).action,
    ).toBe('skip');
  });
});

describe('vendorLeadOutboxPayload', () => {
  it('builds interactive and template shapes', () => {
    expect(
      vendorLeadOutboxPayload({
        leadId: 'l1',
        leadRef: 'VL-1',
        body: 'New lead',
        buttons: [{ id: 'lead:quote', title: 'Quote' }],
        mode: 'interactive',
      }).kind,
    ).toBe('interactive_buttons');
    expect(
      vendorLeadOutboxPayload({
        leadId: 'l1',
        leadRef: 'VL-1',
        body: 'New lead',
        mode: 'template',
      }).notificationEvent,
    ).toBe('lead_alert');
  });
});
