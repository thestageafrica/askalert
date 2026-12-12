import { describe, expect, it } from 'vitest';
import { decideVendorAlertDelivery, vendorAlertTemplatePayload, vendorAlertValues } from './vendor-alert-wa';

describe('vendor safety alerts on WhatsApp', () => {
  it('sends unless the vendor opted out or has no WhatsApp', () => {
    expect(decideVendorAlertDelivery({ identityId: 'i1', optedOutAt: null })).toEqual({ action: 'send' });
    expect(decideVendorAlertDelivery({ identityId: 'i1', optedOutAt: '2026-12-01T00:00:00Z' })).toEqual({ action: 'skip', reason: 'opted_out' });
    expect(decideVendorAlertDelivery({ identityId: null, optedOutAt: null })).toEqual({ action: 'skip', reason: 'no_whatsapp' });
  });

  it('fills the bank template with a first name, the last 4 digits and the pause end', () => {
    const v = vendorAlertValues('bank_changed', { firstName: 'Chidi', last4: '4821', until: '14 Dec, 10:00 AM' });
    expect(v).toEqual({ name: 'Chidi', last4: '4821', until: '14 Dec, 10:00 AM' });
  });

  it('never lets more than 4 digits of an account through', () => {
    const v = vendorAlertValues('bank_changed', { firstName: 'Chidi', last4: '0123456789' });
    expect(v.last4).toBe('6789');
    expect(v.last4).toHaveLength(4);
  });

  it('builds a template payload that names the approved template and carries no phone number', () => {
    const p = vendorAlertTemplatePayload({ alertId: 'a1', kind: 'bank_changed', values: { name: 'Chidi', last4: '4821', until: 'soon' } });
    expect(p).toMatchObject({ kind: 'template', templateName: 'askalert_bank_changed', notificationEvent: 'bank_changed', vendorAlertId: 'a1' });
    expect(JSON.stringify(p)).not.toMatch(/\+?234\d{9}/);
  });
});
