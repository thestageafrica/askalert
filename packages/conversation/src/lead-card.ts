import type { CaptureDraft } from './types';
import { buildListMessage, buildReplyButtons, buildTextMessage } from './whatsapp-builders';
import type { CaptureOutbound } from './types';

export type VendorLeadCardInput = {
  draft: CaptureDraft;
  typeName?: string;
  serviceSummary?: string;
  locationName?: string;
  leadRef?: string;
  /** When true, include Use rate card (vendor has a fitting rate card). */
  includeRateCard?: boolean;
};

/**
 * WhatsApp allows max 3 reply buttons. Quote / rate card / Decline sit here.
 * "Ask a question" is a follow-up prompt after the vendor taps Quote or a list row.
 */
export function buildVendorLeadCard(input: VendorLeadCardInput): CaptureOutbound {
  const { draft } = input;
  const guests = draft.items.map((item) => item.quantity).find((value) => value != null);
  const body = [
    'New AskAlert lead',
    input.leadRef ? `Ref: ${input.leadRef}` : null,
    `Type: ${input.typeName ?? draft.typeSlug ?? '—'}`,
    `Service: ${input.serviceSummary ?? (draft.items.map((item) => item.serviceSlug).join(', ') || '—')}`,
    guests != null ? `Guests/qty: ${guests}` : null,
    `Date: ${draft.startDate ?? '—'}`,
    `Location: ${input.locationName ?? draft.locationSlug ?? '—'}`,
    draft.budgetMaxMinor != null
      ? `Budget: ₦${Math.round(draft.budgetMaxMinor / 100).toLocaleString('en-NG')}`
      : 'Budget: not set',
  ]
    .filter(Boolean)
    .join('\n');

  const buttons = [
    { id: 'lead:quote', title: 'Quote' },
    ...(input.includeRateCard !== false
      ? [{ id: 'lead:rate_card', title: 'Use rate card' }]
      : [{ id: 'lead:ask', title: 'Ask a question' }]),
    { id: 'lead:decline', title: 'Decline' },
  ];

  return buildReplyButtons(body, buttons);
}

export function buildVendorAskPrompt(): CaptureOutbound {
  return buildTextMessage('Type your question for the buyer. Keep it short — no phone numbers.');
}

export function buildVendorDeclineReasons(): CaptureOutbound {
  return buildListMessage('Why are you declining this lead?', [
    { id: 'decline:not_available', title: 'Not available' },
    { id: 'decline:outside_area', title: 'Outside my area' },
    { id: 'decline:price_too_low', title: 'Price too low' },
    { id: 'decline:other', title: 'Other' },
  ], { buttonLabel: 'Pick reason' });
}

export function buildVendorRateCardConfirm(input: {
  amountMinor: number;
  quantity?: number;
  label?: string;
}): CaptureOutbound {
  const naira = `₦${(input.amountMinor / 100).toLocaleString('en-NG')}`;
  const body =
    input.quantity != null
      ? `Send this quote: ${naira}${input.label ? ` ${input.label}` : ''} for ${input.quantity}?`
      : `Send this quote: ${naira}${input.label ? ` ${input.label}` : ''}?`;
  return buildReplyButtons(body, [
    { id: 'lead:rate_confirm', title: 'Confirm' },
    { id: 'lead:rate_edit', title: 'Edit' },
  ]);
}
