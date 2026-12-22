/**
 * The variables of the WhatsApp template askalert_vendor_offer, and the one gate for sending it.
 *   request_title  the request title, cut to 60 characters
 *   vendor_name    the vendor's public business name, cut to 40 ("A vendor" when unusable); never display_name
 *   offer_kind     quote | updated quote | inspection offer (lowercase)
 *   total          only the total the buyer is shown, as ₦ with thousands separators; never a budget, ceiling, commission or payout
 * Line breaks, tabs and runs of spaces become one space. No contact details and no ids are put in a variable.
 */
import { usableBusinessName } from '../_shared/push-copy.ts';

export const VENDOR_OFFER_TEMPLATE = 'askalert_vendor_offer';
export const TITLE_MAX = 60;

export function cleanVariable(raw: unknown, max: number): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : '';
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
}

export function offerKindLabel(kind: unknown, updated: unknown): 'quote' | 'updated quote' | 'inspection offer' {
  if (kind === 'inspection_offer') return 'inspection offer';
  return updated === true ? 'updated quote' : 'quote';
}

export function formatTotal(amountMinor: number): string {
  const naira = Math.round(amountMinor) / 100;
  const whole = Number.isInteger(naira);
  return '₦' + new Intl.NumberFormat('en-NG', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(naira);
}

export function vendorOfferTemplateValues(input: {
  title: unknown;
  businessName: unknown;
  kind: unknown;
  updated: unknown;
  amountMinor: unknown;
}): Record<string, string> | null {
  const amount = Number(input.amountMinor);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    request_title: cleanVariable(input.title, TITLE_MAX) || 'your request',
    vendor_name: usableBusinessName(typeof input.businessName === 'string' ? input.businessName.replace(/[\u0000-\u001f\u007f\s]+/g, ' ') : null) ?? 'A vendor',
    offer_kind: offerKindLabel(input.kind, input.updated),
    total: formatTotal(amount),
  };
}

/** Why the template cannot be sent now, or null when it can. A missing or unapproved template never falls back to free text. */
export function vendorOfferTemplateBlock(status: unknown): 'template_not_registered' | 'template_not_approved' | null {
  if (status == null) return 'template_not_registered';
  return status === 'approved' ? null : 'template_not_approved';
}
