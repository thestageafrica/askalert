/**
 * WhatsApp safety alerts to a vendor that are not about one booking (today: the payout account was changed).
 * The message is always the approved template, so it can go at any time of day or night and inside or
 * outside the 24-hour window. Only an opt-out stops it. Nothing here logs names, numbers or message text.
 */

export type VendorAlertKind = 'bank_changed';

const TEMPLATE: Record<VendorAlertKind, { event: 'bank_changed'; name: string }> = {
  bank_changed: { event: 'bank_changed', name: 'askalert_bank_changed' },
};

export type VendorAlertDecision = { action: 'send' } | { action: 'skip'; reason: 'opted_out' | 'no_whatsapp' };

export function decideVendorAlertDelivery(input: { identityId: string | null; optedOutAt: string | null }): VendorAlertDecision {
  if (!input.identityId) return { action: 'skip', reason: 'no_whatsapp' };
  if (input.optedOutAt) return { action: 'skip', reason: 'opted_out' };
  return { action: 'send' };
}

/** Short, display-safe values. Only the last 4 digits of an account are ever used. */
export function vendorAlertValues(
  kind: VendorAlertKind,
  input: { firstName?: string | null; last4?: string | null; until?: string | null },
): Record<string, string> {
  const name = (input.firstName ?? 'there').slice(0, 40);
  if (kind === 'bank_changed') {
    const digits = (input.last4 ?? '').replace(/\D/g, '').slice(-4);
    return { name, last4: digits || '----', until: (input.until ?? 'further notice').slice(0, 40) };
  }
  return { name };
}

export function vendorAlertTemplatePayload(input: {
  alertId: string;
  kind: VendorAlertKind;
  values: Record<string, string>;
}): Record<string, unknown> {
  const t = TEMPLATE[input.kind];
  return {
    channel: 'whatsapp',
    kind: 'template',
    templateName: t.name,
    notificationEvent: t.event,
    templateValues: input.values,
    vendorAlertId: input.alertId,
  };
}
