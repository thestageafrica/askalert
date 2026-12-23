/**
 * Prompt 59: parse vendor WhatsApp quote replies into structured amounts (kobo).
 * Never invents numbers. Low confidence when the text is messy.
 */

import { readMoney } from '@askalert/core';

export type VendorQuoteParseKind = 'per_unit' | 'total';

export type VendorQuoteParseResult =
  | {
      ok: true;
      kind: VendorQuoteParseKind;
      amountMinor: number;
      quantity?: number;
      currency: 'NGN';
      confidence: 'high' | 'low';
      plainSummary: string;
    }
  | {
      ok: false;
      confidence: 'low';
      reason: string;
      plainSummary: string;
    };

/** Quantity phrases such as "for 120" are not prices. */
const withoutQuantities = (text: string): string =>
  text
    .replace(/\b(?:for|x)\s*\d{1,5}\s*(?:guests?|pax|people|heads?|units?)?\b(?![,.]\d)(?!\s*(?:k|m|thousand|million)\b)/gi, ' ')
    .replace(/\b\d{1,5}\s*(?:guests?|pax|people|heads?)\b/gi, ' ');

function detectQuantity(text: string): number | undefined {
  const forGuests = text.match(
    /\b(?:for|x)\s*(\d{1,5})\s*(?:guests?|pax|people|heads?|units?)?\b/i,
  );
  if (forGuests?.[1]) {
    const qty = Number(forGuests[1]);
    if (Number.isFinite(qty) && qty > 0) return Math.floor(qty);
  }
  const bare = text.match(/\b(\d{1,5})\s*(?:guests?|pax|people|heads?)\b/i);
  if (bare?.[1]) {
    const qty = Number(bare[1]);
    if (Number.isFinite(qty) && qty > 0) return Math.floor(qty);
  }
  return undefined;
}

function isPerUnit(text: string): boolean {
  return /\b(per\s*(head|guest|person|pax|unit)|\/\s*(head|guest|person|pax)|each)\b/i.test(
    text,
  );
}

function isTotal(text: string): boolean {
  return /\b(total|altogether|all\s*in|grand\s*total|flat)\b/i.test(text);
}

/**
 * Parse a vendor quote reply. Amounts are always minor units (kobo).
 */
export function parseVendorQuoteReply(raw: string): VendorQuoteParseResult {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) {
    return {
      ok: false,
      confidence: 'low',
      reason: 'empty',
      plainSummary: 'No amount found. Ask the vendor to confirm the price.',
    };
  }

  const reading = readMoney(withoutQuantities(text));
  if (reading.amounts.length === 0) {
    return {
      ok: false,
      confidence: 'low',
      reason: 'no_amount',
      plainSummary: 'Could not read a price. Ask the vendor to send a clear figure.',
    };
  }

  const quantity = detectQuantity(text);
  const perUnit = isPerUnit(text);
  const total = isTotal(text);

  if (reading.status !== 'one') {
    return {
      ok: false,
      confidence: 'low',
      reason: 'ambiguous_amounts',
      plainSummary: 'More than one number found. Ask which figure is the quote.',
    };
  }

  const amount = { amountMinor: reading.amountMinor };

  if (perUnit && total) {
    return {
      ok: false,
      confidence: 'low',
      reason: 'ambiguous_kind',
      plainSummary: 'Is that per guest or a total? Ask the vendor to confirm.',
    };
  }

  if (!perUnit && !total && quantity == null) {
    // Bare number with no unit cues — treat as total but low confidence.
    return {
      ok: true,
      kind: 'total',
      amountMinor: amount.amountMinor,
      currency: 'NGN',
      confidence: 'low',
      plainSummary: `Read ₦${(amount.amountMinor / 100).toLocaleString('en-NG')} as a total — please confirm.`,
    };
  }

  const kind: VendorQuoteParseKind = perUnit ? 'per_unit' : 'total';
  const high =
    (perUnit || total) &&
    amount.amountMinor >= 100_00 &&
    (kind === 'total' || quantity != null || perUnit);

  const nairaLabel = `₦${(amount.amountMinor / 100).toLocaleString('en-NG')}`;
  const summary =
    kind === 'per_unit'
      ? quantity != null
        ? `${nairaLabel} per guest for ${quantity}`
        : `${nairaLabel} per guest`
      : `${nairaLabel} total`;

  return {
    ok: true,
    kind,
    amountMinor: amount.amountMinor,
    ...(quantity != null ? { quantity } : {}),
    currency: 'NGN',
    confidence: high ? 'high' : 'low',
    plainSummary: summary,
  };
}

export function buildQuoteConfirmationPrompt(input: {
  amountMinor: number;
  kind: VendorQuoteParseKind;
  quantity?: number;
}): string {
  const naira = `₦${(input.amountMinor / 100).toLocaleString('en-NG')}`;
  if (input.kind === 'per_unit' && input.quantity != null) {
    const total = input.amountMinor * input.quantity;
    return `Send this quote: ${naira} per guest for ${input.quantity} (₦${(total / 100).toLocaleString('en-NG')} total)?`;
  }
  if (input.kind === 'per_unit') {
    return `Send this quote: ${naira} per guest?`;
  }
  return `Send this quote: ${naira} total?`;
}
