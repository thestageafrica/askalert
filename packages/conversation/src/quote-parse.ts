/**
 * Parse vendor replies such as "6k per head" into rate-card friendly numbers (kobo).
 */
import { readMoney } from './money-read';

export type ParsedVendorQuote = {
  amountMinor: number | null;
  basis: 'per_unit' | 'total' | 'unknown';
  raw: string;
  ok: boolean;
};

export function parseVendorQuoteReply(text: string): ParsedVendorQuote {
  const raw = text.trim();
  const lower = raw.toLowerCase();
  const reading = readMoney(raw);

  if (reading.status !== 'one') {
    return { amountMinor: null, basis: 'unknown', raw, ok: false };
  }

  return {
    amountMinor: reading.amountMinor,
    basis: /(?:per|\/)\s*(?:head|guest|person|pax)|\d\s*k\s*per\b/.test(lower) ? 'per_unit' : 'total',
    raw,
    ok: true,
  };
}

export function mapQuoteToBandPatch(parsed: ParsedVendorQuote): {
  priceMinor: number;
  basis: 'per_unit' | 'total';
} | null {
  if (!parsed.ok || parsed.amountMinor == null || parsed.basis === 'unknown') {
    return null;
  }
  return {
    priceMinor: parsed.amountMinor,
    basis: parsed.basis,
  };
}
