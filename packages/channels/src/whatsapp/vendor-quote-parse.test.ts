import { describe, expect, it } from 'vitest';
import {
  buildQuoteConfirmationPrompt,
  parseVendorQuoteReply,
} from './vendor-quote-parse';

describe('parseVendorQuoteReply', () => {
  it('parses 6k per head', () => {
    const result = parseVendorQuoteReply('6k per head');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('per_unit');
    expect(result.amountMinor).toBe(600_000);
    expect(result.confidence).toBe('high');
  });

  it('parses 650,000 total', () => {
    const result = parseVendorQuoteReply('650,000 total');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('total');
    expect(result.amountMinor).toBe(65_000_000);
    expect(result.confidence).toBe('high');
  });

  it('parses 5500 per guest for 120', () => {
    const result = parseVendorQuoteReply('5500 per guest for 120');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('per_unit');
    expect(result.amountMinor).toBe(550_000);
    expect(result.quantity).toBe(120);
    expect(result.confidence).toBe('high');
  });

  it('returns low confidence for bare numbers', () => {
    const result = parseVendorQuoteReply('800000');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('total');
    expect(result.confidence).toBe('low');
  });

  it('rejects empty and non-numeric text', () => {
    expect(parseVendorQuoteReply('').ok).toBe(false);
    expect(parseVendorQuoteReply('I fit do am').ok).toBe(false);
  });

  it('rejects multiple amounts', () => {
    const result = parseVendorQuoteReply('6k per head or 700000 total');
    expect(result.ok).toBe(false);
  });
});

describe('buildQuoteConfirmationPrompt', () => {
  it('asks for total confirmation on per-guest with quantity', () => {
    expect(
      buildQuoteConfirmationPrompt({
        amountMinor: 550_000,
        kind: 'per_unit',
        quantity: 120,
      }),
    ).toContain('₦660,000');
  });
});
